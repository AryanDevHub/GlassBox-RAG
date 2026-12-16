import type {
  ChunkMetadata,
  CitationRecord,
  ExpandedContextWindow,
  RerankedChunk,
  VerifierPassage,
} from "./types";

export const MAX_CONTEXT_CHARS = 18_000;

/**
 * Strips overlapping paragraph/suffix-prefix boundaries between adjacent chunks
 * so duplicated overlap text from chunkDocument is never sent twice.
 */
export function mergeOverlappingChunks(
  chunks: Array<{ chunkIndex: number; text: string }>
): string {
  if (chunks.length === 0) return "";

  const sorted = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  let merged = sorted[0].text.trim();

  for (let i = 1; i < sorted.length; i++) {
    const nextText = sorted[i].text.trim();
    if (!nextText) continue;

    // 1. Check paragraph-level overlap (\n\n boundaries)
    const nextParagraphs = nextText.split("\n\n");
    let overlapParagraphCount = 0;
    for (let k = Math.min(3, nextParagraphs.length); k >= 1; k--) {
      const candidatePrefix = nextParagraphs.slice(0, k).join("\n\n").trim();
      if (candidatePrefix.length >= 24 && merged.endsWith(candidatePrefix)) {
        overlapParagraphCount = k;
        break;
      }
    }

    if (overlapParagraphCount > 0) {
      const remaining = nextParagraphs.slice(overlapParagraphCount).join("\n\n").trim();
      if (remaining) {
        merged = `${merged}\n\n${remaining}`;
      }
      continue;
    }

    // 2. Fallback: exact suffix-prefix character overlap up to 450 chars
    const maxOverlap = Math.min(450, merged.length, nextText.length);
    let charOverlap = 0;
    for (let len = maxOverlap; len >= 24; len--) {
      if (merged.endsWith(nextText.slice(0, len))) {
        charOverlap = len;
        break;
      }
    }

    const remainder = nextText.slice(charOverlap).trim();
    if (remainder) {
      merged = `${merged}\n\n${remainder}`;
    }
  }

  return merged;
}

/**
 * Expands Top-2 reranked chunks (and any chunk with relevanceScore >= 0.45)
 * with adjacent same-document neighbors (chunkIndex - 1, chunkIndex + 1),
 * merges overlapping paragraphs, and enforces MAX_CONTEXT_CHARS.
 */
export function buildExpandedContext(params: {
  rankedChunks: RerankedChunk[];
  neighborLookup: Map<number, ChunkMetadata>;
  maxContextChars?: number;
}): {
  expandedContext: ExpandedContextWindow[];
  verifierEvidence: VerifierPassage[];
  citations: CitationRecord[];
} {
  const maxChars = params.maxContextChars ?? MAX_CONTEXT_CHARS;
  const expandedContext: ExpandedContextWindow[] = [];
  const verifierEvidence: VerifierPassage[] = [];
  const citations: CitationRecord[] = [];
  let usedChars = 0;

  for (let i = 0; i < params.rankedChunks.length; i++) {
    const center = params.rankedChunks[i];
    const centerIdx = center.metadata.chunkIndex;
    const shouldExpand = i < 2 || center.relevanceScore >= 0.45;

    const windowParts: Array<{ chunkIndex: number; text: string }> = [
      { chunkIndex: centerIdx, text: center.metadata.text },
    ];

    if (shouldExpand) {
      for (const adjIdx of [centerIdx - 1, centerIdx + 1]) {
        if (adjIdx < 0) continue;
        const neighbor = params.neighborLookup.get(adjIdx);
        // Same-Document Guard: never merge chunks from a different source document
        if (neighbor && neighbor.source === center.metadata.source) {
          windowParts.push({ chunkIndex: adjIdx, text: neighbor.text });
        }
      }
    }

    const uniqueParts = Array.from(
      new Map(windowParts.map((p) => [p.chunkIndex, p])).values()
    ).sort((a, b) => a.chunkIndex - b.chunkIndex);

    let mergedText = mergeOverlappingChunks(uniqueParts);
    let finalChunkIndices = uniqueParts.map((p) => p.chunkIndex);

    // Enforce context token/character budget: fall back to center chunk or trim cleanly
    if (usedChars + mergedText.length > maxChars) {
      const centerOnly = center.metadata.text.trim();
      if (usedChars + centerOnly.length <= maxChars) {
        mergedText = centerOnly;
        finalChunkIndices = [centerIdx];
      } else {
        const remainingBudget = Math.max(0, maxChars - usedChars);
        mergedText =
          remainingBudget >= 120
            ? centerOnly.slice(0, remainingBudget).trim()
            : "";
        finalChunkIndices = remainingBudget >= 120 ? [centerIdx] : [];
      }
    }

    if (!mergedText) {
      continue;
    }

    usedChars += mergedText.length;

    const windowRecord: ExpandedContextWindow = {
      citationIndex: center.citationIndex,
      primaryChunkIndex: centerIdx,
      chunkIndices: finalChunkIndices,
      source: center.metadata.source,
      title: center.metadata.title,
      section: center.metadata.section,
      position: center.metadata.position,
      text: mergedText,
      relevanceScore: center.relevanceScore,
    };

    expandedContext.push(windowRecord);
    verifierEvidence.push({
      citationIndex: center.citationIndex,
      text: mergedText,
    });
    citations.push({
      citationIndex: center.citationIndex,
      id: center.id,
      primaryChunkIndex: centerIdx,
      chunkIndices: finalChunkIndices,
      rawRank: center.rawRank,
      rerankRank: center.rerankRank,
      rankDelta: center.rankDelta,
      cosineScore: center.cosineScore,
      relevanceScore: center.relevanceScore,
      metadata: center.metadata,
      expandedText: mergedText,
    });
  }

  return { expandedContext, verifierEvidence, citations };
}
