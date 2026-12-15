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

export interface QueryTelemetry {
  embedMs: number;
  retrieveMs: number;
  rerankMs: number;
  llmMs: number;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export interface QueryResponse {
  answer: string;
  abstained: boolean;
  abstentionReason?: string;
  claims: ClaimVerification[];
  evidenceIntegrity?: EvidenceIntegrity;
  topChunks: RerankedChunk[];
  rawRetrieval: RawRetrievalChunk[];
  telemetry: QueryTelemetry;
}
