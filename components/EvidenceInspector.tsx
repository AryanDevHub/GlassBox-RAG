"use client";

import type { ReactNode } from "react";
import { FileSearch, FileText, X } from "lucide-react";
import type { CitationRecord, ClaimVerification, RerankedChunk } from "@/lib/types";

interface EvidenceInspectorProps {
  topChunks: RerankedChunk[];
  citations?: CitationRecord[];
  claims?: ClaimVerification[];
  abstained?: boolean;
  abstentionReason?: string;
  selectedChunkIndex: number | null;
  onSelectChunkIndex: (chunkIndex: number) => void;
  onClose: () => void;
}

/**
 * Highlights a matched evidence quote inside the chunk text without mutating
 * the original source string.
 */
function renderHighlightedPassage(text: string, quotes: string[]): ReactNode {
  const validQuotes = quotes
    .map((q) => q.trim())
    .filter((q) => q.length >= 12);

  if (validQuotes.length === 0) {
    return text;
  }

  const lowerText = text.toLowerCase();
  for (const quote of validQuotes) {
    const idx = lowerText.indexOf(quote.toLowerCase());
    if (idx !== -1) {
      const before = text.slice(0, idx);
      const match = text.slice(idx, idx + quote.length);
      const after = text.slice(idx + quote.length);
      return (
        <>
          {before}
          <mark className="rounded bg-[#FF7138]/25 px-0.5 text-[#F5F5F5] ring-1 ring-[#FF7138]/40">
            {match}
          </mark>
          {after}
        </>
      );
    }
  }

  return text;
}

export function EvidenceInspector({
  topChunks,
  citations = [],
  claims = [],
  abstained = false,
  abstentionReason,
  selectedChunkIndex,
  onSelectChunkIndex,
  onClose,
}: EvidenceInspectorProps) {
  const activeChunk =
    topChunks.find((c) => c.metadata.chunkIndex === selectedChunkIndex) ??
    topChunks[0] ??
    null;

  const activeCitation = activeChunk
    ? citations.find((c) => c.citationIndex === activeChunk.citationIndex)
    : undefined;

  const chunkSpanLabel =
    activeCitation && activeCitation.chunkIndices.length > 1
      ? `#${activeCitation.chunkIndices[0]}–#${
          activeCitation.chunkIndices[activeCitation.chunkIndices.length - 1]
        }`
      : activeChunk
      ? `#${activeChunk.metadata.chunkIndex}`
      : "";

  const displayText =
    activeCitation?.expandedText || activeChunk?.metadata.text || "";

  const matchingQuotes = activeChunk
    ? claims
        .filter(
          (cl) =>
            cl.citationIndex === activeChunk.citationIndex &&
            cl.evidenceQuote?.trim()
        )
        .map((cl) => cl.evidenceQuote)
    : [];

  return (
    <div className="gb-glass-panel rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center gap-2">
          <FileSearch className="h-4 w-4 text-[#FF9B52]" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#F5F5F5]">
            Evidence Inspector
          </h2>
          <span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-[#969BA5]">
            Source Passage
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close evidence inspector"
          className="rounded-lg p-1 text-[#969BA5] transition-colors hover:bg-white/[0.06] hover:text-[#F5F5F5]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {topChunks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#191B21]/45 px-4 py-8 text-center">
          <FileText className="mx-auto mb-2 h-5 w-5 text-[#969BA5]/60" />
          <p className="text-xs font-medium text-[#F5F5F5]">
            {abstained ? "Abstained — no grounded evidence" : "No evidence selected"}
          </p>
          <p className="mt-1 text-[11px] text-[#969BA5]">
            {abstained && abstentionReason
              ? abstentionReason
              : "Ask a question and select any citation ([1], [2], [3]) to inspect the exact source chunk."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Citation Selector Pills */}
          <div className="flex flex-wrap gap-1.5">
            {topChunks.map((chunk) => {
              const isSelected = activeChunk?.id === chunk.id;
              return (
                <button
                  key={chunk.id}
                  type="button"
                  onClick={() => onSelectChunkIndex(chunk.metadata.chunkIndex)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                    isSelected
                      ? "border-[#FF7138]/60 bg-[#FF7138]/15 text-[#FF9B52]"
                      : "border-white/[0.09] bg-[#191B21]/60 text-[#969BA5] hover:border-white/[0.18] hover:text-[#F5F5F5]"
                  }`}
                >
                  [{chunk.citationIndex}] · #{chunk.metadata.chunkIndex}
                </button>
              );
            })}
          </div>

          {activeChunk && (
            <div className="gb-glass-elevated space-y-3 rounded-xl p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[10px] uppercase tracking-wider text-[#FF9B52]">
                    {activeChunk.metadata.source || activeChunk.metadata.title}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-[#F5F5F5]">
                    {activeChunk.metadata.section}
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-[#10B981]/30 bg-[#10B981]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#10B981]">
                  {activeChunk.relevanceScore.toFixed(3)}
                </span>
              </div>

              <div className="gb-glass-reading max-h-72 overflow-y-auto rounded-lg p-3 font-mono text-[11px] leading-relaxed text-[#F5F5F5]/95 whitespace-pre-wrap">
                {renderHighlightedPassage(displayText, matchingQuotes)}
              </div>

              <div className="grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-2.5 font-mono text-[10px] tabular-nums">
                <div>
                  <div className="text-[#969BA5]">
                    {activeCitation && activeCitation.chunkIndices.length > 1
                      ? "Chunk Span"
                      : "Chunk ID"}
                  </div>
                  <div className="font-semibold text-[#F5F5F5]">
                    {chunkSpanLabel}
                  </div>
                </div>
                <div>
                  <div className="text-[#969BA5]">Retrieval</div>
                  <div className="font-semibold text-[#F5F5F5]">
                    #{activeChunk.rawRank}
                  </div>
                </div>
                <div>
                  <div className="text-[#969BA5]">Reranked</div>
                  <div className="font-semibold text-[#FF9B52]">
                    #{activeChunk.rerankRank}
                  </div>
                </div>
              </div>

              {activeChunk.metadata.position && (
                <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[10px] text-[#969BA5]">
                  <span>Document span</span>
                  <span className="text-[#F5F5F5]">
                    {activeChunk.metadata.position}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
