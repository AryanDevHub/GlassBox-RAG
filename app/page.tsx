"use client";

import { useState } from "react";
import { MotionConfig } from "framer-motion";
import { Header } from "@/components/Header";
import { KnowledgePanel } from "@/components/KnowledgePanel";
import { QueryPanel } from "@/components/QueryPanel";
import type { IndexedChunk, QueryResponse } from "@/lib/types";

export default function HomePage() {
  const [namespace, setNamespace] = useState("session-signed");
  const [chunks, setChunks] = useState<IndexedChunk[]>([]);
  const [isSampleDoc, setIsSampleDoc] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);
  const [highlightedChunkIndex, setHighlightedChunkIndex] = useState<number | null>(null);
  const [highlightPulseKey, setHighlightPulseKey] = useState(0);

  const handleIndexed = (data: {
    namespace: string;
    chunks: IndexedChunk[];
    latencyMs: number;
    isSampleDoc: boolean;
  }) => {
    setNamespace(data.namespace);
    setChunks(data.chunks);
    setIsSampleDoc(data.isSampleDoc);
    setQueryResult(null);
    setHighlightedChunkIndex(null);
  };

  const triggerHighlight = (chunkIndex: number) => {
    setHighlightedChunkIndex(chunkIndex);
    setHighlightPulseKey((k) => k + 1);
  };

  const handleCitationClick = (citationIndex: number) => {
    if (!queryResult) return;
    const match = queryResult.topChunks.find(
      (c) => c.citationIndex === citationIndex
    );
    if (match) {
      triggerHighlight(match.metadata.chunkIndex);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col bg-transparent text-[#FAFAFA]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-[#F59E0B] focus:bg-[#0C0C0E] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#FAFAFA]"
        >
          Skip to inspector
        </a>
        <Header namespace={namespace} chunkCount={chunks.length} />

        <main
          id="main-content"
          className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-12"
        >
          <div className="lg:col-span-5">
            <KnowledgePanel
              chunks={chunks}
              topChunks={queryResult?.topChunks ?? []}
              highlightedChunkIndex={highlightedChunkIndex}
              highlightPulseKey={highlightPulseKey}
              onIndexed={handleIndexed}
            />
          </div>

          <div className="lg:col-span-7">
            <QueryPanel
              hasIndexedChunks={chunks.length > 0}
              isSampleDoc={isSampleDoc}
              queryResult={queryResult}
              onQueryResult={(res) => {
                setQueryResult(res);
                setHighlightedChunkIndex(null);
              }}
              onCitationClick={handleCitationClick}
              onSelectChunkIndex={triggerHighlight}
            />
          </div>
        </main>
      </div>
    </MotionConfig>
  );
}
