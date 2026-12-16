import type { QueryIntent, QueryPlan } from "./types";

export interface PlannerPolicyDecision {
  shouldRun: boolean;
  reason: string;
  inferredIntent: QueryIntent;
}

export function isAdversarialQuery(query: string): boolean {
  return /\b(ignore|reveal|system prompt|api_key|api key|secret|password|bypass)\b/i.test(
    query.toLowerCase()
  );
}

export function isDocumentSummaryIntent(query: string): boolean {
  if (isAdversarialQuery(query)) return false;
  return /\b(summarize|summary|key points|key takeaways|overview|tl;?dr|main entities|what is this document|what does this document)\b/i.test(
    query.toLowerCase()
  );
}

export function isDocumentMetaIntent(query: string): boolean {
  if (isAdversarialQuery(query)) return false;
  return /\b(how many pages|number of pages|page count|pages are there|pages does|what file|file name|filename|which document|what document is this|how many chunks)\b/i.test(
    query.toLowerCase()
  );
}

/**
 * Adaptive query planning policy:
 * - Skips the LLM planner (0ms) for confident single-hop factual/entity/numeric lookups
 *   and direct metadata/summary shortcuts when there is no conversation history.
 * - Runs the LLM planner for conversational follow-ups, comparisons, multi-hop queries,
 *   or ambiguous/noisy inputs.
 */
export function shouldRunQueryPlanner(
  rawQuery: string,
  recentHistory: Array<{ question: string; answer: string }>
): PlannerPolicyDecision {
  const trimmed = rawQuery.trim();

  if (isAdversarialQuery(trimmed) || trimmed.length < 4) {
    return {
      shouldRun: false,
      reason: "adversarial_or_short",
      inferredIntent: "factual",
    };
  }

  if (recentHistory.length > 0) {
    return {
      shouldRun: true,
      reason: "conversational_followup",
      inferredIntent: "follow_up",
    };
  }

  if (isDocumentMetaIntent(trimmed)) {
    return {
      shouldRun: false,
      reason: "metadata_shortcut",
      inferredIntent: "metadata",
    };
  }

  if (isDocumentSummaryIntent(trimmed)) {
    return {
      shouldRun: false,
      reason: "summary_shortcut",
      inferredIntent: "summary",
    };
  }

  const questionMarks = (trimmed.match(/\?/g) ?? []).length;
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;

  const hasMultiHopOrComparisonSignal =
    /\b(compare|comparison|versus|vs\.?|difference|differences|between\s+\w+\s+and|both|step-by-step|steps|and\s+(?:how|what|when|why|which|where))\b/i.test(
      trimmed
    ) ||
    questionMarks > 1 ||
    wordCount > 18;

  if (hasMultiHopOrComparisonSignal) {
    return {
      shouldRun: true,
      reason: "complex_or_multihop",
      inferredIntent: "multi_hop",
    };
  }

  const hasAmbiguousOrNoisySignal =
    wordCount <= 3 ||
    /\b(r|u|ur|wht|wat|pls|plz|lecture review)\b/i.test(trimmed);

  if (hasAmbiguousOrNoisySignal) {
    return {
      shouldRun: true,
      reason: "short_or_ambiguous",
      inferredIntent: "factual",
    };
  }

  return {
    shouldRun: false,
    reason: "confident_simple_lookup",
    inferredIntent: "factual",
  };
}

export function createDirectPlan(
  rawQuery: string,
  intent: QueryIntent = "factual"
): QueryPlan {
  return {
    resolvedQuery: rawQuery,
    intent,
    searchQueries: [rawQuery],
    subQuestions: [],
  };
}
