"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { BookOpen, CheckCircle2, Database, FileText, Upload } from "lucide-react";
import { SAMPLE_DOC_SOURCE, SAMPLE_DOC_TEXT, SAMPLE_DOC_TITLE } from "@/lib/sample-doc";
import type { IndexedChunk, RerankedChunk } from "@/lib/types";
import { PipelineStepper } from "./PipelineStepper";

interface KnowledgePanelProps {
  namespace: string;
  chunks: IndexedChunk[];
  topChunks: RerankedChunk[];
  highlightedChunkIndex: number | null;
  highlightPulseKey: number;
  onIndexed: (data: {
    namespace: string;
    chunks: IndexedChunk[];
    latencyMs: number;
  }) => void;
}

const INGEST_STEPS = ["Chunk", "Embed (768d)", "Upsert", "Ready"] as const;

export function KnowledgePanel({
  namespace,
  chunks,
  topChunks,
  highlightedChunkIndex,
  highlightPulseKey,
  onIndexed,
}: KnowledgePanelProps) {
  const [title, setTitle] = useState(SAMPLE_DOC_TITLE);
  const [source, setSource] = useState(SAMPLE_DOC_SOURCE);
  const [text, setText] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [ingestStep, setIngestStep] = useState(0);
  const [ingestStats, setIngestStats] = useState<{
    chunkCount: number;
    latencyMs: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chunkRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const citationMap = new Map<number, RerankedChunk>();
  for (const tc of topChunks) {
    citationMap.set(tc.metadata.chunkIndex, tc);
  }

  useEffect(() => {
    if (highlightedChunkIndex === null) return;
    const el = chunkRefs.current[highlightedChunkIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedChunkIndex, highlightPulseKey]);

  useEffect(() => {
    if (!isIndexing) return;
    setIngestStep(0);
    const t1 = setTimeout(() => setIngestStep(1), 250);
    const t2 = setTimeout(() => setIngestStep(2), 1400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [isIndexing]);

  const handleLoadSample = () => {
    setTitle(SAMPLE_DOC_TITLE);
    setSource(SAMPLE_DOC_SOURCE);
    setText(SAMPLE_DOC_TEXT);
    setError(null);
  };

  const handleFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".txt") && !lower.endsWith(".md")) {
      setError("Only .txt and .md files are supported.");
      return;
    }
    const content = await file.text();
    setSource(file.name);
    setTitle(file.name.replace(/\.(txt|md)$/i, ""));
    setText(content);
    setError(null);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFile(file);
    }
  };

  const handleIndex = async () => {
    if (!text.trim()) {
      setError("Please paste text, upload a .txt/.md file, or load the sample document.");
      return;
    }

    setIsIndexing(true);
    setError(null);

    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          title: title.trim() || "Untitled Document",
          source: source.trim() || "pasted-text.txt",
          namespace,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to index document.");
      }

      setIngestStep(3);
      setIngestStats({
        chunkCount: data.chunkCount,
        latencyMs: data.latencyMs,
      });

      onIndexed({
        namespace: data.namespace,
        chunks: data.chunks,
        latencyMs: data.latencyMs,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Indexing failed.");
    } finally {
      setIsIndexing(false);
    }
  };

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-[#1F1F23] bg-[#0C0C0E]">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-[#1F1F23] px-4 py-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[#A1A1AA]" />
          <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#FAFAFA]">
            Knowledge Source
          </h2>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={handleLoadSample}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F23] bg-[#09090B] px-2.5 py-1 text-xs font-medium text-[#FAFAFA] transition-colors duration-150 hover:border-[#2E2E34] hover:bg-[#121215]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#F59E0B]" />
          Load Sample Doc
        </motion.button>
      </div>

      {/* Input & Upload Area */}
      <div className="space-y-3 border-b border-[#1F1F23] p-4">
        <div className="flex items-center gap-2">
          <label htmlFor="doc-title-input" className="sr-only">
            Document Title
          </label>
          <input
            id="doc-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Document title..."
            className="w-full rounded-md border border-[#1F1F23] bg-[#09090B] px-3 py-1.5 text-xs text-[#FAFAFA] placeholder-[#A1A1AA]/60 transition-colors focus:border-[#2E2E34] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B]"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#1F1F23] bg-[#09090B] px-3 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors duration-150 hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
          >
            <Upload className="h-3.5 w-3.5" />
            .txt / .md
          </motion.button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => void handleDrop(e)}
          className={`relative rounded-md border transition-colors duration-150 ${
            isDragging
              ? "border-[#F59E0B] bg-[#121215]"
              : "border-[#1F1F23] bg-[#09090B] focus-within:border-[#2E2E34]"
          }`}
        >
          <label htmlFor="doc-text-input" className="sr-only">
            Document Content
          </label>
          <textarea
            id="doc-text-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder="Paste enterprise policy, documentation, or drag & drop a .txt / .md file here..."
            className="w-full resize-y rounded-md bg-transparent p-3 font-mono text-xs leading-relaxed text-[#FAFAFA] placeholder-[#A1A1AA]/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B]"
          />
          {isDragging && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-[#09090B]/90 text-xs font-medium text-[#F59E0B]">
              Drop .txt or .md file to load
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={() => void handleIndex()}
            disabled={isIndexing || !text.trim()}
            className="inline-flex items-center gap-2 rounded-md border border-[#F59E0B] bg-[#F59E0B] px-3.5 py-1.5 text-xs font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[#F59E0B]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Database className="h-3.5 w-3.5" />
            {isIndexing ? "Indexing..." : "Index Document"}
          </motion.button>

          {ingestStats && !isIndexing && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F23] bg-[#09090B] px-2.5 py-1 font-mono text-[11px] tabular-nums text-[#A1A1AA]">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />
              <span className="text-[#FAFAFA]">{ingestStats.chunkCount} chunks</span>
              <span className="text-[#2E2E34]">·</span>
              <span>{ingestStats.latencyMs}ms</span>
            </div>
          )}
        </div>

        {isIndexing && <PipelineStepper steps={INGEST_STEPS} activeStep={ingestStep} />}
      </div>

      {/* Source Inspector List */}
      <div className="flex items-center justify-between border-b border-[#1F1F23] bg-[#09090B] px-4 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
          Source Inspector ({chunks.length})
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[#A1A1AA]/70">
          ~1,000 tok · 15% overlap
        </span>
      </div>

      <div className="max-h-[460px] flex-1 space-y-2 overflow-y-auto p-4">
        {chunks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#1F1F23] py-12 text-center">
            <FileText className="mb-2 h-5 w-5 text-[#A1A1AA]/40" />
            <p className="text-xs font-medium text-[#A1A1AA]">
              No chunks indexed yet
            </p>
            <p className="mt-1 max-w-[260px] text-[11px] text-[#A1A1AA]/60">
              Load the sample document and index it to inspect chunk boundaries and
              section metadata.
            </p>
          </div>
        ) : (
          chunks.map((chunk) => {
            const isHighlighted = highlightedChunkIndex === chunk.chunkIndex;
            const cited = citationMap.get(chunk.chunkIndex);

            return (
              <div
                key={chunk.id}
                ref={(el) => {
                  chunkRefs.current[chunk.chunkIndex] = el;
                }}
                className={`rounded-lg border p-3 transition-colors duration-150 ${
                  isHighlighted
                    ? "border-[#2E2E34] border-l-2 border-l-[#F59E0B] bg-[#121215]"
                    : cited
                    ? "border-[#2E2E34] bg-[#09090B] hover:bg-[#121215]"
                    : "border-[#1F1F23] bg-[#09090B] hover:border-[#2E2E34] hover:bg-[#121215]"
                }`}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded border border-[#1F1F23] bg-[#0C0C0E] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#FAFAFA]">
                      #{chunk.chunkIndex}
                    </span>
                    <span className="rounded border border-[#1F1F23] bg-[#0C0C0E] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
                      {chunk.section}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cited && (
                      <span className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#F59E0B]">
                        Cited [{cited.citationIndex}] · {cited.relevanceScore.toFixed(2)}
                      </span>
                    )}
                    <span className="font-mono text-[10px] tabular-nums text-[#A1A1AA]/70">
                      {chunk.position} · ~{chunk.approxTokens}t
                    </span>
                  </div>
                </div>

                <p className="line-clamp-4 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#A1A1AA]">
                  {chunk.text}
                </p>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
