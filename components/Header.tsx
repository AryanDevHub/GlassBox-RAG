"use client";

import { Layers, ScanSearch } from "lucide-react";

interface HeaderProps {
  namespace: string;
  chunkCount: number;
}

export function Header({ namespace, chunkCount }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.09] bg-[#0D0F12]/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.04] text-[#FAFAFA]">
            <ScanSearch className="h-4 w-4 text-[#FF9B52]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-[-0.02em] text-[#FAFAFA] sm:text-lg">
                GlassBox RAG
              </h1>
              <span className="hidden rounded border border-white/[0.08] bg-[#0D0F12] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#A1A1AA] sm:inline-block">
                v1.0
              </span>
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Human-Centered Retrieval &amp; Rerank Inspector
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {chunkCount > 0 && (
            <div className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0D0F12] px-2.5 py-1 font-mono text-[11px] tabular-nums text-[#A1A1AA] md:flex">
              <Layers className="h-3.5 w-3.5 text-[#A1A1AA]" />
              <span>{namespace}</span>
              <span className="text-white/20">/</span>
              <span className="text-[#10B981]">{chunkCount} chunks</span>
            </div>
          )}

          <div className="flex items-center gap-2 rounded-md border border-white/[0.08] bg-[#0D0F12] px-2.5 py-1 font-mono text-[11px] text-[#A1A1AA]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            <span>Gemini · Pinecone · Cohere v3.5</span>
          </div>
        </div>
      </div>
    </header>
  );
}
