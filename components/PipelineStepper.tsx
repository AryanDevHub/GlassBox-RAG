"use client";

import { Loader2 } from "lucide-react";

interface PipelineStepperProps {
  steps: readonly string[];
  statusLabel: string;
}

/**
 * Honest indeterminate pipeline indicator: displays the sequential stages
 * being executed on the server without fabricating fixed-timer progress ticks.
 */
export function PipelineStepper({ steps, statusLabel }: PipelineStepperProps) {
  return (
    <div className="space-y-2.5 rounded-lg border border-white/[0.09] bg-zinc-900/55 p-3 ring-1 ring-inset ring-white/[0.08] backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF9B52]" />
          <span>{statusLabel}</span>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
          Server-Side Pipeline
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map((label, idx) => (
          <div
            key={label}
            className="flex items-center gap-2 rounded-md border border-white/[0.09] bg-zinc-950/55 px-2.5 py-1.5 text-zinc-400 ring-1 ring-inset ring-white/[0.05]"
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-white/[0.14] font-mono text-[10px] tabular-nums text-[#FF9B52]">
              {idx + 1}
            </span>
            <span className="truncate font-mono text-[11px]">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
