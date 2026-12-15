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
  onIndexed: (data: {
    namespace: string;
    chunks: IndexedChunk[];
    latencyMs: number;
    isSampleDoc: boolean;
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
const MAX_TEXT_CHARS = 80_000;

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
async function extractPdfTextInBrowser(file: File): Promise<string> {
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

  return sanitizeExtractedText(pageTexts.join("\n\n"));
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
  onIndexed,
}: KnowledgePanelProps) {
  const [title, setTitle] = useState(SAMPLE_DOC_TITLE);
  const [source, setSource] = useState(SAMPLE_DOC_SOURCE);
  const [text, setText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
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

  const handleLoadSample = () => {
    setSelectedFile(null);
    setTitle(SAMPLE_DOC_TITLE);
    setSource(SAMPLE_DOC_SOURCE);
    setText(SAMPLE_DOC_TEXT);
    setError(null);
  };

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

    try {
      let res: Response;
      const ext = selectedFile ? getExtension(selectedFile.name) : "";

      if (selectedFile && CLIENT_DOC_EXTENSIONS.has(ext)) {
        // Client-side PDF/DOCX extraction so large 5-10 MB files avoid Vercel's 4.5 MB body limit
        const extractedText =
          ext === ".pdf"
            ? await extractPdfTextInBrowser(selectedFile)
            : await extractDocxTextInBrowser(selectedFile);

        if (!extractedText) {
          throw new Error(
            ext === ".pdf"
              ? "No readable text could be extracted from this PDF. It may be scanned-only or encrypted."
              : "No readable text could be extracted from this DOCX document."
          );
        }
        if (extractedText.length > MAX_TEXT_CHARS) {
          throw new Error(
            `Extracted document text (${extractedText.length.toLocaleString()} chars) exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit.`
          );
        }

        res = await fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: extractedText,
            title: title.trim() || selectedFile.name.replace(/\.[^.]+$/, ""),
            source: selectedFile.name,
          }),
        });
      } else if (selectedFile) {
        const formData = new FormData();
        formData.append("file", selectedFile);
        formData.append(
          "title",
          title.trim() || selectedFile.name.replace(/\.[^.]+$/, "")
        );
        res = await fetch("/api/ingest", {
          method: "POST",
          body: formData,
        });
      } else {
        if (text.length > MAX_TEXT_CHARS) {
          throw new Error(
            `Document text (${text.length.toLocaleString()} chars) exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit.`
          );
        }
        res = await fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            title: title.trim() || "Untitled Document",
            source: source.trim() || "pasted-text.txt",
          }),
        });
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to index document.");
      }

      setIngestStats({
        chunkCount: data.chunkCount,
        latencyMs: data.latencyMs,
      });

      const isSample =
        !selectedFile &&
        source === SAMPLE_DOC_SOURCE &&
        text.trim() === SAMPLE_DOC_TEXT.trim();

      onIndexed({
        namespace: data.namespace,
        chunks: data.chunks,
        latencyMs: data.latencyMs,
        isSampleDoc: isSample,
      });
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
    <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0D0F12]/85 backdrop-blur-md">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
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
          className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-[#FAFAFA] transition-colors duration-150 hover:border-[#FF7138]/40 hover:bg-white/[0.08]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#FF9B52]" />
          Load Sample Doc
        </motion.button>
      </div>

      {/* Input & Upload Area */}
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
            className="w-full rounded-md border border-white/[0.08] bg-[#08090B]/90 px-3 py-1.5 text-xs text-[#FAFAFA] placeholder-[#A1A1AA]/60 transition-all focus:border-[#FF7138]/50 focus:shadow-[0_0_24px_-6px_rgba(255,113,56,0.28)] focus-visible:outline-none"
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
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#1F1F23] bg-[#09090B] px-3 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors duration-150 hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload File
          </motion.button>
        </div>

        {selectedFile && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[#2E2E34] bg-[#09090B] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#F59E0B]">
                {getFormatBadge(selectedFile.name)}
              </span>
              <span className="truncate font-mono text-xs text-[#FAFAFA]">
                {selectedFile.name}
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                ({Math.max(1, Math.round(selectedFile.size / 1024))} KB)
              </span>
            </div>
            <button
              type="button"
              onClick={clearSelectedFile}
              aria-label="Clear selected file"
              className="rounded p-0.5 text-[#A1A1AA] transition-colors hover:bg-[#121215] hover:text-[#FAFAFA]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => void handleDrop(e)}
          className={`relative rounded-md border transition-all duration-150 ${
            isDragging
              ? "border-[#FF7138] bg-[#121215]"
              : "border-white/[0.08] bg-[#08090B]/90 focus-within:border-[#FF7138]/50 focus-within:shadow-[0_0_24px_-6px_rgba(255,113,56,0.28)]"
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
            placeholder={
              selectedFile && !TEXT_PREVIEW_EXTENSIONS.has(selectedExt)
                ? `Ready to extract text from ${selectedFile.name} on Index Document...`
                : "Paste text or drag & drop .pdf / .docx (up to 10 MB), .csv, .json, .txt, .md, or images..."
            }
            className="w-full resize-y rounded-md bg-transparent p-3 font-mono text-xs leading-relaxed text-[#FAFAFA] placeholder-[#A1A1AA]/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B]"
          />
          {isDragging && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-[#09090B]/90 text-xs font-medium text-[#F59E0B]">
              Drop document or image (.pdf up to 10 MB, .docx, .csv, .json, .txt, .md, .png, .jpg, .webp)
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
            disabled={isIndexing || (!selectedFile && !text.trim())}
            className="inline-flex items-center gap-2 rounded-md border border-[#F59E0B] bg-[#F59E0B] px-3.5 py-1.5 text-xs font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[#F59E0B]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Database className="h-3.5 w-3.5" />
            {indexingLabel}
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

        {isIndexing && (
          <PipelineStepper steps={INGEST_STEPS} statusLabel={indexingLabel} />
        )}
      </div>

      {/* Source Inspector List */}
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0D0F12] px-4 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
          Source Inspector ({chunks.length})
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[#A1A1AA]/70">
          ~500 tok · 15% overlap
        </span>
      </div>

      <div className="max-h-[460px] flex-1 space-y-2 overflow-y-auto bg-[#0D0F12] p-4">
        {chunks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#1F1F23] py-12 text-center">
            <FileText className="mb-2 h-5 w-5 text-[#A1A1AA]/40" />
            <p className="text-xs font-medium text-[#A1A1AA]">
              No chunks indexed yet
            </p>
            <p className="mt-1 max-w-[260px] text-[11px] text-[#A1A1AA]/60">
              Load the sample document or upload a PDF/DOCX (up to 10 MB), CSV,
              JSON, Markdown, or image file to inspect chunks.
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
                    ? "border-white/[0.14] border-l-2 border-l-[#FF7138] bg-[#14171C]"
                    : cited
                    ? "border-white/[0.12] bg-[#08090B] hover:bg-[#121418]"
                    : "border-white/[0.08] bg-[#08090B] hover:border-white/[0.14] hover:bg-[#121418]"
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
