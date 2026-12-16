"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ShieldCheck,
  Square,
  Volume2,
  XCircle,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ClaimVerification, EvidenceIntegrity } from "@/lib/types";

interface AnswerRendererProps {
  markdown: string;
  claims?: ClaimVerification[];
  evidenceIntegrity?: EvidenceIntegrity;
  onCitationClick: (citationIndex: number) => void;
  availableCitations: number[];
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  autoSpeakRequestKey?: number;
  onSpeakingChange?: (speaking: boolean) => void;
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 34 };

interface SpokenSegmentMap {
  spokenText: string;
  citationOffsets: Array<{ charOffset: number; citationIndex: number }>;
}

/**
 * Strips inline citation markers ([1], [2], [3]) and basic Markdown syntax
 * for natural speech synthesis, while recording the spoken character offset
 * where each citation appears so pills can sync during narration.
 */
function buildSpokenTextWithOffsets(markdown: string): SpokenSegmentMap {
  const citationOffsets: Array<{ charOffset: number; citationIndex: number }> = [];
  let spoken = "";

  const cleanSegment = (seg: string) =>
    seg
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/(\*\*|__|~~|`|\*|_)/g, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/\s{2,}/g, " ")
      .replace(/\n{2,}/g, ". ");

  const parts = markdown.split(/(\[\d+\])/g);
  for (const part of parts) {
    const match = part.match(/^\[(\d+)\]$/);
    if (match) {
      citationOffsets.push({
        charOffset: spoken.length,
        citationIndex: Number(match[1]),
      });
    } else {
      spoken += cleanSegment(part);
    }
  }

  return {
    spokenText: spoken.trim(),
    citationOffsets,
  };
}

function renderTextWithCitations(
  children: React.ReactNode,
  onCitationClick: (citationIndex: number) => void,
  availableCitations: number[],
  isSpeaking: boolean,
  activeSpokenCitation: number | null
): React.ReactNode {
  return React.Children.map(children, (child, idx) => {
    if (typeof child !== "string") {
      return child;
    }

    const parts = child.split(/(\[\d+\])/g);
    return parts.map((part, partIdx) => {
      const match = part.match(/^\[(\d+)\]$/);
      if (match) {
        const citationNum = Number(match[1]);
        const isAvailable = availableCitations.includes(citationNum);
        const isVoiceSynced =
          isSpeaking &&
          (activeSpokenCitation === citationNum ||
            (activeSpokenCitation === null && isAvailable));

        return (
          <motion.button
            key={`${idx}-${partIdx}`}
            type="button"
            whileTap={isAvailable ? { scale: 0.96 } : undefined}
            onClick={() => isAvailable && onCitationClick(citationNum)}
            title={
              isAvailable
                ? `Jump to cited source chunk [${citationNum}]`
                : `Citation [${citationNum}]`
            }
            className={`mx-0.5 inline-flex items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums ring-1 ring-inset transition-colors duration-150 ${
              isVoiceSynced
                ? "cursor-pointer border-[#F59E0B] bg-[#F59E0B] text-zinc-950 ring-white/20"
                : isAvailable
                ? "cursor-pointer border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B] ring-[#F59E0B]/20 backdrop-blur-sm hover:border-[#F59E0B] hover:bg-[#F59E0B]/25"
                : "cursor-default border-white/[0.09] bg-zinc-900/60 text-zinc-400 ring-white/[0.06]"
            }`}
          >
            [{citationNum}]
          </motion.button>
        );
      }
      return <React.Fragment key={`${idx}-${partIdx}`}>{part}</React.Fragment>;
    });
  });
}

export function AnswerRenderer({
  markdown,
  claims = [],
  evidenceIntegrity,
  onCitationClick,
  availableCitations,
  autoSpeak = true,
  onToggleAutoSpeak,
  autoSpeakRequestKey = 0,
  onSpeakingChange,
}: AnswerRendererProps) {
  const [ttsSupported, setTtsSupported] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activeSpokenCitation, setActiveSpokenCitation] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState(false);

  const spokenMap = useMemo(() => buildSpokenTextWithOffsets(markdown), [markdown]);

  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      setTtsSupported(true);
    }
  }, []);

  const startSpeaking = useCallback(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (!spokenMap.spokenText) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spokenMap.spokenText);
    utterance.rate = 1.0;

    if (spokenMap.citationOffsets.length > 0) {
      setActiveSpokenCitation(spokenMap.citationOffsets[0].citationIndex);
    }

    utterance.onboundary = (event: SpeechSynthesisEvent) => {
      const charIdx = event.charIndex ?? 0;
      let current: number | null = spokenMap.citationOffsets[0]?.citationIndex ?? null;
      for (const entry of spokenMap.citationOffsets) {
        if (entry.charOffset <= charIdx + 20) {
          current = entry.citationIndex;
        } else {
          break;
        }
      }
      setActiveSpokenCitation(current);
    };

    utterance.onend = () => {
      setIsSpeaking(false);
      setActiveSpokenCitation(null);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
      setActiveSpokenCitation(null);
    };

    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }, [spokenMap]);

  useEffect(() => {
    onSpeakingChange?.(isSpeaking);
  }, [isSpeaking, onSpeakingChange]);

  useEffect(() => {
    setIsSpeaking(false);
    setActiveSpokenCitation(null);
    setCopied(false);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [markdown]);

  // Auto-speak when a new answer arrives from a voice query and autoSpeak is enabled
  useEffect(() => {
    if (autoSpeakRequestKey > 0 && autoSpeak && ttsSupported && markdown.trim()) {
      startSpeaking();
    }
  }, [autoSpeakRequestKey, autoSpeak, ttsSupported, markdown, startSpeaking]);

  const handleToggleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      setActiveSpokenCitation(null);
      return;
    }

    startSpeaking();
  };

  const handleCopy = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const wrap = (children: React.ReactNode) =>
    renderTextWithCitations(
      children,
      onCitationClick,
      availableCitations,
      isSpeaking,
      activeSpokenCitation
    );

  const supportedCount = claims.filter((c) => c.verdict === "supported").length;

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.09] pb-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Grounded Answer
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden font-mono text-[10px] text-zinc-500 sm:inline">
              Click [1] [2] [3] to inspect source
            </span>

            {ttsSupported && onToggleAutoSpeak && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={onToggleAutoSpeak}
                aria-pressed={autoSpeak}
                title="Automatically read new voice-query answers aloud"
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors duration-150 ${
                  autoSpeak
                    ? "border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981] ring-[#10B981]/20"
                    : "border-white/[0.09] bg-white/[0.04] text-zinc-400 ring-white/[0.06] hover:border-white/[0.16] hover:text-zinc-100"
                }`}
              >
                <Volume2 className="h-3 w-3" />
                <span>Auto-Speak</span>
              </motion.button>
            )}

            {ttsSupported && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={handleToggleSpeech}
                aria-label={isSpeaking ? "Stop reading answer aloud" : "Listen to answer"}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors duration-150 ${
                  isSpeaking
                    ? "border-[#FF7138]/60 bg-[#FF7138]/15 text-[#FF9B52] ring-[#FF7138]/20"
                    : "border-white/[0.09] bg-white/[0.04] text-zinc-300 ring-white/[0.08] hover:border-white/[0.16] hover:bg-white/[0.08] hover:text-zinc-100"
                }`}
              >
                {isSpeaking ? (
                  <>
                    <span className="flex h-3 items-end gap-0.5" aria-hidden="true">
                      <span className="eq-bar-1 h-3 w-0.5 origin-bottom rounded-full bg-[#FF9B52]" />
                      <span className="eq-bar-2 h-3 w-0.5 origin-bottom rounded-full bg-[#FF7138]" />
                      <span className="eq-bar-3 h-3 w-0.5 origin-bottom rounded-full bg-[#FF9B52]" />
                    </span>
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5 text-[#FF9B52]" />
                    <span>Listen</span>
                  </>
                )}
              </motion.button>
            )}

            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              onClick={() => void handleCopy()}
              aria-label="Copy answer"
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-zinc-300 ring-1 ring-inset ring-white/[0.08] transition-colors duration-150 hover:border-white/[0.16] hover:bg-white/[0.08] hover:text-zinc-100"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-[#10B981]" />
                  <span className="text-[#10B981]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </>
              )}
            </motion.button>
          </div>
        </div>

        <div className="max-w-[68ch] text-sm leading-[1.68] text-[#F5F5F5]">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1: ({ children }) => (
                <h1 className="mt-4 mb-2 text-base font-semibold tracking-[-0.02em] text-[#F5F5F5] first:mt-0">
                  {wrap(children)}
                </h1>
              ),
              h2: ({ children }) => (
                <h2 className="mt-4 mb-2 text-sm font-semibold tracking-[-0.02em] text-[#FF9B52] first:mt-0">
                  {wrap(children)}
                </h2>
              ),
              h3: ({ children }) => (
                <h3 className="mt-3.5 mb-1.5 text-[13px] font-semibold tracking-[-0.01em] text-[#FF9B52] first:mt-0">
                  {wrap(children)}
                </h3>
              ),
              p: ({ children }) => (
                <p className="mb-3 text-[13.5px] leading-[1.68] text-[#F5F5F5]/90 last:mb-0">
                  {wrap(children)}
                </p>
              ),
              ul: ({ children }) => (
                <ul className="my-2.5 list-disc space-y-1.5 pl-5 text-[13.5px] text-[#F5F5F5]/90 marker:text-[#FF9B52]">
                  {children}
                </ul>
              ),
              ol: ({ children }) => (
                <ol className="my-2.5 list-decimal space-y-1.5 pl-5 text-[13.5px] text-[#F5F5F5]/90 marker:font-mono marker:text-xs marker:text-[#FF9B52]">
                  {children}
                </ol>
              ),
              li: ({ children }) => (
                <li className="leading-[1.6]">{wrap(children)}</li>
              ),
              strong: ({ children }) => (
                <strong className="font-semibold text-[#F5F5F5]">
                  {wrap(children)}
                </strong>
              ),
              em: ({ children }) => (
                <em className="italic text-[#969BA5]">{wrap(children)}</em>
              ),
              code: ({ children }) => (
                <code className="rounded border border-white/[0.1] bg-[#08090B]/80 px-1.5 py-0.5 font-mono text-[12px] text-[#FF9B52]">
                  {children}
                </code>
              ),
              table: ({ children }) => (
                <div className="my-3 overflow-x-auto rounded-lg border border-white/[0.1]">
                  <table className="w-full border-collapse text-left text-xs">
                    {children}
                  </table>
                </div>
              ),
              th: ({ children }) => (
                <th className="border-b border-white/[0.1] bg-[#08090B]/70 px-3 py-2 font-mono text-[11px] font-semibold text-[#F5F5F5]">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="border-b border-white/[0.06] px-3 py-2 text-xs text-[#F5F5F5]/90">
                  {wrap(children)}
                </td>
              ),
              blockquote: ({ children }) => (
                <blockquote className="my-3 border-l-2 border-[#FF7138] pl-3 text-[13px] text-[#969BA5]">
                  {children}
                </blockquote>
              ),
            }}
          >
            {markdown}
          </ReactMarkdown>
        </div>
      </div>

      {/* Evidence Integrity Report & Collapsible Claim-Level Verification */}
      {claims.length > 0 && (
        <div className="space-y-2">
          {evidenceIntegrity && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-2 font-mono text-[11px] tabular-nums ring-1 ring-inset ring-white/[0.08] backdrop-blur-xl">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Evidence Integrity Report
              </span>
              <div className="flex flex-wrap items-center gap-3 text-zinc-400">
                <span>
                  Citations Valid:{" "}
                  <strong className="text-zinc-100">
                    {evidenceIntegrity.citationsValidCount}/{evidenceIntegrity.totalClaims}
                  </strong>
                </span>
                <span>
                  Quotes Matched:{" "}
                  <strong
                    className={
                      evidenceIntegrity.quotesMatchedCount === evidenceIntegrity.totalClaims
                        ? "text-[#10B981]"
                        : "text-[#F59E0B]"
                    }
                  >
                    {evidenceIntegrity.quotesMatchedCount}/{evidenceIntegrity.totalClaims}
                  </strong>
                </span>
                <span>
                  Claims Supported:{" "}
                  <strong
                    className={
                      evidenceIntegrity.supportedCount === evidenceIntegrity.totalClaims
                        ? "text-[#10B981]"
                        : "text-[#F59E0B]"
                    }
                  >
                    {evidenceIntegrity.supportedCount}/{evidenceIntegrity.totalClaims}
                  </strong>
                </span>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-white/[0.12] bg-white/[0.04] ring-1 ring-inset ring-white/[0.08] backdrop-blur-xl">
            <button
              type="button"
              aria-expanded={claimsOpen}
              onClick={() => setClaimsOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-3 py-2.5 text-left transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F59E0B]"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-100">
                  Claim-Level Verification
                </span>
                <span className="rounded border border-white/[0.09] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
                  {supportedCount}/{claims.length} supported
                </span>
              </div>
              {claimsOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
              )}
            </button>

            <AnimatePresence initial={false}>
              {claimsOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={SPRING}
                  className="overflow-hidden border-t border-white/[0.09]"
                >
                  <div className="divide-y divide-white/[0.08]">
                    {claims.map((claim, idx) => {
                      const isSupported = claim.verdict === "supported";
                      const isPartial = claim.verdict === "partial";
                      const canJump =
                        claim.citationIndex !== null &&
                        availableCitations.includes(claim.citationIndex);

                      return (
                        <div key={idx} className="space-y-1.5 bg-zinc-950/45 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="flex-1 text-xs leading-relaxed text-zinc-100">
                              {claim.statement}
                            </p>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {claim.quoteMatched !== undefined && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                    claim.quoteMatched
                                      ? "border-white/[0.09] bg-white/[0.04] text-[#10B981]"
                                      : "border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]"
                                  }`}
                                >
                                  {claim.quoteMatched ? "Quote Matched" : "Quote Unmatched"}
                                </span>
                              )}
                              {claim.citationIndex !== null && (
                                <button
                                  type="button"
                                  disabled={!canJump}
                                  onClick={() =>
                                    canJump &&
                                    claim.citationIndex !== null &&
                                    onCitationClick(claim.citationIndex)
                                  }
                                  className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#F59E0B] hover:border-[#F59E0B] disabled:opacity-50"
                                >
                                  [{claim.citationIndex}]
                                </button>
                              )}
                              <span
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                  isSupported
                                    ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                    : isPartial
                                    ? "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]"
                                    : "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                                }`}
                              >
                                {isSupported ? (
                                  <CheckCircle2 className="h-3 w-3" />
                                ) : isPartial ? (
                                  <AlertCircle className="h-3 w-3" />
                                ) : (
                                  <XCircle className="h-3 w-3" />
                                )}
                                {claim.verdict}
                              </span>
                            </div>
                          </div>

                          {claim.evidenceQuote && (
                            <blockquote className="border-l-2 border-white/[0.18] pl-2.5 font-mono text-[11px] leading-relaxed text-zinc-400">
                              &ldquo;{claim.evidenceQuote}&rdquo;
                            </blockquote>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  );
}
