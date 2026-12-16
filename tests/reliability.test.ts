import test from "node:test";
import assert from "node:assert/strict";
import { chunkDocument } from "../lib/chunker";
import {
  buildVersionedNamespace,
  createSignedSessionCookie,
  verifySignedSessionCookie,
} from "../lib/session";
import { auditClaims, verifyClaimIntegrity } from "../lib/verifier";
import { rankBm25, reciprocalRankFusion } from "../lib/hybrid";
import { buildExpandedContext, mergeOverlappingChunks } from "../lib/expander";
import { getGeminiApiKeys, withGeminiKeyRotation } from "../lib/clients";
import {
  clearBm25Cache,
  getOrPopulateBm25Index,
  invalidateBm25Cache,
  scoreBm25Index,
} from "../lib/bm25-cache";
import { shouldRunQueryPlanner } from "../lib/planner-policy";
import type {
  ChunkMetadata,
  ClaimVerification,
  RawRetrievalChunk,
  RerankedChunk,
  VerifierPassage,
} from "../lib/types";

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

test("verifier supports expanded VerifierPassage windows including neighbor chunk quotes", () => {
  const verifierEvidence: VerifierPassage[] = [
    {
      citationIndex: 1,
      text: "Center chunk: P1 incidents receive a 15-minute initial response. Neighbor chunk: Post-Incident Reviews are delivered within 5 business days.",
    },
    {
      citationIndex: 2,
      text: "Encryption at rest uses AES-256-GCM with customer-managed keys.",
    },
  ];

  const neighborClaim: ClaimVerification = {
    statement: "Post-Incident Reviews are delivered within 5 business days.",
    citationIndex: 1,
    verdict: "supported",
    evidenceQuote: "Post-Incident Reviews are delivered within 5 business days",
  };
  const outOfRangeClaim: ClaimVerification = {
    statement: "Unfounded claim.",
    citationIndex: 3,
    verdict: "supported",
    evidenceQuote: "Some fabricated quote",
  };

  const result = auditClaims([neighborClaim, outOfRangeClaim], verifierEvidence);
  assert.equal(result.verifiedClaims[0].verdict, "supported");
  assert.equal(result.verifiedClaims[0].quoteMatched, true);
  assert.equal(result.verifiedClaims[1].verdict, "unsupported");
  assert.equal(result.verifiedClaims[1].citationValid, false);
  assert.equal(result.evidenceIntegrity.citationsValidCount, 1);
  assert.equal(result.evidenceIntegrity.quotesMatchedCount, 1);
  assert.equal(result.evidenceIntegrity.supportedCount, 1);
});

test("BM25 + RRF fusion boosts exact acronym matches and deduplicates by source:chunkIndex", () => {
  const makeChunk = (
    chunkIndex: number,
    section: string,
    text: string,
    cosineScore: number,
    source = "policy.md"
  ): RawRetrievalChunk => ({
    id: `ns-chunk-${chunkIndex}`,
    rawRank: chunkIndex + 1,
    cosineScore,
    metadata: {
      source,
      title: "Security Policy",
      section,
      sections: [section],
      position: "0%–50%",
      chunkIndex,
      text,
    },
  });

  const c0 = makeChunk(
    0,
    "Overview",
    "General cloud security posture and customer workspace isolation.",
    0.81
  );
  const c1 = makeChunk(
    1,
    "Encryption & Key Management",
    "All customer data uses AES-256-GCM encryption and BYOK CMK revocation within 60 seconds.",
    0.68
  );
  const c2 = makeChunk(
    2,
    "Support",
    "Enterprise customers receive 24/7 support coverage.",
    0.75
  );

  // Dense search ranked c0 first, c2 second, c1 third
  const denseRank = [c0, c2, c1];
  // Duplicate of c1 from a second dense query (should deduplicate cleanly)
  const denseRank2 = [{ ...c1, id: "ns-dup-1", cosineScore: 0.72 }, c0];

  const bm25Rank = rankBm25(["BYOK CMK AES-256-GCM revocation"], [c0, c1, c2]);
  assert.equal(bm25Rank[0].metadata.chunkIndex, 1);

  const fused = reciprocalRankFusion([denseRank, denseRank2, bm25Rank], 10);
  assert.equal(fused.length, 3, "Expected duplicate source:chunkIndex entries to deduplicate");
  assert.equal(
    fused[0].metadata.chunkIndex,
    1,
    "Expected exact acronym match (BYOK/AES-256-GCM) to rank #1 after RRF fusion"
  );
  assert.equal(fused[0].cosineScore, 0.72, "Expected highest cosineScore to be preserved");
});

