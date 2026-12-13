"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Copy, Square, Volume2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface AnswerRendererProps {
  markdown: string;
  onCitationClick: (citationIndex: number) => void;
  availableCitations: number[];
}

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
  onCitationClick,
  availableCitations,
}: AnswerRendererProps) {
  const [ttsSupported, setTtsSupported] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);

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

  return (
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
  );
}
