import test from "node:test";
import assert from "node:assert/strict";
import { chunkDocument } from "../lib/chunker";
import {
  buildVersionedNamespace,
  createSignedSessionCookie,
  verifySignedSessionCookie,
} from "../lib/session";
import { auditClaims, verifyClaimIntegrity } from "../lib/verifier";
import type { ClaimVerification, RerankedChunk } from "../lib/types";

test("chunkDocument preserves chunk boundaries, overlap, and section headings", () => {
  const doc = [
    "# Policy Header",
    "",
    "## 1. Availability SLA",
    "AetherCloud guarantees 99.99% uptime across all production clusters. ".repeat(35),
    "",
    "## 2. Encryption Controls",
    "All data at rest uses AES-256-GCM and all traffic uses TLS 1.3. ".repeat(35),
  ].join("\n");

  const chunks = chunkDocument({
    text: doc,
    source: "policy.md",
    title: "Policy",
    targetChars: 2000,
    overlapChars: 300,
  });

  assert.ok(chunks.length >= 2, `Expected >=2 chunks, got ${chunks.length}`);
  assert.equal(chunks[0].chunkIndex, 0);
  assert.ok(chunks[0].sections.includes("1. Availability SLA"));
  assert.ok(
    chunks.some((c) => c.sections.includes("2. Encryption Controls")),
    "Expected section 2 heading to be tracked in chunk metadata"
  );
  for (const c of chunks) {
    assert.ok(c.charCount > 0 && c.charCount <= 2600);
    assert.match(c.position, /^\d+%–\d+%$/);
  }
});

test("session HMAC signing verifies valid tokens and rejects tampered or expired tokens", () => {
  const now = 1_700_000_000;
  const token = createSignedSessionCookie("user-123", "v100", 3600, now);

  const valid = verifySignedSessionCookie(token, now + 100);
  assert.ok(valid, "Expected valid token to verify");
  assert.equal(valid.sessionId, "user-123");
  assert.equal(valid.version, "v100");
  assert.equal(buildVersionedNamespace(valid.sessionId, valid.version), "ns_user-123_v100");

  // Expired token
  const expired = verifySignedSessionCookie(token, now + 3601);
  assert.equal(expired, null, "Expected expired token to be rejected");

  // Tampered payload
  const parts = token.split(".");
  parts[1] = "v999";
  const tampered = verifySignedSessionCookie(parts.join("."), now + 10);
  assert.equal(tampered, null, "Expected tampered token to be rejected");

  // Malformed token
  assert.equal(verifySignedSessionCookie("bad-token", now), null);
});

test("verifier enforces citation range and deterministic quote matching", () => {
  const topChunks: RerankedChunk[] = [
    {
      citationIndex: 1,
      id: "c1",
      rawRank: 2,
      rerankRank: 1,
      rankDelta: 1,
      cosineScore: 0.72,
      relevanceScore: 0.89,
      metadata: {
        source: "sla.md",
        title: "SLA",
        section: "1. Availability",
        sections: ["1. Availability"],
        position: "0%–20%",
        chunkIndex: 0,
        text: "AetherCloud guarantees 99.99% Monthly Uptime Percentage for Production Enterprise workspaces.",
      },
    },
  ];

  // 1. Valid citation + exact quote -> stays supported
  const validClaim: ClaimVerification = {
    statement: "Uptime is 99.99%.",
    citationIndex: 1,
    verdict: "supported",
    evidenceQuote: "guarantees 99.99% Monthly Uptime Percentage",
  };
  const r1 = verifyClaimIntegrity(validClaim, topChunks);
  assert.equal(r1.citationValid, true);
  assert.equal(r1.quoteMatched, true);
  assert.equal(r1.claim.verdict, "supported");

  // 2. Out-of-range citation -> downgraded to unsupported
  const badCitationClaim: ClaimVerification = {
    statement: "Uptime is 100%.",
    citationIndex: 3,
    verdict: "supported",
    evidenceQuote: "guarantees 100% uptime",
  };
  const r2 = verifyClaimIntegrity(badCitationClaim, topChunks);
  assert.equal(r2.citationValid, false);
  assert.equal(r2.claim.verdict, "unsupported");

  // 3. Valid citation but fabricated quote -> downgraded from supported
  const fabricatedQuoteClaim: ClaimVerification = {
    statement: "Free hardware tokens are shipped.",
    citationIndex: 1,
    verdict: "supported",
    evidenceQuote: "AetherCloud ships free YubiKeys to every employee",
  };
  const r3 = verifyClaimIntegrity(fabricatedQuoteClaim, topChunks);
  assert.equal(r3.citationValid, true);
  assert.equal(r3.quoteMatched, false);
  assert.equal(r3.claim.verdict, "unsupported");

  const summary = auditClaims([validClaim, badCitationClaim, fabricatedQuoteClaim], topChunks);
  assert.equal(summary.evidenceIntegrity.totalClaims, 3);
  assert.equal(summary.evidenceIntegrity.citationsValidCount, 2);
  assert.equal(summary.evidenceIntegrity.quotesMatchedCount, 1);
  assert.equal(summary.evidenceIntegrity.supportedCount, 1);
});
