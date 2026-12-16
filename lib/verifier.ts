import type {
  ClaimVerification,
  EvidenceIntegrity,
  RerankedChunk,
  VerifierPassage,
} from "./types";

export type VerifiablePassage = RerankedChunk | VerifierPassage;

function getPassageText(passage: VerifiablePassage): string {
  return "text" in passage ? passage.text : passage.metadata.text;
}

/**
 * Normalizes whitespace, punctuation, and casing for deterministic quote matching.
 */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractContentTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(" ")
    .filter((tok) => tok.length >= 3);
}

function computeTokenOverlapRatio(sourceText: string, targetText: string): number {
  const sourceTokens = Array.from(new Set(extractContentTokens(sourceText)));
  if (sourceTokens.length === 0) return 0;

  const targetSet = new Set(extractContentTokens(targetText));
  let matched = 0;
  for (const tok of sourceTokens) {
    if (targetSet.has(tok)) matched += 1;
  }
  return matched / sourceTokens.length;
}

export interface AuditedClaimResult {
  claim: ClaimVerification;
  citationValid: boolean;
  quoteMatched: boolean;
}

/**
 * Deterministically validates a single claim's citationIndex and evidenceQuote
 * against either expanded VerifierPassage[] windows or legacy RerankedChunk[]
 * passages, downgrading ungrounded claims.
 */
export function verifyClaimIntegrity(
  claim: ClaimVerification,
  passages: VerifiablePassage[]
): AuditedClaimResult {
  const citationValid =
    typeof claim.citationIndex === "number" &&
    Number.isInteger(claim.citationIndex) &&
    claim.citationIndex >= 1 &&
    claim.citationIndex <= passages.length;

  const citedPassage = citationValid
    ? passages.find((p) => p.citationIndex === claim.citationIndex) ??
      passages[claim.citationIndex! - 1]
    : undefined;

  const citedText = citedPassage ? getPassageText(citedPassage) : "";
  const normalizedQuote = normalizeForMatch(claim.evidenceQuote ?? "");
  const normalizedChunk = citedText ? normalizeForMatch(citedText) : "";

  const quoteMatched = Boolean(
    citationValid &&
      normalizedQuote.length >= 4 &&
      normalizedChunk.includes(normalizedQuote)
  );

  let enforcedVerdict: ClaimVerification["verdict"] = claim.verdict;

  if (!citationValid || !quoteMatched) {
    if (citationValid && citedPassage) {
      const overlap = computeTokenOverlapRatio(
        claim.evidenceQuote || claim.statement,
        citedText
      );
      enforcedVerdict = overlap >= 0.6 ? "partial" : "unsupported";
    } else {
      enforcedVerdict = "unsupported";
    }
  }

  return {
    citationValid,
    quoteMatched,
    claim: {
      ...claim,
      originalVerdict: claim.verdict,
      verdict: enforcedVerdict,
      citationValid,
      quoteMatched,
    },
  };
}

/**
 * Audits all claims returned by the LLM and computes an EvidenceIntegrity summary.
 */
export function auditClaims(
  claims: ClaimVerification[],
  passages: VerifiablePassage[]
): {
  verifiedClaims: ClaimVerification[];
  evidenceIntegrity: EvidenceIntegrity;
} {
  let citationsValidCount = 0;
  let quotesMatchedCount = 0;
  let supportedCount = 0;

  const verifiedClaims = claims.map((rawClaim) => {
    const audited = verifyClaimIntegrity(rawClaim, passages);
    if (audited.citationValid) citationsValidCount += 1;
    if (audited.quoteMatched) quotesMatchedCount += 1;
    if (audited.claim.verdict === "supported") supportedCount += 1;
    return audited.claim;
  });

  const totalClaims = verifiedClaims.length;
  const citationCoveragePct =
    totalClaims > 0 ? Math.round((citationsValidCount / totalClaims) * 100) : 0;

  return {
    verifiedClaims,
    evidenceIntegrity: {
      citationsValidCount,
      quotesMatchedCount,
      supportedCount,
      totalClaims,
      citationCoveragePct,
    },
  };
}
