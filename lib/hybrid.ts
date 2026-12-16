import {
  batchEmbedTexts768,
  getPineconeIndex,
  withTransientRetry,
} from "./clients";
import type { ChunkMetadata, RawRetrievalChunk } from "./types";

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const RRF_K = 60;
const FULL_CORPUS_BM25_LIMIT = 120;
const MAX_FUSED_CANDIDATES = 15;
const QUERY_TIMEOUT_MS = 8000;

function tokenizeForBm25(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

export function getCandidateDedupKey(chunk: {
  id: string;
  metadata: Pick<ChunkMetadata, "source" | "chunkIndex">;
}): string {
  const source = (chunk.metadata.source || "unknown").trim();
  return `${source}:${chunk.metadata.chunkIndex}`;
}

/**
 * Pure Okapi BM25 lexical scorer over a candidate corpus for one or more queries.
 * Returns candidates sorted by descending BM25 score (excluding zero-score items).
 */
export function rankBm25(
  queries: string[],
  corpus: RawRetrievalChunk[]
): RawRetrievalChunk[] {
  if (queries.length === 0 || corpus.length === 0) return [];

  const queryTerms = Array.from(
    new Set(queries.flatMap((q) => tokenizeForBm25(q)))
  );
  if (queryTerms.length === 0) return [];

  const docTokensList = corpus.map((item) =>
    tokenizeForBm25(
      `${item.metadata.title} ${item.metadata.section} ${item.metadata.text}`
    )
  );
  const docCount = corpus.length;
  const avgDocLen =
    docTokensList.reduce((sum, toks) => sum + toks.length, 0) /
    Math.max(1, docCount);

  // Document frequency per query term
  const df = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const toks of docTokensList) {
      if (toks.includes(term)) count += 1;
    }
    df.set(term, count);
  }

  const scored: Array<{ item: RawRetrievalChunk; score: number }> = [];

  for (let i = 0; i < corpus.length; i++) {
    const toks = docTokensList[i];
    const docLen = toks.length;
    if (docLen === 0) continue;

    const tfMap = new Map<string, number>();
    for (const tok of toks) {
      tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
    }

    let score = 0;
    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf === 0) continue;

      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docCount - n + 0.5) / (n + 0.5));
      const norm = tf * (BM25_K1 + 1) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (docLen / Math.max(1, avgDocLen))));
      score += idf * norm;
    }

    if (score > 0) {
      scored.push({ item: corpus[i], score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry, idx) => ({
    ...entry.item,
    rawRank: idx + 1,
  }));
}

/**
 * Reciprocal Rank Fusion (RRF) across multiple ranked lists (dense + BM25).
 * Deduplicates by ${source}:${chunkIndex} and preserves the highest cosineScore seen.
 */
export function reciprocalRankFusion(
  rankedLists: RawRetrievalChunk[][],
  limit = MAX_FUSED_CANDIDATES
): RawRetrievalChunk[] {
  const fused = new Map<
    string,
    {
      item: RawRetrievalChunk;
      rrfScore: number;
      bestCosine: number;
    }
  >();

  for (const list of rankedLists) {
    for (let idx = 0; idx < list.length; idx++) {
      const candidate = list[idx];
      const rank = idx + 1;
      const key = getCandidateDedupKey(candidate);
      const contribution = 1 / (RRF_K + rank);

      const existing = fused.get(key);
      if (existing) {
        existing.rrfScore += contribution;
        if (candidate.cosineScore > existing.bestCosine) {
          existing.bestCosine = candidate.cosineScore;
        }
      } else {
        fused.set(key, {
          item: candidate,
          rrfScore: contribution,
          bestCosine: candidate.cosineScore,
        });
      }
    }
  }

  return Array.from(fused.values())
    .sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
      return b.bestCosine - a.bestCosine;
    })
    .slice(0, limit)
    .map((entry, idx) => ({
      ...entry.item,
      rawRank: idx + 1,
      cosineScore: entry.bestCosine,
    }));
}

