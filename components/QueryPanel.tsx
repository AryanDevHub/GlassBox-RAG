"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Clock,
  Coins,
  Cpu,
  Mic,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Terminal,
} from "lucide-react";
import { SUGGESTED_QUESTIONS } from "@/lib/sample-doc";
import type { QueryResponse } from "@/lib/types";
import { AnswerRenderer } from "./AnswerRenderer";
import { PipelineStepper } from "./PipelineStepper";
import { RerankDrawer } from "./RerankDrawer";

interface QueryPanelProps {
  hasIndexedChunks: boolean;
  isSampleDoc: boolean;
  queryResult: QueryResponse | null;
  onQueryResult: (result: QueryResponse) => void;
  onCitationClick: (citationIndex: number) => void;
  onSelectChunkIndex: (chunkIndex: number) => void;
}

const GENERIC_SUGGESTED_QUESTIONS = [
  {
    label: "Summarize key points",
    question: "Summarize the key points from this document.",
    isOutOfScope: false,
  },
  {
    label: "List main entities & tech",
    question: "List the main entities, policies, or technologies mentioned in this document.",
    isOutOfScope: false,
  },
];

interface ConversationTurn {
  question: string;
  answer: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

const QUERY_STEPS = [
  "Embed",
  "Retrieve (Top-10)",
  "Rerank (Top-3)",
  "Grounded Synthesis",
] as const;

export function QueryPanel({
  hasIndexedChunks,
  isSampleDoc,
  queryResult,
  onQueryResult,
  onCitationClick,
  onSelectChunkIndex,
}: QueryPanelProps) {
  const [query, setQuery] = useState("");
  const [isQuerying, setIsQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ConversationTurn[]>([]);
  const [micSupported, setMicSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [autoSpeakRequestKey, setAutoSpeakRequestKey] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const latestTranscriptRef = useRef<string>("");
  const submittedFromVoiceRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    if (win.SpeechRecognition || win.webkitSpeechRecognition) {
      setMicSupported(true);
    }

    return () => {
      recognitionRef.current?.abort();
      abortControllerRef.current?.abort();
    };
  }, []);

  // Reset follow-up context if indexed document is cleared/re-indexed
  useEffect(() => {
    if (!hasIndexedChunks) {
      setHistory([]);
    }
  }, [hasIndexedChunks]);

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

  const runQuery = useCallback(
    async (textToRun: string, options?: { fromVoice?: boolean }) => {
      const trimmed = textToRun.trim();
      if (!trimmed || !hasIndexedChunks) return;

      // Abort any in-flight query and cancel active TTS
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      setQuery(trimmed);
      setIsQuerying(true);
      setError(null);

      try {
        const res = await fetch("/api/query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            query: trimmed,
            history: history.slice(-3),
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Query failed.");
        }

        const typed = data as QueryResponse;
        onQueryResult(typed);

        if (!typed.abstained) {
          setHistory((prev) =>
            [...prev, { question: trimmed, answer: typed.answer }].slice(-3)
          );
        }

        if (options?.fromVoice) {
          setAutoSpeakRequestKey((k) => k + 1);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to run query.");
      } finally {
        if (abortControllerRef.current === controller) {
          setIsQuerying(false);
        }
      }
    },
    [hasIndexedChunks, history, onQueryResult]
  );

  const handleToggleMic = () => {
    if (typeof window === "undefined") return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    // Interrupt any active TTS playback and abort any in-flight fetch cleanly
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    abortControllerRef.current?.abort();
    setIsQuerying(false);
    setError(null);

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    latestTranscriptRef.current = "";
    submittedFromVoiceRef.current = false;

    recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
      let combined = "";
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        combined += res[0]?.transcript ?? "";
        if (res.isFinal) hasFinal = true;
      }

      const cleaned = combined.trim();
      latestTranscriptRef.current = cleaned;
      setQuery(cleaned);

      if (hasFinal && cleaned && !submittedFromVoiceRef.current) {
        submittedFromVoiceRef.current = true;
        setIsListening(false);
        recognition.stop();
        void runQuery(cleaned, { fromVoice: true });
      }
    };

    recognition.onerror = (evt) => {
      setIsListening(false);
      if (evt.error && evt.error !== "aborted" && evt.error !== "no-speech") {
        setError(`Voice recognition error: ${evt.error}`);
      }
    };

    recognition.onend = () => {
      setIsListening(false);
      const pending = latestTranscriptRef.current.trim();
      if (pending && !submittedFromVoiceRef.current) {
        submittedFromVoiceRef.current = true;
        void runQuery(pending, { fromVoice: true });
      }
    };

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuery(query);
  };

