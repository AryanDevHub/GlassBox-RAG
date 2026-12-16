"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { BookOpen, CheckCircle2, Database, FileText, Upload, X } from "lucide-react";
import { SAMPLE_DOC_SOURCE, SAMPLE_DOC_TEXT, SAMPLE_DOC_TITLE } from "@/lib/sample-doc";
import type { IndexedChunk, RerankedChunk } from "@/lib/types";
import { PipelineStepper } from "./PipelineStepper";

interface KnowledgePanelProps {
  chunks: IndexedChunk[];
  topChunks: RerankedChunk[];
  highlightedChunkIndex: number | null;
  highlightPulseKey: number;
  sampleLoadRequestKey?: number;
  onIndexed: (data: {
    namespace: string;
    chunks: IndexedChunk[];
    latencyMs: number;
    isSampleDoc: boolean;
    pageCount?: number;
    append?: boolean;
  }) => void;
}

const INGEST_STEPS = ["Extract & Chunk", "Embed (768d)", "Upsert", "Ready"] as const;

const ACCEPTED_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
] as const;

const TEXT_PREVIEW_EXTENSIONS = new Set([".txt", ".md", ".csv", ".json"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const CLIENT_DOC_EXTENSIONS = new Set([".pdf", ".docx"]);

const MAX_CLIENT_DOC_BYTES = 10 * 1024 * 1024; // 10 MB client-side PDF/DOCX limit
const MAX_SERVER_FILE_BYTES = 4 * 1024 * 1024; // 4 MB Vercel serverless body limit
const MAX_TEXT_CHARS = 5_000_000; // ~1,000,000 words
const BATCH_CHAR_LIMIT = 25_000; // ~6,500 tokens / ~13 chunks per batch (1 batchEmbedContents call)
const QUOTA_COOLDOWN_SEC = 62;

function splitTextIntoBatches(fullText: string, maxChars = BATCH_CHAR_LIMIT): string[] {
  const trimmed = fullText.trim();
  if (trimmed.length <= maxChars) return [trimmed];

  const batches: string[] = [];
  let cursor = 0;

  while (cursor < trimmed.length) {
    if (cursor + maxChars >= trimmed.length) {
      batches.push(trimmed.slice(cursor).trim());
      break;
    }

    let splitAt = trimmed.lastIndexOf("\n\n", cursor + maxChars);
    if (splitAt <= cursor + Math.floor(maxChars * 0.5)) {
      splitAt = trimmed.lastIndexOf(". ", cursor + maxChars);
    }
    if (splitAt <= cursor + Math.floor(maxChars * 0.5)) {
      splitAt = cursor + maxChars;
    }

    batches.push(trimmed.slice(cursor, splitAt).trim());
    cursor = splitAt;
  }

  return batches.filter((b) => b.length > 0);
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
}

function getFormatBadge(filename: string): string {
  const ext = getExtension(filename);
  if (IMAGE_EXTENSIONS.has(ext)) return "IMG";
  if (!ext) return "FILE";
  return ext.slice(1).toUpperCase();
}

/**
 * Replaces stray U+FFFD replacement glyphs and broken control characters
 * so PDFs with unmapped en-dashes or bullets render cleanly.
 */
function sanitizeExtractedText(raw: string): string {
  return raw
    .replace(/\uFFFD+/g, " - ")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    .replace(/[^\S\r\n]{2,}/g, " ")
    .trim();
}

/**
 * Extracts text from a PDF directly in the browser using pdfjs-dist so
 * 5-10 MB PDFs never hit Vercel's 4.5 MB serverless body size limit.
 */
async function extractPdfTextInBrowser(
  file: File
): Promise<{ text: string; pageCount: number }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46
  ) {
    throw new Error("Invalid PDF file signature (expected %PDF header).");
  }

  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .filter(Boolean);
    if (strings.length > 0) {
      pageTexts.push(strings.join(" "));
    }
  }

  return {
    text: sanitizeExtractedText(pageTexts.join("\n\n")),
    pageCount: pdf.numPages,
  };
}

/**
 * Extracts raw text from a DOCX file directly in the browser using mammoth
 * so 5-10 MB DOCX files avoid Vercel's 4.5 MB serverless body size limit.
 */
async function extractDocxTextInBrowser(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new Error("Invalid DOCX file signature (expected PK ZIP header).");
  }

  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value.trim();
}