function mapPineconeMetadata(
  meta: Record<string, unknown>,
  fallbackIndex: number
): ChunkMetadata {
  return {
    source: String(meta.source ?? "unknown"),
    title: String(meta.title ?? "Untitled"),
    section: String(meta.section ?? "General"),
    sections: Array.isArray(meta.sections)
      ? meta.sections.map(String)
      : [String(meta.section ?? "General")],
    position: String(meta.position ?? "0%–100%"),
    chunkIndex: Number(meta.chunkIndex ?? fallbackIndex),
    text: String(meta.text ?? ""),
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetches all chunk metadata in small/medium namespaces (<= 120 chunks)
 * via listPaginated + fetch for full-corpus BM25 scoring.
 */
async function fetchNamespaceCorpus(
  namespace: string,
  maxLimit = FULL_CORPUS_BM25_LIMIT
): Promise<RawRetrievalChunk[]> {
  const index = getPineconeIndex();
  const nsIndex = index.namespace(namespace);

  const ids: string[] = [];
  let paginationToken: string | undefined;

  do {
    const page = await withTransientRetry(() =>
      nsIndex.listPaginated({
        limit: 100,
        paginationToken,
      })
    );
    for (const v of page.vectors ?? []) {
      if (v.id) ids.push(v.id);
      if (ids.length >= maxLimit) break;
    }
    paginationToken = page.pagination?.next;
  } while (paginationToken && ids.length < maxLimit);

  if (ids.length === 0) return [];

  const fetched = await withTransientRetry(() => nsIndex.fetch(ids));
  const records = fetched.records ?? {};
  const corpus: RawRetrievalChunk[] = [];

  ids.forEach((id, idx) => {
    const rec = records[id];
    if (!rec?.metadata) return;
    corpus.push({
      id,
      rawRank: idx + 1,
      cosineScore: 0,
      metadata: mapPineconeMetadata(
        rec.metadata as Record<string, unknown>,
        idx
      ),
    });
  });

  return corpus;
}

export interface HybridRetrievalResult {
  candidates: RawRetrievalChunk[];
  embedMs: number;
  usedFullCorpusBm25: boolean;
}

/**
 * Genuine Hybrid Retrieval:
 * 1. Embeds up to 3 searchQueries in ONE batchEmbedTexts768 call.
 * 2. Runs bounded-concurrency Pinecone dense queries (topK=15, or topK=30 for large books >120 chunks).
 * 3. Scores Okapi BM25 over full corpus (<=120 chunks) or dense candidate union (>120 chunks).
 * 4. Fuses dense + BM25 rank lists via Reciprocal Rank Fusion (RRF), deduplicated by ${source}:${chunkIndex}.
 */
export async function hybridRetrieve(params: {
  namespace: string;
  searchQueries: string[];
  totalChunks?: number;
  limit?: number;
}): Promise<HybridRetrievalResult> {
  const queries = params.searchQueries.slice(0, 3).filter((q) => q.trim().length > 0);
  if (queries.length === 0) {
    return { candidates: [], embedMs: 0, usedFullCorpusBm25: false };
  }

  const index = getPineconeIndex();
  const nsIndex = index.namespace(params.namespace);

  let totalChunks = params.totalChunks;
  if (totalChunks === undefined) {
    try {
      const stats = await withTransientRetry(() => index.describeIndexStats());
      totalChunks = stats.namespaces?.[params.namespace]?.recordCount ?? 0;
    } catch {
      totalChunks = 0;
    }
  }

  const useFullCorpusBm25 = totalChunks > 0 && totalChunks <= FULL_CORPUS_BM25_LIMIT;
  const denseTopK = totalChunks > FULL_CORPUS_BM25_LIMIT ? 30 : 15;

  // 1. Single batched embedding call for all searchQueries
  const embedStart = performance.now();
  const queryVectors = await batchEmbedTexts768(queries);
  const embedMs = Math.round(performance.now() - embedStart);

  // 2. Execute dense queries in parallel (bounded <= 3) alongside optional full-corpus fetch
  const densePromise = Promise.all(
    queryVectors.map(async (vector) => {
      const res = await withTimeout(
        withTransientRetry(() =>
          nsIndex.query({
            vector,
            topK: denseTopK,
            includeMetadata: true,
          })
        ),
        QUERY_TIMEOUT_MS,
        "Pinecone dense query"
      );
      return (res.matches ?? []).map((m, idx) => ({
        id: m.id,
        rawRank: idx + 1,
        cosineScore: Number((m.score ?? 0).toFixed(4)),
        metadata: mapPineconeMetadata(
          (m.metadata ?? {}) as Record<string, unknown>,
          idx
        ),
      }));
    })
  );

  const corpusPromise = useFullCorpusBm25
    ? fetchNamespaceCorpus(params.namespace).catch(() => [] as RawRetrievalChunk[])
    : Promise.resolve([] as RawRetrievalChunk[]);

  const [denseLists, fullCorpus] = await Promise.all([densePromise, corpusPromise]);

  // 3. Build BM25 corpus: full namespace (<=120 chunks) or deduplicated dense union (>120 chunks)
  let bm25Corpus: RawRetrievalChunk[] = fullCorpus;
  if (bm25Corpus.length === 0) {
    const unionMap = new Map<string, RawRetrievalChunk>();
    for (const list of denseLists) {
      for (const item of list) {
        const key = getCandidateDedupKey(item);
        if (!unionMap.has(key)) {
          unionMap.set(key, item);
        }
      }
    }
    bm25Corpus = Array.from(unionMap.values());
  }

  const bm25Ranked = rankBm25(queries, bm25Corpus);
  const fused = reciprocalRankFusion(
    [...denseLists, bm25Ranked],
    params.limit ?? MAX_FUSED_CANDIDATES
  );

  return {
    candidates: fused,
    embedMs,
    usedFullCorpusBm25: fullCorpus.length > 0,
  };
}
