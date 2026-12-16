import type { RawRetrievalChunk } from "./types";

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const MAX_CACHED_NAMESPACES = 20;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

export function tokenizeForBm25(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

export interface CachedBm25Index {
  namespace: string;
  corpus: RawRetrievalChunk[];
  docTokensList: string[][];
  docTfMaps: Array<Map<string, number>>;
  df: Map<string, number>;
  avgDocLen: number;
  cachedAt: number;
}

const bm25Cache = new Map<string, CachedBm25Index>();
const inFlightPopulations = new Map<string, Promise<CachedBm25Index | null>>();

/**
 * Builds a pre-tokenized BM25 index for a complete namespace corpus.
 */
export function buildBm25Index(
  namespace: string,
  corpus: RawRetrievalChunk[]
): CachedBm25Index {
  const docTokensList = corpus.map((item) =>
    tokenizeForBm25(
      `${item.metadata.title} ${item.metadata.section} ${item.metadata.text}`
    )
  );
  const docCount = corpus.length;
  const avgDocLen =
    docTokensList.reduce((sum, toks) => sum + toks.length, 0) /
    Math.max(1, docCount);

  const df = new Map<string, number>();
  const docTfMaps: Array<Map<string, number>> = [];

  for (const toks of docTokensList) {
    const tfMap = new Map<string, number>();
    for (const tok of toks) {
      tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
    }
    docTfMaps.push(tfMap);

    for (const uniqueTerm of tfMap.keys()) {
      df.set(uniqueTerm, (df.get(uniqueTerm) ?? 0) + 1);
    }
  }

  return {
    namespace,
    corpus,
    docTokensList,
    docTfMaps,
    df,
    avgDocLen,
    cachedAt: Date.now(),
  };
}

/**
 * Scores queries against a pre-built CachedBm25Index without re-tokenizing documents.
 */
export function scoreBm25Index(
  queries: string[],
  index: CachedBm25Index
): RawRetrievalChunk[] {
  if (queries.length === 0 || index.corpus.length === 0) return [];

  const queryTerms = Array.from(
    new Set(queries.flatMap((q) => tokenizeForBm25(q)))
  );
  if (queryTerms.length === 0) return [];

  const docCount = index.corpus.length;
  const scored: Array<{ item: RawRetrievalChunk; score: number }> = [];

  for (let i = 0; i < docCount; i++) {
    const docLen = index.docTokensList[i].length;
    if (docLen === 0) continue;

    const tfMap = index.docTfMaps[i];
    let score = 0;

    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf === 0) continue;

      const n = index.df.get(term) ?? 0;
      const idf = Math.log(1 + (docCount - n + 0.5) / (n + 0.5));
      const norm =
        (tf * (BM25_K1 + 1)) /
        (tf +
          BM25_K1 *
            (1 - BM25_B + BM25_B * (docLen / Math.max(1, index.avgDocLen))));
      score += idf * norm;
    }

    if (score > 0) {
      scored.push({ item: index.corpus[i], score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry, idx) => ({
    ...entry.item,
    rawRank: idx + 1,
  }));
}

function setWithLruEviction(namespace: string, entry: CachedBm25Index) {
  if (bm25Cache.has(namespace)) {
    bm25Cache.delete(namespace);
  } else if (bm25Cache.size >= MAX_CACHED_NAMESPACES) {
    const oldestKey = bm25Cache.keys().next().value;
    if (oldestKey) {
      bm25Cache.delete(oldestKey);
    }
  }
  bm25Cache.set(namespace, entry);
}

/**
 * Invalidates a cached namespace BM25 index (e.g. on deletion or append/replacement).
 */
export function invalidateBm25Cache(namespace: string | null | undefined) {
  if (!namespace) return;
  bm25Cache.delete(namespace);
  inFlightPopulations.delete(namespace);
}

/**
 * Clears the entire process-local BM25 cache (useful for testing).
 */
export function clearBm25Cache() {
  bm25Cache.clear();
  inFlightPopulations.clear();
}

/**
 * Retrieves a process-local cached BM25 index for a versioned namespace,
 * deduplicating concurrent cache-miss fetches to prevent stampedes.
 * Never caches empty, partial, or failed fetches.
 */
export async function getOrPopulateBm25Index(
  namespace: string,
  fetchCorpus: () => Promise<RawRetrievalChunk[]>
): Promise<{
  index: CachedBm25Index | null;
  cacheHit: boolean;
  corpusFetchMs: number;
}> {
  const existing = bm25Cache.get(namespace);
  if (existing) {
    if (Date.now() - existing.cachedAt <= CACHE_TTL_MS) {
      // Touch LRU order
      bm25Cache.delete(namespace);
      bm25Cache.set(namespace, existing);
      return { index: existing, cacheHit: true, corpusFetchMs: 0 };
    }
    bm25Cache.delete(namespace);
  }

  const fetchStart = performance.now();
  let inFlight = inFlightPopulations.get(namespace);
  if (!inFlight) {
    inFlight = (async () => {
      try {
        const corpus = await fetchCorpus();
        if (!corpus || corpus.length === 0) {
          return null;
        }
        const built = buildBm25Index(namespace, corpus);
        setWithLruEviction(namespace, built);
        return built;
      } catch {
        return null;
      } finally {
        inFlightPopulations.delete(namespace);
      }
    })();
    inFlightPopulations.set(namespace, inFlight);
  }

  const resolved = await inFlight;
  const corpusFetchMs = Math.round(performance.now() - fetchStart);
  return {
    index: resolved,
    cacheHit: false,
    corpusFetchMs,
  };
}
