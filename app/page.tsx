"use client";

import { useState } from "react";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { EvidenceInspector } from "@/components/EvidenceInspector";
import { Header } from "@/components/Header";
import { KnowledgePanel } from "@/components/KnowledgePanel";
import { QueryPanel } from "@/components/QueryPanel";
import type { DocumentMeta, IndexedChunk, QueryResponse } from "@/lib/types";

export default function HomePage() {
  const [namespace, setNamespace] = useState("session-signed");
  const [chunks, setChunks] = useState<IndexedChunk[]>([]);
  const [documentMeta, setDocumentMeta] = useState<DocumentMeta | null>(null);
  const [isSampleDoc, setIsSampleDoc] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);
  const [highlightedChunkIndex, setHighlightedChunkIndex] = useState<number | null>(null);
  const [highlightPulseKey, setHighlightPulseKey] = useState(0);
  const [sampleLoadRequestKey, setSampleLoadRequestKey] = useState(0);

  // Adaptive workspace shell state
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isEvidenceOpen, setIsEvidenceOpen] = useState(false);
  const [hasVerifiedIngest, setHasVerifiedIngest] = useState(false);
  const [hasVerifiedQuery, setHasVerifiedQuery] = useState(false);

  const handleIndexed = (data: {
    namespace: string;
    chunks: IndexedChunk[];
    latencyMs: number;
    isSampleDoc: boolean;
    pageCount?: number;
    append?: boolean;
  }) => {
    setNamespace(data.namespace);
    setHasVerifiedIngest(true);
    if (data.append) {
      setChunks((prev) => {
        const next = [...prev, ...data.chunks];
        setDocumentMeta((m) =>
          m
            ? { ...m, totalChunks: next.length }
            : {
                fileName: next[0]?.source ?? "document",
                title: next[0]?.title ?? "Document",
                pageCount: data.pageCount,
                totalChunks: next.length,
              }
        );
        return next;
      });
    } else {
      setChunks(data.chunks);
      setDocumentMeta(
        data.chunks.length > 0
          ? {
              fileName: data.chunks[0].source,
              title: data.chunks[0].title,
              pageCount: data.pageCount,
              totalChunks: data.chunks.length,
            }
          : null
      );
      setIsSampleDoc(data.isSampleDoc);
      setQueryResult(null);
      setHighlightedChunkIndex(null);
      setIsEvidenceOpen(false);
    }
  };

  const triggerHighlight = (chunkIndex: number) => {
    setHighlightedChunkIndex(chunkIndex);
    setHighlightPulseKey((k) => k + 1);
  };

  const handleCitationClick = (
    citationIndex: number,
    turnResponse?: QueryResponse
  ) => {
    const targetResponse = turnResponse ?? queryResult;
    if (!targetResponse) return;
    if (turnResponse && turnResponse !== queryResult) {
      setQueryResult(turnResponse);
    }
    const match = targetResponse.topChunks.find(
      (c) => c.citationIndex === citationIndex
    );
    if (match) {
      triggerHighlight(match.metadata.chunkIndex);
      setIsEvidenceOpen(true);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col bg-transparent text-[#F5F5F5]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:border focus:border-[#FF7138] focus:bg-[#111318] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#F5F5F5]"
        >
          Skip to workspace
        </a>

        <Header
          namespace={namespace}
          chunkCount={chunks.length}
          citedCount={queryResult?.topChunks.length ?? 0}
          isSidebarOpen={isSidebarOpen}
          isEvidenceOpen={isEvidenceOpen}
          hasVerifiedIngest={hasVerifiedIngest}
          hasVerifiedQuery={hasVerifiedQuery}
          onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
          onToggleEvidence={() => setIsEvidenceOpen((prev) => !prev)}
        />

        <main
          id="main-content"
          className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 p-4 sm:p-6 lg:flex-row lg:items-start"
        >
          {/* Collapsible Left Knowledge Base Sidebar */}
          <AnimatePresence initial={false}>
            {isSidebarOpen && (
              <motion.aside
                key="knowledge-sidebar"
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.18 }}
                className="w-full shrink-0 lg:w-[310px] xl:w-[325px]"
              >
                <KnowledgePanel
                  chunks={chunks}
                  topChunks={queryResult?.topChunks ?? []}
                  highlightedChunkIndex={highlightedChunkIndex}
                  highlightPulseKey={highlightPulseKey}
                  sampleLoadRequestKey={sampleLoadRequestKey}
                  onIndexed={handleIndexed}
                />
              </motion.aside>
            )}
          </AnimatePresence>

          {/* Spacious Central Query & Conversation Workspace */}
          <div className="min-w-0 flex-1">
            <QueryPanel
              hasIndexedChunks={chunks.length > 0}
              isSampleDoc={isSampleDoc}
              documentMeta={documentMeta}
              queryResult={queryResult}
              onQueryResult={(res) => {
                setQueryResult(res);
                setHasVerifiedQuery(true);
                if (!res.abstained && res.topChunks.length > 0) {
                  triggerHighlight(res.topChunks[0].metadata.chunkIndex);
                } else {
                  setHighlightedChunkIndex(null);
                }
              }}
              onCitationClick={handleCitationClick}
              onSelectChunkIndex={(idx) => {
                triggerHighlight(idx);
                setIsEvidenceOpen(true);
              }}
              onQuickLoadSample={() => {
                setIsSidebarOpen(true);
                setSampleLoadRequestKey((k) => k + 1);
              }}
              onOpenKnowledgeBase={() => setIsSidebarOpen(true)}
            />
          </div>

          {/* Contextual Collapsible Right Evidence Inspector */}
          <AnimatePresence initial={false}>
            {isEvidenceOpen && (
              <motion.aside
                key="evidence-inspector"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={{ duration: 0.18 }}
                className="w-full shrink-0 lg:sticky lg:top-20 lg:w-[340px] xl:w-[360px]"
              >
                <EvidenceInspector
                  topChunks={queryResult?.topChunks ?? []}
                  citations={queryResult?.citations}
                  claims={queryResult?.claims ?? []}
                  abstained={queryResult?.abstained}
                  abstentionReason={queryResult?.abstentionReason}
                  selectedChunkIndex={highlightedChunkIndex}
                  onSelectChunkIndex={triggerHighlight}
                  onClose={() => setIsEvidenceOpen(false)}
                />
              </motion.aside>
            )}
          </AnimatePresence>
        </main>
      </div>
    </MotionConfig>
  );
}
