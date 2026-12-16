"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Clock,
  Coins,
  Cpu,
  PanelLeft,
  RotateCcw,
  Search,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { SUGGESTED_QUESTIONS } from "@/lib/sample-doc";
import type { DocumentMeta, QueryResponse } from "@/lib/types";
import { AnswerRenderer } from "./AnswerRenderer";
import { IntelligenceOrb, type OrbState } from "./IntelligenceOrb";
import { PipelineStepper } from "./PipelineStepper";
import { RerankDrawer } from "./RerankDrawer";

interface QueryPanelProps {
  hasIndexedChunks: boolean;
  isSampleDoc: boolean;
  documentMeta?: DocumentMeta | null;
  queryResult: QueryResponse | null;
  onQueryResult: (result: QueryResponse) => void;
  onCitationClick: (citationIndex: number, turnResponse?: QueryResponse) => void;
  onSelectChunkIndex: (chunkIndex: number) => void;
  onQuickLoadSample?: () => void;
  onOpenKnowledgeBase?: () => void;
}

const GENERIC_SUGGESTED_QUESTIONS = [
  {
    label: "Summarize the key findings",
    question: "Summarize the key findings in this document.",
    isOutOfScope: false,
  },
  {
    label: "List main entities, dates & metrics",
    question:
      "List the main entities, dates, or metrics mentioned in this document.",
    isOutOfScope: false,
  },
  {
    label: "Find key risks or constraints",
    question: "What are the most important risks or constraints mentioned?",
    isOutOfScope: false,
  },
  {
    label: "Compare sections & requirements",
    question: "Compare the key requirements across sections.",
    isOutOfScope: false,
  },
];

