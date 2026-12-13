"use client";

import { motion } from "framer-motion";
import { Check } from "lucide-react";

interface PipelineStepperProps {
  steps: readonly string[];
  activeStep: number; // 0-indexed
}

const SPRING = { type: "spring" as const, stiffness: 420, damping: 34 };

export function PipelineStepper({ steps, activeStep }: PipelineStepperProps) {
  return (
    <div className="rounded-lg border border-[#1F1F23] bg-[#0C0C0E] p-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map((label, idx) => {
          const isDone = idx < activeStep;
          const isActive = idx === activeStep;

          return (
            <motion.div
              key={label}
              initial={{ opacity: 0.7 }}
              animate={{ opacity: 1 }}
              transition={SPRING}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-2 transition-colors duration-150 ${
                isActive
                  ? "border-[#2E2E34] bg-[#121215] text-[#FAFAFA]"
                  : isDone
                  ? "border-[#1F1F23] bg-[#09090B] text-[#10B981]"
                  : "border-[#1F1F23] bg-[#09090B] text-[#A1A1AA]/50"
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] tabular-nums ${
                  isDone
                    ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                    : isActive
                    ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]"
                    : "border-[#1F1F23] text-[#A1A1AA]/50"
                }`}
              >
                {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
              </span>
              <span className="truncate font-mono text-[11px] font-medium">
                {label}
              </span>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