export function KnowledgePanel({
  chunks,
  topChunks,
  highlightedChunkIndex,
  highlightPulseKey,
  sampleLoadRequestKey = 0,
  onIndexed,
}: KnowledgePanelProps) {
  const [title, setTitle] = useState(SAMPLE_DOC_TITLE);
  const [source, setSource] = useState(SAMPLE_DOC_SOURCE);
  const [text, setText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [showComposer, setShowComposer] = useState(true);
  const [ingestStats, setIngestStats] = useState<{
    chunkCount: number;
    latencyMs: number;
  } | null>(null);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [inspectorFilter, setInspectorFilter] = useState<"all" | "cited">("all");
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chunkRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const cancelBatchRef = useRef(false);

  const citationMap = new Map<number, RerankedChunk>();
  for (const tc of topChunks) {
    citationMap.set(tc.metadata.chunkIndex, tc);
  }

  useEffect(() => {
    if (topChunks.length === 0) {
      setInspectorFilter("all");
    }
  }, [topChunks.length]);

  useEffect(() => {
    if (highlightedChunkIndex === null) return;
    const el = chunkRefs.current[highlightedChunkIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedChunkIndex, highlightPulseKey, inspectorFilter]);

  const handleLoadSample = () => {
    setSelectedFile(null);
    setTitle(SAMPLE_DOC_TITLE);
    setSource(SAMPLE_DOC_SOURCE);
    setText(SAMPLE_DOC_TEXT);
    setShowComposer(true);
    setError(null);
  };

  useEffect(() => {
    if (sampleLoadRequestKey > 0) {
      handleLoadSample();
    }
  }, [sampleLoadRequestKey]);

  const handleFile = async (file: File) => {
    const ext = getExtension(file.name);
    if (!ACCEPTED_EXTENSIONS.includes(ext as (typeof ACCEPTED_EXTENSIONS)[number])) {
      setError(
        "Unsupported file type. Upload .pdf, .docx, .csv, .json, .txt, .md, .png, .jpg, .jpeg, or .webp."
      );
      return;
    }

    if (CLIENT_DOC_EXTENSIONS.has(ext) && file.size > MAX_CLIENT_DOC_BYTES) {
      setError(`${ext.toUpperCase()} exceeds the 10 MB client-side parsing limit.`);
      return;
    }

    if (!CLIENT_DOC_EXTENSIONS.has(ext) && file.size > MAX_SERVER_FILE_BYTES) {
      setError("Text, CSV, JSON, and image files must be 4 MB or smaller for serverless upload.");
      return;
    }

    setSelectedFile(file);
    setSource(file.name);
    setTitle(file.name.replace(/\.[^.]+$/, ""));
    setError(null);

    if (TEXT_PREVIEW_EXTENSIONS.has(ext)) {
      const content = await file.text();
      setText(content);
    } else {
      setText("");
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFile(file);
    }
  };

  const clearSelectedFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleIndex = async () => {
    if (!selectedFile && !text.trim()) {
      setError(
        "Please paste text, upload a supported file (.pdf, .docx, .csv, .json, .txt, .md, or image), or load the sample document."
      );
      return;
    }

    setIsIndexing(true);
    setError(null);
    setBatchStatus(null);
    cancelBatchRef.current = false;

    const sleepWithCountdown = async (seconds: number, label: string) => {
      for (let s = seconds; s > 0; s--) {
        if (cancelBatchRef.current) return;
        setBatchStatus(`${label} (${s}s)`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    };

    const postJsonBatch = async (payload: {
      text: string;
      title: string;
      source: string;
      append: boolean;
      chunkOffset: number;
    }) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.status === 429 && data.code === "DAILY_QUOTA_EXCEEDED") {
          throw new Error(data.error || "Gemini daily embedding quota exceeded.");
        }
        if (res.status === 429 && attempt < 2 && !cancelBatchRef.current) {
          await sleepWithCountdown(
            QUOTA_COOLDOWN_SEC,
            `Gemini free-tier quota cooldown before retrying batch (attempt ${attempt + 2}/3)`
          );
          if (cancelBatchRef.current) return null;
          continue;
        }
        if ((res.status === 503 || res.status === 504) && attempt < 2 && !cancelBatchRef.current) {
          await sleepWithCountdown(
            3,
            `Transient upstream timeout — retrying batch (attempt ${attempt + 2}/3)`
          );
          if (cancelBatchRef.current) return null;
          continue;
        }
        if (!res.ok) {
          throw new Error(data.error || "Failed to index document.");
        }
        return data;
      }
      throw new Error("Batch ingestion failed after 3 attempts.");
    };

    try {
      const ext = selectedFile ? getExtension(selectedFile.name) : "";
      const docTitle =
        title.trim() ||
        (selectedFile ? selectedFile.name.replace(/\.[^.]+$/, "") : "Untitled Document");
      const docSource = selectedFile ? selectedFile.name : source.trim() || "pasted-text.txt";

      if (selectedFile && !CLIENT_DOC_EXTENSIONS.has(ext) && !TEXT_PREVIEW_EXTENSIONS.has(ext)) {
        // Binary images (.png/.jpg/.jpeg/.webp) go via FormData to Gemini Vision OCR
        const formData = new FormData();
        formData.append("file", selectedFile);
        formData.append("title", docTitle);
        const res = await fetch("/api/ingest", {
          method: "POST",
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to index image.");
        }
        setIngestStats({ chunkCount: data.chunkCount, latencyMs: data.latencyMs });
        onIndexed({
          namespace: data.namespace,
          chunks: data.chunks,
          latencyMs: data.latencyMs,
          isSampleDoc: false,
        });
        return;
      }

      // Extract full text client-side for PDF/DOCX or use pasted/text-file content
      let fullText = text;
      let pdfPageCount: number | undefined;
      if (selectedFile && CLIENT_DOC_EXTENSIONS.has(ext)) {
        setBatchStatus(`Extracting text from ${selectedFile.name}...`);
        if (ext === ".pdf") {
          const pdfResult = await extractPdfTextInBrowser(selectedFile);
          fullText = pdfResult.text;
          pdfPageCount = pdfResult.pageCount;
        } else {
          fullText = await extractDocxTextInBrowser(selectedFile);
        }

        if (!fullText) {
          throw new Error(
            ext === ".pdf"
              ? "No readable text could be extracted from this PDF. It may be scanned-only or encrypted."
              : "No readable text could be extracted from this DOCX document."
          );
        }
      }

      if (fullText.length > MAX_TEXT_CHARS) {
        throw new Error(
          `Extracted document text (${fullText.length.toLocaleString()} chars) exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit.`
        );
      }

      const batches = splitTextIntoBatches(fullText, BATCH_CHAR_LIMIT);
      const isSample =
        !selectedFile &&
        source === SAMPLE_DOC_SOURCE &&
        fullText.trim() === SAMPLE_DOC_TEXT.trim();

      let totalChunks = 0;
      let totalLatency = 0;

      for (let i = 0; i < batches.length; i++) {
        if (cancelBatchRef.current) {
          setBatchStatus(
            `Stopped after ${totalChunks} chunks (${i}/${batches.length} batches indexed).`
          );
          break;
        }

        if (i > 0) {
          await sleepWithCountdown(
            QUOTA_COOLDOWN_SEC,
            `Batch ${i}/${batches.length} indexed (${totalChunks} chunks) — quota cooldown for Batch ${i + 1}/${batches.length}`
          );
          if (cancelBatchRef.current) {
            setBatchStatus(
              `Stopped after ${totalChunks} chunks (${i}/${batches.length} batches indexed).`
            );
            break;
          }
        }

        if (batches.length > 1) {
          setBatchStatus(`Embedding & indexing Batch ${i + 1}/${batches.length}...`);
        }

        const data = await postJsonBatch({
          text: batches[i],
          title: docTitle,
          source: docSource,
          append: i > 0,
          chunkOffset: totalChunks,
        });

        if (!data) break;

        totalChunks += data.chunkCount;
        totalLatency += data.latencyMs;

        setIngestStats({ chunkCount: totalChunks, latencyMs: totalLatency });
        onIndexed({
          namespace: data.namespace,
          chunks: data.chunks,
          latencyMs: totalLatency,
          isSampleDoc: isSample,
          pageCount: pdfPageCount,
          append: i > 0,
        });
      }

      if (!cancelBatchRef.current && batches.length > 1) {
        setBatchStatus(`Completed all ${batches.length} batches (${totalChunks} chunks).`);
      } else if (batches.length === 1) {
        setBatchStatus(null);
      }
      if (totalChunks > 0) {
        setShowComposer(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Indexing failed.");
    } finally {
      setIsIndexing(false);
    }
  };

  const selectedExt = selectedFile ? getExtension(selectedFile.name) : "";
  const indexingLabel = isIndexing
    ? IMAGE_EXTENSIONS.has(selectedExt)
      ? "Extracting Image Text & Indexing..."
      : selectedExt === ".pdf"
      ? "Parsing PDF & Indexing..."
      : selectedExt === ".docx"
      ? "Extracting DOCX & Indexing..."
      : "Indexing..."
    : "Index Document";

  return (
    <section className="gb-glass-panel flex flex-col overflow-hidden rounded-2xl">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[#FF9B52]" />
          <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#F5F5F5]">
            Knowledge Base
          </h2>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={handleLoadSample}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#191B21]/75 px-2.5 py-1 text-xs font-medium text-[#F5F5F5] transition-colors duration-150 hover:border-[#FF7138]/40 hover:bg-[#191B21]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#FF9B52]" />
          Load Sample Doc
        </motion.button>
      </div>

      {/* Indexed Document Summary Card (Primary Element) */}
      <div className="border-b border-white/[0.08] px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#969BA5]">
            Indexed Documents ({chunks.length > 0 ? 1 : 0})
          </span>
          <button
            type="button"
            onClick={() => setShowComposer((prev) => !prev)}
            className="font-mono text-[10px] font-medium text-[#FF9B52] transition-colors hover:text-[#FF7138]"
          >
            {showComposer
              ? "Hide Upload"
              : chunks.length > 0
              ? "Add / Replace"
              : "Add Document"}
          </button>
        </div>

        {chunks.length > 0 ? (
          <div className="gb-glass-elevated flex items-center justify-between gap-2 rounded-xl px-3 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-[#F5F5F5]">
                {chunks[0]?.title || title}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-[#969BA5]">
                <span className="truncate">{chunks[0]?.source || source}</span>
                <span>·</span>
                <span className="text-[#10B981]">{chunks.length} chunks</span>
                {ingestStats && (
                  <>
                    <span>·</span>
                    <span>{ingestStats.latencyMs}ms</span>
                  </>
                )}
              </div>
            </div>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" />
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/[0.14] bg-white/[0.04] px-3 py-2 text-[11px] text-[#969BA5] backdrop-blur-md">
            0 files indexed. Use <span className="text-[#F5F5F5]">Load Sample Doc</span> or drop a file below.
          </div>
        )}
      </div>

      {/* Input & Upload Area */}
      {showComposer && (
      <div className="space-y-3 border-b border-white/[0.08] p-4">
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
            className="w-full rounded-md border border-white/[0.09] bg-zinc-950/60 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 ring-1 ring-inset ring-white/[0.06] backdrop-blur-xl transition-all focus:border-[#FF7138]/50 focus:shadow-[0_0_24px_-6px_rgba(255,113,56,0.28)] focus-visible:outline-none"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS.join(",")}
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
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.09] bg-zinc-900/55 px-3 py-1.5 text-xs font-medium text-zinc-300 ring-1 ring-inset ring-white/[0.08] transition-colors duration-150 hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-zinc-100"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload File
          </motion.button>
        </div>

        {selectedFile && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.1] bg-zinc-900/55 px-3 py-2 ring-1 ring-inset ring-white/[0.06] backdrop-blur-xl">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#F59E0B]">
                {getFormatBadge(selectedFile.name)}
              </span>
              <span className="truncate font-mono text-xs text-zinc-100">
                {selectedFile.name}
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-400">
                ({Math.max(1, Math.round(selectedFile.size / 1024))} KB)
              </span>
            </div>
            <button
              type="button"
              onClick={clearSelectedFile}
              aria-label="Clear selected file"
              className="rounded p-0.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {!(selectedFile && !TEXT_PREVIEW_EXTENSIONS.has(selectedExt)) && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => void handleDrop(e)}
            className={`relative rounded-md border ring-1 ring-inset transition-all duration-150 ${
              isDragging
                ? "border-[#FF7138] bg-zinc-900/75 ring-[#FF7138]/30"
                : "border-white/[0.09] bg-zinc-950/55 ring-white/[0.06] backdrop-blur-xl focus-within:border-[#FF7138]/50 focus-within:shadow-[0_0_24px_-6px_rgba(255,113,56,0.28)]"
            }`}
          >
            <label htmlFor="doc-text-input" className="sr-only">
              Document Content
            </label>
            <textarea
              id="doc-text-input"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (selectedFile) setSelectedFile(null);
              }}
              rows={6}
              placeholder="Paste text or drag & drop .pdf / .docx (up to 10 MB), .csv, .json, .txt, .md, or images..."
              className="w-full resize-y rounded-md bg-transparent p-3 font-mono text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 focus-visible:outline-none"
            />
            {isDragging && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-zinc-950/85 text-xs font-medium text-[#F59E0B] backdrop-blur-sm">
                Drop document or image (.pdf up to 10 MB, .docx, .csv, .json, .txt, .md, .png, .jpg, .webp)
              </div>
            )}
          </div>
        )}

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
            disabled={isIndexing || (!selectedFile && !text.trim())}
            className="inline-flex items-center gap-2 rounded-md border border-[#F59E0B] bg-[#F59E0B] px-3.5 py-1.5 text-xs font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[#F59E0B]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Database className="h-3.5 w-3.5" />
            {indexingLabel}
          </motion.button>

          {ingestStats && !isIndexing && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-zinc-900/55 px-2.5 py-1 font-mono text-[11px] tabular-nums text-zinc-400 ring-1 ring-inset ring-white/[0.08]">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />
              <span className="text-zinc-100">{ingestStats.chunkCount} chunks</span>
              <span className="text-white/20">·</span>
              <span>{ingestStats.latencyMs}ms</span>
            </div>
          )}
        </div>

        {isIndexing && (
          <div className="space-y-2">
            <PipelineStepper
              steps={INGEST_STEPS}
              statusLabel={batchStatus ?? indexingLabel}
            />
            {batchStatus && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    cancelBatchRef.current = true;
                  }}
                  className="rounded border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] text-zinc-400 transition-colors hover:border-[#EF4444]/40 hover:text-[#EF4444]"
                >
                  Stop Remaining Batches
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Source Inspector List */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.09] bg-zinc-900/35 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Source Inspector ({chunks.length})
          </span>
          <span className="hidden rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-[#969BA5] sm:inline">
            Verbatim Chunks
          </span>
          {topChunks.length > 0 && (
            <div className="inline-flex rounded-md border border-white/[0.09] bg-zinc-950/60 p-0.5 font-mono text-[10px] ring-1 ring-inset ring-white/[0.08]">
              <button
                type="button"
                onClick={() => setInspectorFilter("all")}
                className={`rounded px-2 py-0.5 transition-colors ${
                  inspectorFilter === "all"
                    ? "bg-white/[0.12] text-zinc-100 ring-1 ring-inset ring-white/10"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                All ({chunks.length})
              </button>
              <button
                type="button"
                onClick={() => setInspectorFilter("cited")}
                className={`rounded px-2 py-0.5 transition-colors ${
                  inspectorFilter === "cited"
                    ? "bg-[#F59E0B]/20 text-[#F59E0B] ring-1 ring-inset ring-[#F59E0B]/30"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Cited ({topChunks.length})
              </button>
            </div>
          )}
        </div>
        <span className="font-mono text-[10px] tabular-nums text-zinc-500">
          ~500 tok · 15% overlap
        </span>
      </div>

      <div className="max-h-[420px] flex-1 space-y-2 overflow-y-auto bg-transparent p-3.5">
        {chunks.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-white/[0.09] bg-[#191B21]/25 px-3 py-3 text-left">
            <FileText className="h-4 w-4 shrink-0 text-[#969BA5]/60" />
            <p className="text-[11px] leading-snug text-[#969BA5]">
              No chunks yet. Index a PDF/DOCX (up to 10 MB), CSV, JSON, Markdown, or image to inspect passages.
            </p>
          </div>
        ) : (
          (inspectorFilter === "cited"
            ? chunks
                .filter((c) => citationMap.has(c.chunkIndex))
                .sort(
                  (a, b) =>
                    (citationMap.get(a.chunkIndex)?.citationIndex ?? 99) -
                    (citationMap.get(b.chunkIndex)?.citationIndex ?? 99)
                )
            : chunks
          ).map((chunk) => {
            const isHighlighted = highlightedChunkIndex === chunk.chunkIndex;
            const cited = citationMap.get(chunk.chunkIndex);

            return (
              <div
                key={chunk.id}
                ref={(el) => {
                  chunkRefs.current[chunk.chunkIndex] = el;
                }}
                className={`rounded-lg border p-3 ring-1 ring-inset transition-colors duration-150 ${
                  isHighlighted
                    ? "border-[#FF7138]/55 border-l-2 border-l-[#FF7138] bg-[#15131c]/90 ring-[#FF9B52]/25 shadow-[0_0_24px_-8px_rgba(255,113,56,0.4)]"
                    : cited
                    ? "gb-glass-reading border-white/[0.15] ring-white/[0.08] hover:border-white/[0.22]"
                    : "gb-glass-reading border-white/[0.09] ring-white/[0.06] hover:border-white/[0.16]"
                }`}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded border border-white/[0.09] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-zinc-100">
                      #{chunk.chunkIndex}
                    </span>
                    <span className="rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                      {chunk.section}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cited && (
                      <span className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#F59E0B]">
                        Cited [{cited.citationIndex}] · {cited.relevanceScore.toFixed(2)}
                      </span>
                    )}
                    <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                      {chunk.position} · ~{chunk.approxTokens}t
                    </span>
                  </div>
                </div>

                <p className="line-clamp-4 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-400">
                  {sanitizeExtractedText(chunk.text)}
                </p>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
