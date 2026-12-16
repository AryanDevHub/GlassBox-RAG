"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  Layers,
  PanelLeft,
  PanelRight,
  Server,
} from "lucide-react";

interface HeaderProps {
  namespace: string;
  chunkCount: number;
  citedCount: number;
  isSidebarOpen: boolean;
  isEvidenceOpen: boolean;
  hasVerifiedIngest: boolean;
  hasVerifiedQuery: boolean;
  onToggleSidebar: () => void;
  onToggleEvidence: () => void;
}

export function Header({
  namespace,
  chunkCount,
  citedCount,
  isSidebarOpen,
  isEvidenceOpen,
  hasVerifiedIngest,
  hasVerifiedQuery,
  onToggleSidebar,
  onToggleEvidence,
}: HeaderProps) {
  const [statusOpen, setStatusOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!statusOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setStatusOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStatusOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [statusOpen]);

  const anyVerified = hasVerifiedIngest || hasVerifiedQuery;

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.16] bg-[#16121e]/50 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_14px_44px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.16)]">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand Identity */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#FF9B52]/40 bg-[#08090B]/90 shadow-[0_0_26px_-4px_rgba(255,113,56,0.5)] ring-1 ring-inset ring-white/20">
            <img
              src="/logo.jpg"
              alt="GlassBox logo"
              className="h-full w-full scale-125 object-cover"
            />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-[-0.02em] text-[#F5F5F5] sm:text-lg">
                GlassBox
              </h1>
              <span className="hidden rounded-full border border-[#FF7138]/25 bg-[#FF7138]/10 px-2 py-0.5 text-[10px] font-medium text-[#FF9B52] sm:inline-block">
                Document Intelligence
              </span>
            </div>
            <p className="text-xs text-[#969BA5]">
              Intelligence you can inspect.
            </p>
          </div>
        </div>

        {/* Contextual Navigation & Truthful Provider Connectivity Popover */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <nav
            aria-label="Workspace panels"
            className="flex items-center gap-1 rounded-xl border border-white/[0.13] bg-white/[0.05] p-1 backdrop-blur-xl ring-1 ring-inset ring-white/[0.08]"
          >
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-pressed={isSidebarOpen}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                isSidebarOpen
                  ? "bg-[#FF7138]/15 text-[#F5F5F5] ring-1 ring-inset ring-[#FF7138]/35"
                  : "text-[#969BA5] hover:bg-white/[0.05] hover:text-[#F5F5F5]"
              }`}
            >
              <PanelLeft className="h-3.5 w-3.5 text-[#FF9B52]" />
              <span className="hidden sm:inline">Knowledge Base</span>
              {chunkCount > 0 && (
                <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#F5F5F5]">
                  {chunkCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleEvidence}
              aria-pressed={isEvidenceOpen}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                isEvidenceOpen
                  ? "bg-[#FF7138]/15 text-[#F5F5F5] ring-1 ring-inset ring-[#FF7138]/35"
                  : "text-[#969BA5] hover:bg-white/[0.05] hover:text-[#F5F5F5]"
              }`}
            >
              <PanelRight className="h-3.5 w-3.5 text-[#FF9B52]" />
              <span className="hidden sm:inline">Evidence</span>
              {citedCount > 0 && (
                <span className="rounded bg-[#FF7138]/20 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#FF9B52]">
                  {citedCount}
                </span>
              )}
            </button>
          </nav>

          <div className="hidden h-5 w-px bg-white/[0.1] sm:block" aria-hidden="true" />

          {/* Truthful Provider Popover */}
          <div className="relative" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setStatusOpen((prev) => !prev)}
              aria-expanded={statusOpen}
              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.13] bg-white/[0.06] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5F5] backdrop-blur-xl ring-1 ring-inset ring-white/[0.08] transition-colors duration-150 hover:border-[#FF9B52]/40 hover:bg-white/[0.1]"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  anyVerified ? "bg-[#10B981]" : "bg-[#969BA5]"
                }`}
              />
              <span className="hidden md:inline">
                {anyVerified ? "Verified" : "Configured"}
              </span>
              <ChevronDown className="h-3 w-3 text-[#969BA5]" />
            </button>

            <AnimatePresence>
              {statusOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="gb-glass-elevated absolute right-0 mt-2 w-72 rounded-2xl p-3.5"
                >
                  <div className="mb-2.5 flex items-center justify-between border-b border-white/[0.08] pb-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F5F5F5]">
                      <Server className="h-3.5 w-3.5 text-[#FF9B52]" />
                      <span>Provider Pipeline</span>
                    </div>
                    <span className="font-mono text-[10px] text-[#969BA5]">
                      Server-side only
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#111318]/70 px-2.5 py-2">
                      <div>
                        <div className="font-medium text-[#F5F5F5]">Gemini</div>
                        <div className="font-mono text-[10px] text-[#969BA5]">
                          768d embeddings · 2.5-flash
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                          hasVerifiedIngest || hasVerifiedQuery
                            ? "text-[#10B981]"
                            : "text-[#FF9B52]"
                        }`}
                      >
                        {hasVerifiedIngest || hasVerifiedQuery ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Verified
                          </>
                        ) : (
                          "Configured"
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#111318]/70 px-2.5 py-2">
                      <div>
                        <div className="font-medium text-[#F5F5F5]">Pinecone</div>
                        <div className="font-mono text-[10px] text-[#969BA5]">
                          Cosine · Top-10 retrieval
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                          hasVerifiedIngest || hasVerifiedQuery
                            ? "text-[#10B981]"
                            : "text-[#FF9B52]"
                        }`}
                      >
                        {hasVerifiedIngest || hasVerifiedQuery ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Verified
                          </>
                        ) : (
                          "Configured"
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#111318]/70 px-2.5 py-2">
                      <div>
                        <div className="font-medium text-[#F5F5F5]">
                          Cohere Rerank
                        </div>
                        <div className="font-mono text-[10px] text-[#969BA5]">
                          rerank-v3.5 · Top-3
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                          hasVerifiedQuery ? "text-[#10B981]" : "text-[#FF9B52]"
                        }`}
                      >
                        {hasVerifiedQuery ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            Verified
                          </>
                        ) : (
                          "Configured"
                        )}
                      </span>
                    </div>
                  </div>

                  {chunkCount > 0 && (
                    <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.08] pt-2 font-mono text-[10px] text-[#969BA5]">
                      <span className="flex items-center gap-1 truncate">
                        <Layers className="h-3 w-3 shrink-0 text-[#FF9B52]" />
                        <span className="truncate">{namespace}</span>
                      </span>
                      <span className="shrink-0 text-[#10B981]">
                        {chunkCount} chunks
                      </span>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </header>
  );
}