test("expander merges overlapping paragraphs and enforces same-document guard", () => {
  const overlapPara =
    "Shared transition paragraph explaining disaster recovery procedures across regions.";
  const merged = mergeOverlappingChunks([
    {
      chunkIndex: 1,
      text: `First paragraph of chunk 1.\n\n${overlapPara}`,
    },
    {
      chunkIndex: 2,
      text: `${overlapPara}\n\nFinal paragraph of chunk 2 with 4-hour RTO.`,
    },
  ]);

  const occurrences = merged.split(overlapPara).length - 1;
  assert.equal(occurrences, 1, "Expected overlapping paragraph to appear only once");
  assert.ok(merged.includes("First paragraph of chunk 1."));
  assert.ok(merged.includes("Final paragraph of chunk 2 with 4-hour RTO."));

  const centerChunk: RerankedChunk = {
    citationIndex: 1,
    id: "docA-chunk-1",
    rawRank: 1,
    rerankRank: 1,
    rankDelta: 0,
    cosineScore: 0.85,
    relevanceScore: 0.91,
    metadata: {
      source: "docA.pdf",
      title: "Doc A",
      section: "DR",
      sections: ["DR"],
      position: "20%–40%",
      chunkIndex: 1,
      text: `Center chunk text.\n\n${overlapPara}`,
    },
  };

  const neighborLookup = new Map<number, ChunkMetadata>([
    [
      0,
      {
        source: "different-file.pdf",
        title: "Other Doc",
        section: "Intro",
        sections: ["Intro"],
        position: "0%–20%",
        chunkIndex: 0,
        text: "Should NOT be merged because source differs.",
      },
    ],
    [
      2,
      {
        source: "docA.pdf",
        title: "Doc A",
        section: "DR",
        sections: ["DR"],
        position: "40%–60%",
        chunkIndex: 2,
        text: `${overlapPara}\n\nSame-document neighbor text.`,
      },
    ],
  ]);

  const { expandedContext, verifierEvidence } = buildExpandedContext({
    rankedChunks: [centerChunk],
    neighborLookup,
  });

  assert.equal(expandedContext.length, 1);
  assert.deepEqual(expandedContext[0].chunkIndices, [1, 2]);
  assert.ok(!verifierEvidence[0].text.includes("Should NOT be merged"));
  assert.ok(verifierEvidence[0].text.includes("Same-document neighbor text."));
});

test("withGeminiKeyRotation rotates across GEMINI_API_KEYS on 429 and retries", async () => {
  const prevKeys = process.env.GEMINI_API_KEYS;
  process.env.GEMINI_API_KEYS = "test-key-1,test-key-2,test-key-3";

  try {
    const keys = getGeminiApiKeys();
    assert.deepEqual(keys, ["test-key-1", "test-key-2", "test-key-3"]);

    let calls = 0;
    const result = await withGeminiKeyRotation(async (_client, keyIdx) => {
      calls += 1;
      if (calls === 1) {
        const err = new Error("429 Too Many Requests: quota exceeded") as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      }
      return `succeeded-on-key-${keyIdx}`;
    });

    assert.equal(calls, 2);
    assert.match(result, /^succeeded-on-key-\d+$/);
  } finally {
    if (prevKeys === undefined) {
      delete process.env.GEMINI_API_KEYS;
    } else {
      process.env.GEMINI_API_KEYS = prevKeys;
    }
  }
});

test("BM25 cache deduplicates concurrent fetches, serves hits, invalidates, and never caches failures", async () => {
  clearBm25Cache();
  const sampleCorpus: RawRetrievalChunk[] = [
    {
      id: "ns1-chunk-0",
      rawRank: 1,
      cosineScore: 0,
      metadata: {
        source: "sla.md",
        title: "SLA",
        section: "Uptime",
        sections: ["Uptime"],
        position: "0%–50%",
        chunkIndex: 0,
        text: "AetherCloud guarantees 99.99% monthly uptime for Enterprise clusters.",
      },
    },
  ];

  // 1. Failed fetch must not be cached
  const failRes = await getOrPopulateBm25Index("ns-fail", async () => {
    throw new Error("Transient Pinecone failure");
  });
  assert.equal(failRes.index, null);
  assert.equal(failRes.cacheHit, false);

  // 2. Concurrent misses deduplicate into 1 fetch
  let fetchCount = 0;
  const [r1, r2] = await Promise.all([
    getOrPopulateBm25Index("ns-v1", async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return sampleCorpus;
    }),
    getOrPopulateBm25Index("ns-v1", async () => {
      fetchCount += 1;
      return sampleCorpus;
    }),
  ]);
  assert.equal(fetchCount, 1, "Expected concurrent cache misses to share one fetch");
  assert.equal(r1.cacheHit, false);
  assert.ok(r1.index && r2.index);

  // 3. Subsequent call is a cache hit with 0ms fetch and valid BM25 scoring
  const r3 = await getOrPopulateBm25Index("ns-v1", async () => {
    fetchCount += 1;
    return sampleCorpus;
  });
  assert.equal(r3.cacheHit, true);
  assert.equal(r3.corpusFetchMs, 0);
  assert.equal(fetchCount, 1);
  assert.equal(scoreBm25Index(["99.99% uptime"], r3.index!).length, 1);

  // 4. Invalidation forces re-fetch
  invalidateBm25Cache("ns-v1");
  const r4 = await getOrPopulateBm25Index("ns-v1", async () => {
    fetchCount += 1;
    return sampleCorpus;
  });
  assert.equal(r4.cacheHit, false);
  assert.equal(fetchCount, 2);
});

test("shouldRunQueryPlanner skips simple lookups and runs for follow-ups and multi-hop queries", () => {
  const simple = shouldRunQueryPlanner("What is the monthly uptime SLA percentage?", []);
  assert.equal(simple.shouldRun, false);
  assert.equal(simple.reason, "confident_simple_lookup");

  const followUp = shouldRunQueryPlanner("What are the exceptions to that?", [
    { question: "What is the SLA?", answer: "99.99%" },
  ]);
  assert.equal(followUp.shouldRun, true);
  assert.equal(followUp.inferredIntent, "follow_up");

  const comparison = shouldRunQueryPlanner(
    "Compare Enterprise tier and Standard tier response times.",
    []
  );
  assert.equal(comparison.shouldRun, true);
  assert.equal(comparison.reason, "complex_or_multihop");

  const meta = shouldRunQueryPlanner("How many pages are in this PDF?", []);
  assert.equal(meta.shouldRun, false);
  assert.equal(meta.inferredIntent, "metadata");
});