interface ConversationTurn {
  id: string;
  question: string;
  response: QueryResponse;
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
  documentMeta = null,
  queryResult,
  onQueryResult,
  onCitationClick,
  onSelectChunkIndex,
  onQuickLoadSample,
  onOpenKnowledgeBase,
}: QueryPanelProps) {
  const [query, setQuery] = useState("");
  const [isQuerying, setIsQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [micSupported, setMicSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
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

  // Reset conversation if indexed document is cleared
  useEffect(() => {
    if (!hasIndexedChunks) {
      setTurns([]);
      setIsSpeaking(false);
    }
  }, [hasIndexedChunks]);

  // Also clear turns if parent resets queryResult to null (new doc indexed)
  useEffect(() => {
    if (queryResult === null) {
      setTurns([]);
      setIsSpeaking(false);
    }
  }, [queryResult]);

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

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setIsSpeaking(false);
      setVoiceError(null);
      setQuery(trimmed);
      setIsQuerying(true);
      setError(null);

      const historyPayload = turns
        .filter((t) => !t.response.abstained)
        .slice(-3)
        .map((t) => ({ question: t.question, answer: t.response.answer }));

      try {
        const res = await fetch("/api/query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            query: trimmed,
            history: historyPayload,
            documentMeta: documentMeta ?? undefined,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Query failed.");
        }

        const typed = data as QueryResponse;
        onQueryResult(typed);
        setTurns((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${prev.length}`,
            question: trimmed,
            response: typed,
          },
        ]);
        setQuery("");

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
    [hasIndexedChunks, turns, documentMeta, onQueryResult]
  );

  const handleToggleMic = () => {
    if (typeof window === "undefined") return;

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    abortControllerRef.current?.abort();
    setIsQuerying(false);
    setError(null);
    setVoiceError(null);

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
      if (!evt.error || evt.error === "aborted" || evt.error === "no-speech") {
        return;
      }
      if (evt.error === "network") {
        setVoiceError(
          "Browser speech service is unreachable. Open http://localhost:3000 in Chrome/Edge or type your question."
        );
      } else if (
        evt.error === "not-allowed" ||
        evt.error === "service-not-allowed"
      ) {
        setVoiceError(
          "Microphone permission was denied. Allow microphone access in your browser settings or type your question."
        );
      } else {
        setVoiceError(`Voice recognition error: ${evt.error}`);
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

  // Independent Orb State: audio & query only (never ingestion)
  const orbState: OrbState = voiceError
    ? "error"
    : isListening
    ? "listening"
    : isQuerying
    ? "processing"
    : isSpeaking
    ? "speaking"
    : "idle";

  const suggestedItems = (isSampleDoc
    ? SUGGESTED_QUESTIONS
    : GENERIC_SUGGESTED_QUESTIONS
  ).slice(0, 3);

  const latestTurn = turns[turns.length - 1] ?? null;

  const composerForm = (
    <form
      onSubmit={handleSubmit}
      className={`gb-glass-elevated flex items-center gap-2 rounded-2xl p-2 transition-all duration-200 ${
        isQuerying
          ? "border-[#FF7138]/65 shadow-[0_0_36px_-6px_rgba(255,113,56,0.42)]"
          : "hover:border-white/[0.26] focus-within:border-[#FF9B52]/75 focus-within:shadow-[0_0_40px_-6px_rgba(255,113,56,0.45)]"
      }`}
    >
      <div className="pl-0.5">
        <IntelligenceOrb
          state={orbState}
          micSupported={micSupported}
          disabled={!hasIndexedChunks}
          onClick={handleToggleMic}
          size="sm"
        />
      </div>

      <div className="relative min-w-0 flex-1">
        <label htmlFor="rag-query-input" className="sr-only">
          Ask a question about the indexed document
        </label>
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#969BA5]" />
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
              ? "Ask anything about your indexed documents..."
              : "Load or upload a document first, then ask a question..."
          }
          className="w-full min-w-0 rounded-xl bg-transparent py-2.5 pl-9 pr-9 text-sm text-[#F5F5F5] placeholder-[#969BA5]/75 focus:outline-none"
        />
        <kbd className="glass-kbd pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] text-[#969BA5] sm:inline-block">
          /
        </kbd>
      </div>

      <motion.button
        type="submit"
        whileTap={{ scale: 0.98 }}
        disabled={isQuerying || !query.trim() || !hasIndexedChunks}
        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#FF7138] px-3.5 text-xs font-semibold text-[#08090B] shadow-[0_4px_18px_-4px_rgba(255,113,56,0.6)] transition-all duration-150 hover:bg-[#FF9B52] disabled:cursor-not-allowed disabled:bg-[#191B21] disabled:text-[#969BA5] disabled:shadow-none disabled:opacity-60 sm:px-4"
      >
        <span className="sm:hidden">{isQuerying ? "..." : "Ask"}</span>
        <span className="hidden sm:inline">
          {isQuerying ? "Inspecting..." : "Ask GlassBox"}
        </span>
        {!isQuerying && <ArrowRight className="h-3.5 w-3.5" />}
      </motion.button>
    </form>
  );

  return (
    <section className="gb-glass-panel flex min-h-[620px] flex-col overflow-hidden rounded-2xl">
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[#FF9B52]" />
          <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#F5F5F5]">
            Intelligence Workspace
          </h2>
        </div>

        <div className="flex items-center gap-2.5">
          {isListening && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF7138]/40 bg-[#FF7138]/15 px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#FF9B52]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF7138]" />
              Listening...
            </span>
          )}
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTurns([]);
                setError(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-[#191B21]/70 px-2.5 py-1 font-mono text-[10px] text-[#969BA5] transition-colors hover:border-white/[0.18] hover:text-[#F5F5F5]"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>Clear Conversation ({turns.length})</span>
            </button>
          )}
          <span className="hidden font-mono text-[11px] text-[#969BA5] sm:inline">
            Evidence Guardrail Active
          </span>
        </div>
      </div>

      {/* Main Content Area: Empty State vs. Conversation View */}
      <div
        className="flex flex-1 flex-col justify-between p-5"
        aria-live="polite"
      >
        {turns.length === 0 && !isQuerying ? (
          /* Centered Breathing Empty State */
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center py-6 text-center sm:py-8">
            {/* Restrained GlassBox Cube Emblem with Amber Aurora Halo */}
            <div className="relative mb-5 flex items-center justify-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute h-24 w-24 rounded-full bg-[radial-gradient(circle,rgba(255,113,56,0.38)_0%,rgba(245,158,11,0.16)_45%,transparent_72%)] blur-xl"
              />
              <div className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-[#FF9B52]/45 bg-[#111318]/80 shadow-[0_0_34px_-4px_rgba(255,113,56,0.55)] ring-1 ring-inset ring-white/25 backdrop-blur-xl">
                <img
                  src="/logo.jpg"
                  alt=""
                  aria-hidden="true"
                  className="h-full w-full scale-125 object-cover"
                />
              </div>
            </div>

            <h3 className="text-2xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-3xl">
              What would you like to understand?
            </h3>
            <p className="mt-2 max-w-lg text-sm text-[#969BA5]">
              Ask questions grounded in your indexed documents. Every answer
              links to verified source passages and rerank scores.
            </p>

            {/* Compact Workflow Indicator */}
            <div
              aria-label="GlassBox pipeline"
              className="mt-4 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/[0.08] bg-[#191B21]/55 px-3 py-1 font-mono text-[10px] text-[#969BA5]"
            >
              <span className="text-[#F5F5F5]">Upload</span>
              <span className="text-[#FF9B52]">→</span>
              <span className="text-[#F5F5F5]">Retrieve</span>
              <span className="text-[#FF9B52]">→</span>
              <span className="text-[#F5F5F5]">Rerank</span>
              <span className="text-[#FF9B52]">→</span>
              <span className="text-[#10B981]">Verify</span>
            </div>

            {/* Primary Composer inside Empty State */}
            <div className="mt-6 w-full text-left">{composerForm}</div>

            {(error || voiceError) && (
              <div
                role="alert"
                className="mt-3 w-full rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-left text-xs text-[#EF4444]"
              >
                {voiceError || error}
              </div>
            )}

            {/* Quick-start actions when no documents are indexed yet */}
            {!hasIndexedChunks ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {onQuickLoadSample && (
                  <button
                    type="button"
                    onClick={onQuickLoadSample}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#FF7138]/35 bg-[#FF7138]/12 px-3.5 py-2 text-xs font-medium text-[#FF9B52] transition-colors hover:border-[#FF7138] hover:bg-[#FF7138]/20"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Load Sample Policy Doc
                  </button>
                )}
                {onOpenKnowledgeBase && (
                  <button
                    type="button"
                    onClick={onOpenKnowledgeBase}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#191B21]/70 px-3.5 py-2 text-xs font-medium text-[#F5F5F5] transition-colors hover:border-white/[0.2]"
                  >
                    <PanelLeft className="h-3.5 w-3.5 text-[#969BA5]" />
                    Open Knowledge Base
                  </button>
                )}
              </div>
            ) : (
              /* Three Suggested Questions */
              <div className="mt-6 w-full">
                <div className="mb-2.5 text-[11px] font-medium uppercase tracking-wider text-[#969BA5]">
                  Example questions
                </div>
                <div className="grid grid-cols-1 gap-2 text-left md:grid-cols-3">
                  {suggestedItems.map((item) => (
                    <motion.button
                      key={item.label}
                      type="button"
                      whileTap={{ scale: 0.99 }}
                      disabled={isQuerying}
                      onClick={() => void runQuery(item.question)}
                      className={`group flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs backdrop-blur-xl ring-1 ring-inset transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                        item.isOutOfScope
                          ? "border-[#F59E0B]/35 bg-[#F59E0B]/12 text-[#FBBF24] ring-[#F59E0B]/20 hover:border-[#F59E0B]/70"
                          : "border-white/[0.13] bg-white/[0.05] text-[#F5F5F5] ring-white/[0.1] hover:border-[#FF9B52]/50 hover:bg-white/[0.09] hover:shadow-[0_10px_28px_-8px_rgba(255,113,56,0.3)]"
                      }`}
                    >
                      <span className="line-clamp-2">{item.question}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#969BA5] transition-transform group-hover:translate-x-0.5 group-hover:text-[#FF9B52]" />
                    </motion.button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Multi-Turn Conversation View */
          <div className="flex flex-1 flex-col justify-between gap-5">
            <div className="space-y-5">
              {turns.map((turn, idx) => {
                const isLatest = idx === turns.length - 1;
                const turnCitations = turn.response.topChunks.map(
                  (c) => c.citationIndex
                );

                return (
                  <motion.div
                    key={turn.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-3"
                  >
                    {/* User Question Bubble */}
                    <div className="flex flex-col items-end gap-1">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-[#FF7138]/25 bg-[#191B21]/85 px-4 py-2.5 text-sm text-[#F5F5F5] shadow-sm">
                        {turn.question}
                      </div>
                      {turn.response.normalizedQuery && (
                        <span className="font-mono text-[10px] text-[#969BA5]">
                          Searched: &ldquo;{turn.response.normalizedQuery}&rdquo;
                        </span>
                      )}
                    </div>

                    {/* Grounded Answer OR Clear Abstention + Separate Document Discovery */}
                    {turn.response.abstained ? (
                      <div className="space-y-3">
                        <div className="gb-glass-reading rounded-2xl border-[#F59E0B]/40 bg-[#F59E0B]/[0.08] p-4 sm:p-5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-[#F59E0B]">
                              <ShieldAlert className="h-4 w-4 shrink-0" />
                              <h3 className="text-sm font-semibold tracking-[-0.02em]">
                                Unable to Answer from Indexed Documents
                              </h3>
                            </div>
                            <span className="rounded-md border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#F59E0B]">
                              Abstained
                            </span>
                          </div>
                          <p className="text-[13.5px] leading-relaxed text-[#F5F5F5]/90">
                            {turn.response.answer}
                          </p>
                          {turn.response.abstentionReason && (
                            <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/30 bg-[#08090B]/80 px-3 py-2 font-mono text-[11px] tabular-nums text-[#F59E0B]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>{turn.response.abstentionReason}</span>
                            </div>
                          )}
                        </div>

                        {turn.response.exploration &&
                          (turn.response.exploration.summary ||
                            turn.response.exploration.suggestedQuestions.length > 0) && (
                            <div className="gb-glass-elevated space-y-3 rounded-2xl p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                                <span className="text-xs font-semibold tracking-[-0.01em] text-[#F5F5F5]">
                                  Explore this document
                                </span>
                                <span className="rounded-md border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-[#969BA5]">
                                  Document Discovery · Not a Verified Answer
                                </span>
                              </div>

                              {turn.response.exploration.summary && (
                                <p className="text-xs leading-relaxed text-[#969BA5]">
                                  {turn.response.exploration.summary}
                                </p>
                              )}

                              {turn.response.exploration.suggestedQuestions.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {turn.response.exploration.suggestedQuestions.map(
                                    (q) => (
                                      <button
                                        key={q}
                                        type="button"
                                        disabled={isQuerying}
                                        onClick={() => void runQuery(q)}
                                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.13] bg-white/[0.05] px-3 py-1.5 text-left text-[11px] text-[#F5F5F5] transition-colors hover:border-[#FF9B52]/50 hover:bg-white/[0.09] disabled:opacity-40"
                                      >
                                        <span>{q}</span>
                                        <ArrowRight className="h-3 w-3 shrink-0 text-[#FF9B52]" />
                                      </button>
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                    ) : (
                      <div className="gb-glass-reading space-y-2.5 rounded-2xl p-4 sm:p-5">
                        {turn.response.confidenceTier === "moderate" && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2 text-[11px] text-[#F59E0B]">
                            <div className="flex items-center gap-1.5 font-medium">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Moderate Retrieval Confidence</span>
                            </div>
                            {turn.response.topChunks[0] && (
                              <span className="font-mono text-[10px] tabular-nums text-[#F59E0B]/85">
                                Top rerank score:{" "}
                                {turn.response.topChunks[0].relevanceScore.toFixed(
                                  3
                                )}
                              </span>
                            )}
                          </div>
                        )}

                        {turn.response.evidenceIntegrity &&
                          turn.response.evidenceIntegrity.totalClaims > 0 &&
                          turn.response.evidenceIntegrity.supportedCount === 0 && (
                            <div className="flex items-center gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-[11px] text-[#EF4444]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                No claims were deterministically matched to verbatim quotes—inspect the Evidence panel before relying on this answer.
                              </span>
                            </div>
                          )}

                        <AnswerRenderer
                          markdown={turn.response.answer}
                          claims={turn.response.claims}
                          evidenceIntegrity={turn.response.evidenceIntegrity}
                          onCitationClick={(idx) =>
                            onCitationClick(idx, turn.response)
                          }
                          availableCitations={turnCitations}
                          autoSpeak={autoSpeak}
                          onToggleAutoSpeak={() =>
                            setAutoSpeak((prev) => !prev)
                          }
                          autoSpeakRequestKey={
                            isLatest ? autoSpeakRequestKey : 0
                          }
                          onSpeakingChange={
                            isLatest ? setIsSpeaking : undefined
                          }
                        />
                      </div>
                    )}
                  </motion.div>
                );
              })}

              {isQuerying && (
                <div className="py-2">
                  <PipelineStepper
                    steps={QUERY_STEPS}
                    statusLabel="Running retrieval, reranking, and grounded synthesis..."
                  />
                </div>
              )}

              {/* Telemetry & Rerank Drawer for the Latest Turn */}
              {latestTurn && !isQuerying && (
                <div className="space-y-3 pt-1">
                  <div className="gb-glass-elevated grid grid-cols-2 gap-2 rounded-xl p-3 sm:grid-cols-4">
                    <div className="flex items-center gap-2">
                      <Clock className="h-3.5 w-3.5 text-[#FF9B52]" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#969BA5]">
                          Total Time
                        </div>
                        <div className="font-mono text-xs font-semibold tabular-nums text-[#F5F5F5]">
                          {latestTurn.response.telemetry.totalMs}ms
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Cpu className="h-3.5 w-3.5 text-[#10B981]" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#969BA5]">
                          Ret / Rrk / LLM
                        </div>
                        <div className="font-mono text-xs tabular-nums text-[#F5F5F5]">
                          {latestTurn.response.telemetry.retrieveMs} /{" "}
                          {latestTurn.response.telemetry.rerankMs} /{" "}
                          {latestTurn.response.telemetry.llmMs}ms
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-[#969BA5]">
                        Tokens (In / Out)
                      </div>
                      <div className="font-mono text-xs tabular-nums text-[#F5F5F5]">
                        {latestTurn.response.telemetry.inputTokens.toLocaleString()}{" "}
                        /{" "}
                        {latestTurn.response.telemetry.outputTokens.toLocaleString()}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Coins className="h-3.5 w-3.5 text-[#FF9B52]" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#969BA5]">
                          Est. Query Cost
                        </div>
                        <div className="font-mono text-xs font-semibold tabular-nums text-[#F5F5F5]">
                          $
                          {latestTurn.response.telemetry.estimatedCostUsd.toFixed(
                            5
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <RerankDrawer
                    rawRetrieval={latestTurn.response.rawRetrieval}
                    topChunks={latestTurn.response.topChunks}
                    abstained={latestTurn.response.abstained}
                    abstentionThreshold={latestTurn.response.thresholds?.abstention}
                    onSelectChunkIndex={onSelectChunkIndex}
                  />
                </div>
              )}
            </div>

            {/* Pinned Follow-Up Composer */}
            <div className="space-y-2 border-t border-white/[0.08] pt-4">
              {(error || voiceError) && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
                >
                  {voiceError || error}
                </div>
              )}
              {composerForm}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
