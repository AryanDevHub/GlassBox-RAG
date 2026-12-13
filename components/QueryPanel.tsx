"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Clock,
  Coins,
  Cpu,
  Search,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { SUGGESTED_QUESTIONS } from "@/lib/sample-doc";
import type { QueryResponse } from "@/lib/types";
import { AnswerRenderer } from "./AnswerRenderer";
import { PipelineStepper } from "./PipelineStepper";
import { RerankDrawer } from "./RerankDrawer";

interface QueryPanelProps {
  namespace: string;
  hasIndexedChunks: boolean;
  queryResult: QueryResponse | null;
  onQueryResult: (result: QueryResponse) => void;
  onCitationClick: (citationIndex: number) => void;
  onSelectChunkIndex: (chunkIndex: number) => void;
}

const QUERY_STEPS = [
  "Embed",
  "Retrieve (Top-10)",
  "Rerank (Top-3)",
  "Grounded Synthesis",
] as const;

export function QueryPanel({
  namespace,
  hasIndexedChunks,
  queryResult,
  onQueryResult,
  onCitationClick,
  onSelectChunkIndex,
}: QueryPanelProps) {
  const [query, setQuery] = useState("");
  const [isQuerying, setIsQuerying] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Keyboard shortcut: "/" or Cmd/Ctrl+K focuses the question input bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === "/" && !isEditing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Advance stepper stages smoothly while waiting on /api/query
  useEffect(() => {
    if (!isQuerying) return;
    setActiveStep(0);
    const t1 = setTimeout(() => setActiveStep(1), 650);
    const t2 = setTimeout(() => setActiveStep(2), 1800);
    const t3 = setTimeout(() => setActiveStep(3), 2900);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [isQuerying]);

  const runQuery = async (textToRun: string) => {
    const trimmed = textToRun.trim();
    if (!trimmed) return;

    setQuery(trimmed);
    setIsQuerying(true);
    setError(null);

    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: trimmed, namespace }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Query failed.");
      }

      onQueryResult(data as QueryResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run query.");
    } finally {
      setIsQuerying(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuery(query);
  };

  const availableCitations = queryResult?.topChunks.map((c) => c.citationIndex) ?? [];

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-[#1F1F23] bg-[#0C0C0E]">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-[#1F1F23] px-4 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[#A1A1AA]" />
          <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#FAFAFA]">
            Query &amp; Glass-Box Inspector
          </h2>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
          Guardrail: score &lt; 0.35 → Abstain
        </span>
      </div>

      {/* Query Bar + Suggested Questions */}
      <div className="space-y-3 border-b border-[#1F1F23] p-4">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <label htmlFor="rag-query-input" className="sr-only">
              Ask a question about the indexed document
            </label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" />
            <input
              id="rag-query-input"
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                hasIndexedChunks
                  ? "Ask a question about the indexed document..."
                  : "Index a document on the left first, then ask a question..."
              }
              className="w-full rounded-md border border-[#1F1F23] bg-[#09090B] py-2 pl-9 pr-12 text-sm text-[#FAFAFA] placeholder-[#A1A1AA]/50 transition-colors duration-150 focus:border-[#2E2E34] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B]"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-[#1F1F23] bg-[#0C0C0E] px-1.5 py-0.5 font-mono text-[10px] text-[#A1A1AA] sm:inline-block">
              /
            </kbd>
          </div>
          <motion.button
            type="submit"
            whileTap={{ scale: 0.98 }}
            disabled={isQuerying || !query.trim() || !hasIndexedChunks}
            className="inline-flex shrink-0 items-center gap-2 rounded-md border border-[#FAFAFA] bg-[#FAFAFA] px-4 py-2 text-xs font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[#FAFAFA]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isQuerying ? "Inspecting..." : "Ask"}
          </motion.button>
        </form>

        {/* Suggested Questions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium text-[#A1A1AA]">Try:</span>
          {SUGGESTED_QUESTIONS.map((item) => (
            <motion.button
              key={item.label}
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={!hasIndexedChunks || isQuerying}
              onClick={() => void runQuery(item.question)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                item.isOutOfScope
                  ? "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B] hover:border-[#F59E0B] hover:bg-[#F59E0B]/15"
                  : "border-[#1F1F23] bg-[#09090B] text-[#A1A1AA] hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
              }`}
            >
              {item.label}
            </motion.button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
          >
            {error}
          </div>
        )}
      </div>

      {/* Results Area */}
      <div className="flex-1 space-y-4 p-4" aria-live="polite">
        {!queryResult && !isQuerying && (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#1F1F23] py-16 text-center">
            <Search className="mb-2.5 h-5 w-5 text-[#A1A1AA]/40" />
            <p className="text-xs font-medium text-[#A1A1AA]">
              Ready for Retrieval &amp; Rerank Inspection
            </p>
            <p className="mt-1 max-w-sm text-[11px] text-[#A1A1AA]/60">
              Press <span className="font-mono text-[#FAFAFA]">/</span> to focus
              and inspect Pinecone Top-10 cosine retrieval, Cohere v3.5 Top-3
              reranking, inline citations, and per-stage latency.
            </p>
          </div>
        )}

        {isQuerying && (
          <div className="space-y-3 py-6">
            <PipelineStepper steps={QUERY_STEPS} activeStep={activeStep} />
            <p className="text-center font-mono text-[11px] text-[#A1A1AA]">
              Executing server-side retrieval, Cohere v3.5 rerank, and grounded synthesis...
            </p>
          </div>
        )}

        {queryResult && !isQuerying && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className="space-y-4"
          >
            {/* Answer or Abstention Card */}
            {queryResult.abstained ? (
              <div className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-4">
                <div className="mb-2 flex items-center gap-2 text-[#F59E0B]">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <h3 className="text-sm font-semibold tracking-[-0.02em]">
                    Insufficient Context / Abstained
                  </h3>
                </div>
                <p className="text-xs leading-relaxed text-[#FAFAFA]/90">
                  {queryResult.answer}
                </p>
                {queryResult.abstentionReason && (
                  <div className="mt-3 flex items-center gap-1.5 rounded-md border border-[#F59E0B]/30 bg-[#09090B] px-3 py-2 font-mono text-[11px] tabular-nums text-[#F59E0B]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{queryResult.abstentionReason}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-[#1F1F23] bg-[#09090B] p-4">
                <AnswerRenderer
                  markdown={queryResult.answer}
                  onCitationClick={onCitationClick}
                  availableCitations={availableCitations}
                />
              </div>
            )}

            {/* Telemetry Strip */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#1F1F23] bg-[#09090B] p-3 sm:grid-cols-4">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-[#F59E0B]" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                    Total Time
                  </div>
                  <div className="font-mono text-xs font-semibold tabular-nums text-[#FAFAFA]">
                    {queryResult.telemetry.totalMs}ms
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Cpu className="h-3.5 w-3.5 text-[#10B981]" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                    Ret / Rrk / LLM
                  </div>
                  <div className="font-mono text-xs tabular-nums text-[#FAFAFA]">
                    {queryResult.telemetry.retrieveMs} /{" "}
                    {queryResult.telemetry.rerankMs} /{" "}
                    {queryResult.telemetry.llmMs}ms
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                  Tokens (In / Out)
                </div>
                <div className="font-mono text-xs tabular-nums text-[#FAFAFA]">
                  {queryResult.telemetry.inputTokens.toLocaleString()} /{" "}
                  {queryResult.telemetry.outputTokens.toLocaleString()}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Coins className="h-3.5 w-3.5 text-[#F59E0B]" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                    Est. Cost
                  </div>
                  <div className="font-mono text-xs font-semibold tabular-nums text-[#FAFAFA]">
                    ${queryResult.telemetry.estimatedCostUsd.toFixed(5)}
                  </div>
                </div>
              </div>
            </div>

            {/* Before vs. After Reranking Drawer */}
            <RerankDrawer
              rawRetrieval={queryResult.rawRetrieval}
              topChunks={queryResult.topChunks}
              onSelectChunkIndex={onSelectChunkIndex}
            />
          </motion.div>
        )}
      </div>
    </section>
  );
}
