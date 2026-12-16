import {
  buildBm25Index,
  getOrPopulateBm25Index,
  scoreBm25Index,
} from "./bm25-cache";
import {
  batchEmbedTexts768,
  getPineconeIndex,
  withTransientRetry,
} from "./clients";
import type { ChunkMetadata, RawRetrievalChunk } from "./types";

const RRF_K = 60;
const FULL_CORPUS_BM25_LIMIT = 120;
const MAX_FUSED_CANDIDATES = 15;
const QUERY_TIMEOUT_MS = 15000;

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
  const index = buildBm25Index("ephemeral", corpus);
  return scoreBm25Index(queries, index);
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
  embeddingMs: number;
  denseRetrievalMs: number;
  corpusFetchMs: number;
  bm25ComputeMs: number;
  fusionMs: number;
  denseCandidateCount: number;
  bm25CacheHit: boolean;
  usedFullCorpusBm25: boolean;
  degradedToDenseUnion: boolean;
}

/**
 * Genuine Hybrid Retrieval:
 * 1. Embeds up to 3 searchQueries in ONE batchEmbedTexts768 call.
 * 2. Runs bounded-concurrency Pinecone dense queries (topK=15, or topK=30 for large books >120 chunks).
 * 3. Uses process-local versioned BM25 cache for <=120 chunks (0ms fetch on warm hits),
 *    or explicitly degrades to dense-union BM25 (>120 chunks or fetch timeout).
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
    return {
      candidates: [],
      embeddingMs: 0,
      denseRetrievalMs: 0,
      corpusFetchMs: 0,
      bm25ComputeMs: 0,
      fusionMs: 0,
      denseCandidateCount: 0,
      bm25CacheHit: false,
      usedFullCorpusBm25: false,
      degradedToDenseUnion: false,
    };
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
  const embeddingMs = Math.round(performance.now() - embedStart);

  // 2. Execute dense queries in parallel alongside versioned BM25 cache lookup/fetch
  const denseStart = performance.now();
  let denseRetrievalMs = 0;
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
  ).then((lists) => {
    denseRetrievalMs = Math.round(performance.now() - denseStart);
    return lists;
  });

  const corpusPromise = useFullCorpusBm25
    ? getOrPopulateBm25Index(params.namespace, () =>
        withTimeout(
          fetchNamespaceCorpus(params.namespace),
          4000,
          "Pinecone BM25 corpus fetch"
        )
      )
    : Promise.resolve({ index: null, cacheHit: false, corpusFetchMs: 0 });

  const [denseLists, cacheResult] = await Promise.all([densePromise, corpusPromise]);

  // 3. Score BM25: cached/full namespace index OR explicit dense-union degradation
  const bm25Start = performance.now();
  let bm25Ranked: RawRetrievalChunk[] = [];
  let usedFullCorpusBm25 = false;
  let degradedToDenseUnion = false;

  if (cacheResult.index) {
    bm25Ranked = scoreBm25Index(queries, cacheResult.index);
    usedFullCorpusBm25 = true;
  } else {
    degradedToDenseUnion = true;
    const unionMap = new Map<string, RawRetrievalChunk>();
    for (const list of denseLists) {
      for (const item of list) {
        const key = getCandidateDedupKey(item);
        if (!unionMap.has(key)) {
          unionMap.set(key, item);
        }
      }
    }
    bm25Ranked = rankBm25(queries, Array.from(unionMap.values()));
  }
  const bm25ComputeMs = Math.round(performance.now() - bm25Start);

  const fusionStart = performance.now();
  const fused = reciprocalRankFusion(
    [...denseLists, bm25Ranked],
    params.limit ?? MAX_FUSED_CANDIDATES
  );
  const fusionMs = Math.round(performance.now() - fusionStart);

  const denseCandidateCount = denseLists.reduce((sum, l) => sum + l.length, 0);

  return {
    candidates: fused,
    embeddingMs,
    denseRetrievalMs,
    corpusFetchMs: cacheResult.corpusFetchMs,
    bm25ComputeMs,
    fusionMs,
    denseCandidateCount,
    bm25CacheHit: cacheResult.cacheHit,
    usedFullCorpusBm25,
    degradedToDenseUnion,
  };
}
