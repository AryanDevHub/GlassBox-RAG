"use client";

import { motion } from "framer-motion";
import { AlertCircle, Mic, MicOff, Square } from "lucide-react";

export type OrbState = "idle" | "listening" | "processing" | "speaking" | "error";

interface IntelligenceOrbProps {
  state: OrbState;
  micSupported: boolean;
  disabled?: boolean;
  onClick?: () => void;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-14 w-14",
} as const;

export function IntelligenceOrb({
  state,
  micSupported,
  disabled = false,
  onClick,
  size = "sm",
}: IntelligenceOrbProps) {
  const isInteractive = micSupported && !disabled && Boolean(onClick);

  const label = !micSupported
    ? "Voice input unavailable in this browser"
    : state === "listening"
    ? "Stop listening"
    : state === "speaking"
    ? "Stop speaking or ask by voice"
    : state === "processing"
    ? "Processing query"
    : state === "error"
    ? "Voice error — click to retry"
    : "Ask by voice";

  const sizeClass = SIZE_CLASSES[size];

  return (
    <div className="relative inline-flex items-center justify-center">
      {/* Listening: Expanding concentric audio rings */}
      {state === "listening" && (
        <>
          <span
            aria-hidden="true"
            className={`amber-pulse-ring pointer-events-none absolute ${sizeClass} rounded-full border border-[#FF7138]/75`}
          />
          <span
            aria-hidden="true"
            className={`amber-pulse-ring-delayed pointer-events-none absolute ${sizeClass} rounded-full border border-[#FF9B52]/55`}
          />
        </>
      )}

      {/* Processing: Subtle rotating light ring */}
      {state === "processing" && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-1 rounded-full border border-transparent border-t-[#FF9B52] border-r-[#FF7138]/40 animate-spin`}
        />
      )}

      <motion.button
        type="button"
        whileTap={isInteractive ? { scale: 0.94 } : undefined}
        disabled={!isInteractive}
        onClick={onClick}
        aria-label={label}
        title={label}
        className={`relative z-10 inline-flex ${sizeClass} shrink-0 items-center justify-center rounded-full border transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${
          !micSupported
            ? "border-white/[0.08] bg-[#191B21]/60 text-[#969BA5]"
            : state === "listening"
            ? "border-[#FF9B52] bg-[radial-gradient(circle_at_35%_30%,#FF9B52_0%,#FF7138_70%,#9A3412_100%)] text-[#08090B] shadow-[0_0_24px_rgba(255,113,56,0.5)]"
            : state === "speaking"
            ? "border-[#FF7138]/70 bg-[radial-gradient(circle_at_center,rgba(255,155,82,0.22)_0%,rgba(255,113,56,0.12)_65%,rgba(17,19,24,0.9)_100%)] text-[#FF9B52] shadow-[0_0_20px_-2px_rgba(255,113,56,0.4)]"
            : state === "processing"
            ? "border-[#FF9B52]/50 bg-[#191B21]/90 text-[#FF9B52] shadow-[0_0_18px_-4px_rgba(255,155,82,0.35)]"
            : state === "error"
            ? "border-[#EF4444]/60 bg-[#EF4444]/15 text-[#EF4444] shadow-[0_0_16px_-4px_rgba(239,68,68,0.4)]"
            : "border-[#FF7138]/30 bg-[radial-gradient(circle_at_35%_30%,rgba(255,155,82,0.18)_0%,rgba(25,27,33,0.9)_75%)] text-[#FF9B52] shadow-[0_0_16px_-6px_rgba(255,113,56,0.4)] hover:border-[#FF9B52]/60 hover:shadow-[0_0_22px_-4px_rgba(255,113,56,0.5)]"
        }`}
      >
        {!micSupported ? (
          <MicOff className="h-3.5 w-3.5" />
        ) : state === "listening" ? (
          <Square className="h-3.5 w-3.5 fill-current" />
        ) : state === "speaking" ? (
          <span className="flex h-4 items-end gap-0.5" aria-hidden="true">
            <span className="eq-bar-1 h-3.5 w-0.5 origin-bottom rounded-full bg-[#FF9B52]" />
            <span className="eq-bar-2 h-4 w-0.5 origin-bottom rounded-full bg-[#FF7138]" />
            <span className="eq-bar-3 h-3 w-0.5 origin-bottom rounded-full bg-[#FF9B52]" />
          </span>
        ) : state === "error" ? (
          <AlertCircle className="h-4 w-4" />
        ) : (
          <Mic className="h-4 w-4" />
        )}
      </motion.button>
    </div>
  );
}