  const availableCitations = queryResult?.topChunks.map((c) => c.citationIndex) ?? [];

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.09] bg-[#0D0F12]/80 backdrop-blur-md">
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[#A1A1AA]" />
          <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#FAFAFA]">
            Query &amp; Glass-Box Inspector
          </h2>
        </div>
        <div className="flex items-center gap-2.5">
          {isListening && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF7138]/40 bg-[#FF7138]/15 px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#FF9B52]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF7138]" />
              Listening...
            </span>
          )}
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory([])}
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#08090B] px-2 py-0.5 font-mono text-[10px] text-[#A1A1AA] transition-colors hover:border-white/[0.16] hover:text-[#FAFAFA]"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>Clear Context ({history.length})</span>
            </button>
          )}
          <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA]">
            Guardrail: score &lt; 0.35 → Abstain
          </span>
        </div>
      </div>

      {/* Floating Frosted Query Composer + Suggested Questions */}
      <div className="space-y-3 border-b border-white/[0.08] p-4">
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-[#0D0F12]/80 p-1.5 backdrop-blur-md transition-all duration-150 focus-within:border-[#FF7138]/50 focus-within:shadow-[0_0_24px_-6px_rgba(255,113,56,0.28)]"
        >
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
                isListening
                  ? "Listening... speak your question"
                  : hasIndexedChunks
                  ? "Ask a question about the indexed document..."
                  : "Index a document on the left first, then ask a question..."
              }
              className="w-full rounded-lg bg-transparent py-2 pl-9 pr-12 text-sm text-[#FAFAFA] placeholder-[#A1A1AA]/50 focus:outline-none"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-white/[0.09] bg-[#08090B] px-1.5 py-0.5 font-mono text-[10px] text-[#A1A1AA] sm:inline-block">
              /
            </kbd>
          </div>

          {micSupported && (
            <div className="relative flex items-center justify-center">
              {isListening && (
                <>
                  <span
                    aria-hidden="true"
                    className="amber-pulse-ring pointer-events-none absolute h-9 w-9 rounded-full border border-[#FF7138]/70"
                  />
                  <span
                    aria-hidden="true"
                    className="amber-pulse-ring-delayed pointer-events-none absolute h-9 w-9 rounded-full border border-[#FF9B52]/50"
                  />
                </>
              )}
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                disabled={!hasIndexedChunks}
                onClick={handleToggleMic}
                aria-label={isListening ? "Stop listening" : "Ask by voice"}
                title={isListening ? "Stop listening" : "Ask by voice"}
                className={`relative z-10 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                  isListening
                    ? "border-[#FF9B52] bg-[radial-gradient(circle_at_center,#FF9B52_0%,#FF7138_100%)] text-[#08090B] shadow-[0_0_20px_rgba(255,113,56,0.45)]"
                    : "border-white/[0.12] bg-white/[0.05] text-[#FF9B52] hover:border-[#FF9B52]/50 hover:bg-white/[0.1] hover:shadow-[0_0_16px_-4px_rgba(255,155,82,0.35)]"
                }`}
              >
                {isListening ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </motion.button>
            </div>
          )}

          <motion.button
            type="submit"
            whileTap={{ scale: 0.98 }}
            disabled={isQuerying || !query.trim() || !hasIndexedChunks}
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-[#FAFAFA] bg-[#FAFAFA] px-4 text-xs font-semibold text-[#08090B] transition-colors duration-150 hover:bg-[#FAFAFA]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isQuerying ? "Inspecting..." : "Ask"}
          </motion.button>
        </form>

        {/* Context-Aware Suggested Questions */}
        {hasIndexedChunks && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-[#A1A1AA]">Try:</span>
            {(isSampleDoc ? SUGGESTED_QUESTIONS : GENERIC_SUGGESTED_QUESTIONS).map(
              (item) => (
                <motion.button
                  key={item.label}
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  disabled={isQuerying}
                  onClick={() => void runQuery(item.question)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                    item.isOutOfScope
                      ? "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B] hover:border-[#F59E0B] hover:bg-[#F59E0B]/15"
                      : "border-[#1F1F23] bg-[#09090B] text-[#A1A1AA] hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
                  }`}
                >
                  {item.label}
                </motion.button>
              )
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
              Press <span className="font-mono text-[#FAFAFA]">/</span> to type
              or use the microphone to inspect Pinecone Top-10 retrieval, Cohere
              v3.5 Top-3 reranking, and deterministic claim verification.
            </p>
          </div>
        )}

        {isQuerying && (
          <div className="py-6">
            <PipelineStepper
              steps={QUERY_STEPS}
              statusLabel="Running retrieval, reranking, and grounded synthesis..."
            />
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
              <div className="rounded-xl border border-white/[0.08] bg-[#0D0F12] p-4">
                <AnswerRenderer
                  markdown={queryResult.answer}
                  claims={queryResult.claims}
                  evidenceIntegrity={queryResult.evidenceIntegrity}
                  onCitationClick={onCitationClick}
                  availableCitations={availableCitations}
                  autoSpeak={autoSpeak}
                  onToggleAutoSpeak={() => setAutoSpeak((prev) => !prev)}
                  autoSpeakRequestKey={autoSpeakRequestKey}
                />
              </div>
            )}

            {/* Telemetry Strip */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.08] bg-[#0D0F12] p-3 sm:grid-cols-4">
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
                    Est. Query Cost (LLM + Rerank)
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
              abstained={queryResult.abstained}
              onSelectChunkIndex={onSelectChunkIndex}
            />
          </motion.div>
        )}
      </div>
    </section>
  );
}
