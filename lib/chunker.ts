import type { IndexedChunk } from "./types";

export const CHUNK_TARGET_CHARS = 3800; // ~1,000 tokens (approx. 3.8 chars/token)
export const CHUNK_OVERLAP_CHARS = 570; // 15% overlap

const SEPARATORS = ["\n## ", "\n### ", "\n\n", "\n", ". ", " ", ""];

interface SectionSpan {
  heading: string;
  start: number;
}

/**
 * Extracts Markdown or numbered section headings and their character offsets
 * so every chunk can be tagged with the nearest preceding section title.
 */
function extractSectionSpans(text: string): SectionSpan[] {
  const spans: SectionSpan[] = [{ heading: "Document Overview", start: 0 }];
  const lines = text.split("\n");
  let offset = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const mdMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    const numberedMatch = trimmed.match(/^(\d+(?:\.\d+)?)\.\s+([A-Z][A-Za-z0-9\s,&/\-()]{3,80})$/);

    if (mdMatch) {
      spans.push({ heading: mdMatch[1].trim(), start: offset });
    } else if (numberedMatch) {
      spans.push({
        heading: `${numberedMatch[1]}. ${numberedMatch[2].trim()}`,
        start: offset,
      });
    }
    offset += line.length + 1;
  }

  return spans;
}

function findSectionAtOffset(spans: SectionSpan[], offset: number): string {
  let current = spans[0]?.heading ?? "Document Overview";
  for (const span of spans) {
    if (span.start <= offset) {
      current = span.heading;
    } else {
      break;
    }
  }
  return current;
}

/**
 * Returns all section headings that apply to a chunk: the active heading at
 * startOffset plus any headings that appear within [startOffset, endOffset].
 */
function findSectionsInRange(
  spans: SectionSpan[],
  startOffset: number,
  endOffset: number
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const primary = findSectionAtOffset(spans, startOffset);
  result.push(primary);
  seen.add(primary);

  for (const span of spans) {
    if (span.start >= startOffset && span.start <= endOffset) {
      if (!seen.has(span.heading)) {
        result.push(span.heading);
        seen.add(span.heading);
      }
    }
  }

  return result;
}

/**
 * Recursively splits text along natural boundaries (headings, paragraphs,
 * sentences, words) up to maxChars.
 */
function recursiveSplit(text: string, maxChars: number, sepIdx = 0): string[] {
  if (text.length <= maxChars) {
    return text.trim() ? [text.trim()] : [];
  }

  const separator = SEPARATORS[sepIdx] ?? "";
  if (separator === "") {
    const pieces: string[] = [];
    for (let i = 0; i < text.length; i += maxChars) {
      pieces.push(text.slice(i, i + maxChars));
    }
    return pieces;
  }

  const parts = text.split(separator);
  if (parts.length === 1) {
    return recursiveSplit(text, maxChars, sepIdx + 1);
  }

  const chunks: string[] = [];
  let buffer = "";

  for (let i = 0; i < parts.length; i++) {
    const segment = i === 0 ? parts[i] : separator + parts[i];
    if (buffer.length + segment.length <= maxChars) {
      buffer += segment;
    } else {
      if (buffer.trim()) {
        chunks.push(buffer.trim());
      }
      if (segment.length > maxChars) {
        const subChunks = recursiveSplit(segment, maxChars, sepIdx + 1);
        chunks.push(...subChunks);
        buffer = "";
      } else {
        buffer = segment;
      }
    }
  }

  if (buffer.trim()) {
    chunks.push(buffer.trim());
  }

  return chunks;
}

/**
 * Merges recursive splits into ~3,800-char chunks with ~570-char (15%) overlap,
 * preserving section headings and document position metadata.
 */
export function chunkDocument(params: {
  text: string;
  source: string;
  title: string;
  targetChars?: number;
  overlapChars?: number;
}): IndexedChunk[] {
  const normalized = params.text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const targetChars = params.targetChars ?? CHUNK_TARGET_CHARS;
  const overlapChars = params.overlapChars ?? CHUNK_OVERLAP_CHARS;
  const spans = extractSectionSpans(normalized);

  // First split into smaller atomic units (~900 chars) so we can assemble
  // overlapping windows cleanly without cutting mid-sentence.
  const atomicMax = Math.max(400, Math.floor(targetChars / 4));
  const atomicPieces = recursiveSplit(normalized, atomicMax, 0);

  const rawWindows: string[] = [];
  let currentPieces: string[] = [];
  let currentLen = 0;

  for (const piece of atomicPieces) {
    const addedLen = (currentPieces.length > 0 ? 2 : 0) + piece.length;
    if (currentLen + addedLen > targetChars && currentPieces.length > 0) {
      rawWindows.push(currentPieces.join("\n\n"));

      // Carry trailing pieces up to overlapChars
      const overlapPieces: string[] = [];
      let overlapLen = 0;
      for (let i = currentPieces.length - 1; i >= 0; i--) {
        const candidate = currentPieces[i];
        if (overlapLen + candidate.length <= overlapChars || overlapPieces.length === 0) {
          overlapPieces.unshift(candidate);
          overlapLen += candidate.length + 2;
        } else {
          break;
        }
      }

      currentPieces = [...overlapPieces, piece];
      currentLen = currentPieces.join("\n\n").length;
    } else {
      currentPieces.push(piece);
      currentLen += addedLen;
    }
  }

  if (currentPieces.length > 0) {
    rawWindows.push(currentPieces.join("\n\n"));
  }

  const totalLen = normalized.length;
  let searchCursor = 0;

  return rawWindows.map((chunkText, chunkIndex) => {
    const anchor = chunkText.slice(0, Math.min(80, chunkText.length));
    const foundAt = normalized.indexOf(anchor, Math.max(0, searchCursor - overlapChars - 200));
    const startOffset = foundAt >= 0 ? foundAt : searchCursor;
    const endOffset = Math.min(totalLen, startOffset + chunkText.length);
    searchCursor = Math.max(searchCursor, startOffset + Math.floor(chunkText.length * 0.5));

    const startPct = Math.round((startOffset / totalLen) * 100);
    const endPct = Math.max(startPct, Math.round((endOffset / totalLen) * 100));
    const section = findSectionAtOffset(spans, startOffset);
    const sections = findSectionsInRange(spans, startOffset, endOffset);

    return {
      id: `chunk-${chunkIndex}`,
      source: params.source,
      title: params.title,
      section,
      sections,
      position: `${startPct}%–${endPct}%`,
      chunkIndex,
      text: chunkText,
      charCount: chunkText.length,
      approxTokens: Math.ceil(chunkText.length / 3.8),
    };
  });
}
