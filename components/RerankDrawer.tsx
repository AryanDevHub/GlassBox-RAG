"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, GitCompare, Minus } from "lucide-react";
import type { RawRetrievalChunk, RerankedChunk } from "@/lib/types";

interface RerankDrawerProps {
  rawRetrieval: RawRetrievalChunk[];
  topChunks: RerankedChunk[];
  onSelectChunkIndex: (chunkIndex: number) => void;
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 34 };

export function RerankDrawer({
  rawRetrieval,
  topChunks,
  onSelectChunkIndex,
}: RerankDrawerProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (rawRetrieval.length === 0) return null;

  const rerankMap = new Map<string, RerankedChunk>();
  for (const item of topChunks) {
    rerankMap.set(item.id, item);
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[#1F1F23] bg-[#09090B]">
      <motion.button
        type="button"
        aria-expanded={isOpen}
        whileTap={{ scale: 0.995 }}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors duration-150 hover:bg-[#121215] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F59E0B]"
      >
        <div className="flex items-center gap-2.5">
          <GitCompare className="h-4 w-4 text-[#F59E0B]" />
          <span className="text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
            Before vs. After Reranking
          </span>
          <span className="rounded border border-[#1F1F23] bg-[#0C0C0E] px-2 py-0.5 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
            Top-10 Pinecone → Top-{topChunks.length} Cohere v3.5
          </span>
        </div>
        {isOpen ? (
          <ChevronDown className="h-4 w-4 text-[#A1A1AA]" />
        ) : (
          <ChevronRight className="h-4 w-4 text-[#A1A1AA]" />
        )}
      </motion.button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING}
            className="overflow-hidden border-t border-[#1F1F23]"
          >
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1F1F23] bg-[#0C0C0E] font-mono text-[11px] text-[#A1A1AA]">
                    <th className="px-3 py-2 font-medium">Raw</th>
                    <th className="px-3 py-2 font-medium">Rerank</th>
                    <th className="px-3 py-2 font-medium">Delta</th>
                    <th className="min-w-[180px] px-3 py-2 font-medium">
                      Cosine vs. Rerank Score
                    </th>
                    <th className="px-3 py-2 font-medium">Section / Chunk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F1F23]">
                  {rawRetrieval.map((raw, idx) => {
                    const reranked = rerankMap.get(raw.id);
                    const isSelected = Boolean(reranked);
                    const delta = reranked ? reranked.rankDelta : null;
                    const cosinePct = Math.max(4, Math.min(100, Math.round(raw.cosineScore * 100)));
                    const rerankPct = reranked
                      ? Math.max(4, Math.min(100, Math.round(reranked.relevanceScore * 100)))
                      : 0;

                    return (
                      <motion.tr
                        key={raw.id}
                        tabIndex={0}
                        role="button"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.16, delay: idx * 0.025 }}
                        onClick={() => onSelectChunkIndex(raw.metadata.chunkIndex)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectChunkIndex(raw.metadata.chunkIndex);
                          }
                        }}
                        className={`cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F59E0B] ${
                          isSelected
                            ? "bg-[#0C0C0E] hover:bg-[#121215]"
                            : "bg-[#09090B] text-[#A1A1AA] hover:bg-[#121215]"
                        }`}
                      >
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#A1A1AA]">
                          #{raw.rawRank}
                        </td>

                        <td className="px-3 py-2.5 font-mono tabular-nums">
                          {reranked ? (
                            <span className="inline-flex items-center rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-semibold text-[#F59E0B]">
                              #{reranked.rerankRank} [{reranked.citationIndex}]
                            </span>
                          ) : (
                            <span className="text-[#A1A1AA]/40">Filtered</span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 font-mono tabular-nums">
                          {delta === null ? (
                            <span className="text-[#A1A1AA]/40">—</span>
                          ) : delta > 0 ? (
                            <span className="inline-flex items-center gap-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#10B981]">
                              <ArrowUp className="h-3 w-3" />+{delta}
                            </span>
                          ) : delta < 0 ? (
                            <span className="inline-flex items-center gap-0.5 rounded border border-[#EF4444]/30 bg-[#EF4444]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#EF4444]">
                              <ArrowDown className="h-3 w-3" />
                              {delta}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 rounded border border-[#1F1F23] bg-[#0C0C0E] px-1.5 py-0.5 text-[11px] text-[#A1A1AA]">
                              <Minus className="h-3 w-3" />0
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="w-12 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                                {raw.cosineScore.toFixed(3)}
                              </span>
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#1F1F23]">
                                <div
                                  className="h-full rounded-full bg-[#A1A1AA]/70"
                                  style={{ width: `${cosinePct}%` }}
                                />
                              </div>
                            </div>
                            {reranked && (
                              <div className="flex items-center gap-2">
                                <span
                                  className={`w-12 font-mono text-[10px] font-semibold tabular-nums ${
                                    reranked.relevanceScore >= 0.35
                                      ? "text-[#10B981]"
                                      : "text-[#EF4444]"
                                  }`}
                                >
                                  {reranked.relevanceScore.toFixed(3)}
                                </span>
                                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#1F1F23]">
                                  <div
                                    className={`h-full rounded-full ${
                                      reranked.relevanceScore >= 0.35
                                        ? "bg-[#10B981]"
                                        : "bg-[#EF4444]"
                                    }`}
                                    style={{ width: `${rerankPct}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="max-w-[240px] truncate px-3 py-2.5">
                          <span className="font-medium text-[#FAFAFA]">
                            {raw.metadata.section}
                          </span>
                          <span className="ml-1.5 font-mono text-[10px] tabular-nums text-[#A1A1AA]/70">
                            (#{raw.metadata.chunkIndex} · {raw.metadata.position})
                          </span>
                        </td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
