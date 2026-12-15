"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  AlertCircle,
  ShieldCheck,
  Square,
  Volume2,
  XCircle,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ClaimVerification } from "@/lib/types";

interface AnswerRendererProps {
  markdown: string;
  claims?: ClaimVerification[];
  onCitationClick: (citationIndex: number) => void;
  availableCitations: number[];
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 34 };

/**
 * Strips inline citation markers ([1], [2], [3]) and basic Markdown syntax
 * so browser-native speech synthesis sounds natural.
 */
function toSpokenText(markdown: string): string {
  return markdown
    .replace(/\[\d+\]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|~~|`|\*|_)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\n{2,}/g, ". ")
    .trim();
}

function renderTextWithCitations(
  children: React.ReactNode,
  onCitationClick: (citationIndex: number) => void,
  availableCitations: number[]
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
            className={`mx-0.5 inline-flex items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums transition-colors duration-150 ${
              isAvailable
                ? "cursor-pointer border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B] hover:border-[#F59E0B] hover:bg-[#F59E0B]/20"
                : "cursor-default border-[#1F1F23] bg-[#0C0C0E] text-[#A1A1AA]"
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
  onCitationClick,
  availableCitations,
}: AnswerRendererProps) {
  const [ttsSupported, setTtsSupported] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      setTtsSupported(true);
    }
  }, []);

  useEffect(() => {
    setIsSpeaking(false);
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

  const handleToggleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    const spoken = toSpokenText(markdown);
    if (!spoken) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.rate = 1.0;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleCopy = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const wrap = (children: React.ReactNode) =>
    renderTextWithCitations(children, onCitationClick, availableCitations);

  const supportedCount = claims.filter((c) => c.verdict === "supported").length;

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#1F1F23] pb-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
            Grounded Answer
          </span>

          <div className="flex items-center gap-2">
            <span className="hidden font-mono text-[10px] text-[#A1A1AA]/70 sm:inline">
              Click [1] [2] [3] to inspect source
            </span>

            {ttsSupported && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={handleToggleSpeech}
                aria-label={isSpeaking ? "Stop reading answer aloud" : "Listen to answer"}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors duration-150 ${
                  isSpeaking
                    ? "border-[#F59E0B] bg-[#F59E0B]/10 text-[#F59E0B]"
                    : "border-[#1F1F23] bg-[#0C0C0E] text-[#A1A1AA] hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
                }`}
              >
                {isSpeaking ? (
                  <>
                    <Square className="h-3 w-3 fill-current" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5 text-[#F59E0B]" />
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
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F23] bg-[#0C0C0E] px-2 py-1 text-[11px] font-medium text-[#A1A1AA] transition-colors duration-150 hover:border-[#2E2E34] hover:bg-[#121215] hover:text-[#FAFAFA]"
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

        <div className="prose prose-invert prose-sm max-w-[65ch] leading-[1.65] text-[#FAFAFA] prose-headings:tracking-[-0.02em] prose-headings:text-[#FAFAFA] prose-p:leading-[1.65] prose-p:text-[#FAFAFA]/90 prose-strong:text-[#FAFAFA] prose-code:rounded prose-code:border prose-code:border-[#1F1F23] prose-code:bg-[#0C0C0E] prose-code:px-1 prose-code:py-0.5 prose-code:text-[#F59E0B] prose-li:my-1 prose-li:text-[#FAFAFA]/90">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              p: ({ children }) => <p className="mb-3 last:mb-0">{wrap(children)}</p>,
              li: ({ children }) => <li className="leading-relaxed">{wrap(children)}</li>,
              strong: ({ children }) => (
                <strong className="font-semibold text-[#FAFAFA]">{wrap(children)}</strong>
              ),
              em: ({ children }) => <em className="italic text-[#A1A1AA]">{wrap(children)}</em>,
              td: ({ children }) => (
                <td className="border border-[#1F1F23] px-3 py-1.5 text-xs">{wrap(children)}</td>
              ),
              blockquote: ({ children }) => (
                <blockquote className="border-l-2 border-[#F59E0B] pl-3 text-[#A1A1AA]">
                  {children}
                </blockquote>
              ),
            }}
          >
            {markdown}
          </ReactMarkdown>
        </div>
      </div>

      {/* Collapsible Claim-Level Verification */}
      {claims.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[#1F1F23] bg-[#0C0C0E]">
          <button
            type="button"
            aria-expanded={claimsOpen}
            onClick={() => setClaimsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[#121215] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F59E0B]"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FAFAFA]">
                Claim-Level Verification
              </span>
              <span className="rounded border border-[#1F1F23] bg-[#09090B] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                {supportedCount}/{claims.length} supported
              </span>
            </div>
            {claimsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#A1A1AA]" />
            )}
          </button>

          <AnimatePresence initial={false}>
            {claimsOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={SPRING}
                className="overflow-hidden border-t border-[#1F1F23]"
              >
                <div className="divide-y divide-[#1F1F23]">
                  {claims.map((claim, idx) => {
                    const isSupported = claim.verdict === "supported";
                    const isPartial = claim.verdict === "partial";
                    const canJump =
                      claim.citationIndex !== null &&
                      availableCitations.includes(claim.citationIndex);

                    return (
                      <div key={idx} className="space-y-1.5 bg-[#09090B] p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="flex-1 text-xs leading-relaxed text-[#FAFAFA]">
                            {claim.statement}
                          </p>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {claim.citationIndex !== null && (
                              <button
                                type="button"
                                disabled={!canJump}
                                onClick={() =>
                                  canJump &&
                                  claim.citationIndex !== null &&
                                  onCitationClick(claim.citationIndex)
                                }
                                className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[#F59E0B] hover:border-[#F59E0B] disabled:opacity-50"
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
                          <blockquote className="border-l-2 border-[#2E2E34] pl-2.5 font-mono text-[11px] leading-relaxed text-[#A1A1AA]">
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
      )}
    </div>
  );
}
