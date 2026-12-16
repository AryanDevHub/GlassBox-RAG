export interface ChunkMetadata {
  source: string;
  title: string;
  section: string;
  sections: string[];
  position: string;
  chunkIndex: number;
  text: string;
}

export interface IndexedChunk extends ChunkMetadata {
  id: string;
  charCount: number;
  approxTokens: number;
}

export interface IngestResponse {
  ok: boolean;
  namespace: string;
  title: string;
  source: string;
  chunkCount: number;
  latencyMs: number;
  chunks: IndexedChunk[];
}

export interface RawRetrievalChunk {
  id: string;
  rawRank: number;
  cosineScore: number;
  metadata: ChunkMetadata;
}

export interface RerankedChunk {
  citationIndex: number; // 1, 2, or 3
  id: string;
  rawRank: number;
  rerankRank: number;
  rankDelta: number; // rawRank - rerankRank (positive means promoted)
  cosineScore: number;
  relevanceScore: number;
  metadata: ChunkMetadata;
}

export interface ClaimVerification {
  statement: string;
  citationIndex: number | null;
  verdict: "supported" | "partial" | "unsupported";
  evidenceQuote: string;
  citationValid?: boolean;
  quoteMatched?: boolean;
  originalVerdict?: "supported" | "partial" | "unsupported";
}

export interface EvidenceIntegrity {
  citationsValidCount: number;
  quotesMatchedCount: number;
  supportedCount: number;
  totalClaims: number;
  citationCoveragePct: number;
}

export interface QueryStageTimings {
  plannerMs: number;
  embeddingMs: number;
  denseRetrievalMs: number;
  corpusFetchMs: number;
  bm25ComputeMs: number;
  fusionMs: number;
  retrieveMs: number;
  rerankMs: number;
  contextAssemblyMs: number;
  synthesisMs: number;
  verificationMs: number;
  totalMs: number;
}

export interface QueryDiagnostics {
  plannerModel?: string;
  plannerSkipped?: boolean;
  plannerFallbackUsed?: boolean;
  llmModel?: string;
  retryCount: number;
  bm25CacheHit?: boolean;
  usedFullCorpusBm25?: boolean;
  degradedToDenseUnion?: boolean;
  denseCandidateCount?: number;
  fusedCandidateCount?: number;
  timeoutStage?: string;
  failureCategory?: string;
}

export interface QueryTelemetry {
  embedMs: number;
  retrieveMs: number;
  rerankMs: number;
  llmMs: number;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  stages?: QueryStageTimings;
  diagnostics?: QueryDiagnostics;
}

export interface DocumentMeta {
  fileName: string;
  title: string;
  pageCount?: number;
  totalChunks: number;
}

export type QueryIntent =
  | "factual"
  | "comparison"
  | "summary"
  | "process"
  | "multi_hop"
  | "metadata"
  | "follow_up";

export interface QueryPlan {
  resolvedQuery: string;
  intent: QueryIntent;
  searchQueries: string[];
  subQuestions: string[];
}

export interface ExpandedContextWindow {
  citationIndex: number;
  primaryChunkIndex: number;
  chunkIndices: number[];
  source: string;
  title: string;
  section: string;
  position: string;
  text: string;
  relevanceScore: number;
}

export interface VerifierPassage {
  citationIndex: number;
  text: string;
}

export interface CitationRecord {
  citationIndex: number;
  id: string;
  primaryChunkIndex: number;
  chunkIndices: number[];
  rawRank: number;
  rerankRank: number;
  rankDelta: number;
  cosineScore: number;
  relevanceScore: number;
  metadata: ChunkMetadata;
  expandedText?: string;
}

export interface DocumentExploration {
  summary: string;
  suggestedQuestions: string[];
}

export interface RetrievalThresholds {
  abstention: number;
  highConfidence: number;
}

export interface QueryResponse {
  answer: string;
  abstained: boolean;
  abstentionReason?: string;
  exploration?: DocumentExploration;
  thresholds?: RetrievalThresholds;
  normalizedQuery?: string;
  confidenceTier?: "high" | "moderate" | "low";
  queryPlan?: QueryPlan;
  claims: ClaimVerification[];
  evidenceIntegrity?: EvidenceIntegrity;
  topChunks: RerankedChunk[];
  citations?: CitationRecord[];
  expandedContext?: ExpandedContextWindow[];
  rawRetrieval: RawRetrievalChunk[];
  telemetry: QueryTelemetry;
}
