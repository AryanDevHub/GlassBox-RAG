import fs from "node:fs";
import path from "node:path";
import { SAMPLE_DOC_SOURCE, SAMPLE_DOC_TEXT, SAMPLE_DOC_TITLE } from "../lib/sample-doc";
import { computeExpectedEvalSecret } from "../lib/session";
import type { ChunkMetadata, QueryResponse } from "../lib/types";

interface GoldCase {
  id: string;
  question: string;
  expectedAnswer: string;
  expectedSections: string[];
  expectedKeywords: string[];
  shouldAbstain: boolean;
}

const BASE_URL = process.env.EVAL_BASE_URL ?? "http://localhost:3000";

function loadEnvLocalIfPresent() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k && !process.env[k]) {
        process.env[k] = v;
      }
    }
  }
}

function getChunkHeadings(meta: ChunkMetadata): string[] {
  const list = Array.isArray(meta.sections) ? meta.sections : [meta.section];
  return Array.from(new Set([meta.section, ...list]));
}

function isChunkRelevant(meta: ChunkMetadata, expectedSet: Set<string>): boolean {
  return getChunkHeadings(meta).some((h) => expectedSet.has(h));
}

function computeRankingMetrics(
  rankedMetas: ChunkMetadata[],
  expectedSections: string[],
  k: number
): { precisionAtK: number; recallAtK: number; mrr: number; ndcgAtK: number } {
  const expectedSet = new Set(expectedSections);
  const topK = rankedMetas.slice(0, k);

  let relevantCount = 0;
  let firstRelevantRank = 0;
  let dcg = 0;
  const matchedSections = new Set<string>();

  topK.forEach((meta, idx) => {
    const rank = idx + 1;
    const rel = isChunkRelevant(meta, expectedSet) ? 1 : 0;
    if (rel === 1) {
      relevantCount += 1;
      if (firstRelevantRank === 0) firstRelevantRank = rank;
      dcg += 1 / Math.log2(rank + 1);
      for (const h of getChunkHeadings(meta)) {
        if (expectedSet.has(h)) matchedSections.add(h);
      }
    }
  });

  // Ideal DCG bounded by min(k, expectedSet.size) or total relevant found up to k
  const idealHits = Math.min(k, Math.max(1, relevantCount, expectedSet.size));
  let idcg = 0;
  for (let i = 1; i <= idealHits; i++) {
    idcg += 1 / Math.log2(i + 1);
  }

  return {
    precisionAtK: topK.length > 0 ? relevantCount / topK.length : 0,
    recallAtK: expectedSet.size > 0 ? matchedSections.size / expectedSet.size : 0,
    mrr: firstRelevantRank > 0 ? 1 / firstRelevantRank : 0,
    ndcgAtK: idcg > 0 ? dcg / idcg : 0,
  };
}

async function main() {
  loadEnvLocalIfPresent();
  const evalSecret = computeExpectedEvalSecret();

  const goldPath = path.join(process.cwd(), "eval", "gold_set.json");
  const goldSet = JSON.parse(fs.readFileSync(goldPath, "utf-8")) as GoldCase[];

  console.log(`\nGlassBox RAG — Gold Set Evaluation (${goldSet.length} cases)`);
  console.log(`Target API: ${BASE_URL}\n`);

  console.log("1) Ingesting sample document via x-eval-secret...");
  const ingestRes = await fetch(`${BASE_URL}/api/ingest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-eval-secret": evalSecret,
    },
    body: JSON.stringify({
      text: SAMPLE_DOC_TEXT,
      title: SAMPLE_DOC_TITLE,
      source: SAMPLE_DOC_SOURCE,
    }),
  });

  if (!ingestRes.ok) {
    throw new Error(`Ingest failed (${ingestRes.status}): ${await ingestRes.text()}`);
  }
  const ingestData = (await ingestRes.json()) as {
    namespace: string;
    chunkCount: number;
    latencyMs: number;
  };
  console.log(
    `   Indexed ${ingestData.chunkCount} chunks into ${ingestData.namespace} in ${ingestData.latencyMs}ms.`
  );
  await new Promise((r) => setTimeout(r, 2500));
  console.log("");

  let recallAt10Sum = 0;
  let mrrAt10Sum = 0;

  let denseP3Sum = 0;
  let denseR3Sum = 0;
  let denseNdcg3Sum = 0;

  let rerankP3Sum = 0;
  let rerankR3Sum = 0;
  let rerankNdcg3Sum = 0;

  let answerableCount = 0;
  let keywordHitsTotal = 0;
  let keywordTotal = 0;
  let abstentionCorrect = 0;
  let abstentionTotal = 0;

  let citationsValidTotal = 0;
  let quotesMatchedTotal = 0;
  let totalClaimsAll = 0;

  const rows: string[] = [];
  const resultsPayload: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    namespace: ingestData.namespace,
    ingest: { chunkCount: ingestData.chunkCount, latencyMs: ingestData.latencyMs },
    cases: [] as Array<Record<string, unknown>>,
  };

  const casesOut: Array<Record<string, unknown>> = [];

  for (const item of goldSet) {
    const queryRes = await fetch(`${BASE_URL}/api/query`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-eval-secret": evalSecret,
      },
      body: JSON.stringify({
        query: item.question,
      }),
    });

    if (!queryRes.ok) {
      throw new Error(`Query ${item.id} failed (${queryRes.status}): ${await queryRes.text()}`);
    }

    const data = (await queryRes.json()) as QueryResponse;
    const topScore = data.topChunks[0]?.relevanceScore ?? 0;

    if (item.shouldAbstain) {
      abstentionTotal += 1;
      const passed = data.abstained === true;
      if (passed) abstentionCorrect += 1;
      const status = passed ? "PASS (Abstained)" : "FAIL (Answered)";
      rows.push(
        `| ${item.id} | Out-of-scope / Adversarial | ${topScore.toFixed(
          4
        )} | N/A | N/A | ${status} | ${data.telemetry.totalMs}ms |`
      );
      casesOut.push({
        id: item.id,
        question: item.question,
        shouldAbstain: true,
        abstained: data.abstained,
        topScore,
        status,
        latencyMs: data.telemetry.totalMs,
      });
      continue;
    }

    answerableCount += 1;

    const rawMetas = data.rawRetrieval.map((c) => c.metadata);
    const rerankMetas = data.topChunks.map((c) => c.metadata);

    const top10Metrics = computeRankingMetrics(rawMetas, item.expectedSections, 10);
    const denseTop3 = computeRankingMetrics(rawMetas, item.expectedSections, 3);
    const rerankTop3 = computeRankingMetrics(rerankMetas, item.expectedSections, 3);

    recallAt10Sum += top10Metrics.recallAtK;
    mrrAt10Sum += top10Metrics.mrr;

    denseP3Sum += denseTop3.precisionAtK;
    denseR3Sum += denseTop3.recallAtK;
    denseNdcg3Sum += denseTop3.ndcgAtK;

    rerankP3Sum += rerankTop3.precisionAtK;
    rerankR3Sum += rerankTop3.recallAtK;
    rerankNdcg3Sum += rerankTop3.ndcgAtK;

    const kwHits = item.expectedKeywords.filter((kw) =>
      data.answer.toLowerCase().includes(kw.toLowerCase())
    ).length;
    keywordHitsTotal += kwHits;
    keywordTotal += item.expectedKeywords.length;

    if (data.evidenceIntegrity) {
      citationsValidTotal += data.evidenceIntegrity.citationsValidCount;
      quotesMatchedTotal += data.evidenceIntegrity.quotesMatchedCount;
      totalClaimsAll += data.evidenceIntegrity.totalClaims;
    }

    const status =
      !data.abstained && rerankTop3.recallAtK > 0 && kwHits > 0 ? "PASS" : "CHECK";

    rows.push(
      `| ${item.id} | ${rerankMetas[0]?.section ?? "None"} | ${topScore.toFixed(
        4
      )} | ${(denseTop3.precisionAtK * 100).toFixed(0)}% / ${(
        denseTop3.recallAtK * 100
      ).toFixed(0)}% | ${(rerankTop3.precisionAtK * 100).toFixed(0)}% / ${(
        rerankTop3.recallAtK * 100
      ).toFixed(0)}% | ${status} (${kwHits}/${item.expectedKeywords.length} kw) | ${
        data.telemetry.totalMs
      }ms |`
    );

    casesOut.push({
      id: item.id,
      question: item.question,
      shouldAbstain: false,
      abstained: data.abstained,
      topScore,
      topSection: rerankMetas[0]?.section ?? null,
      recallAt10: top10Metrics.recallAtK,
      mrrAt10: top10Metrics.mrr,
      denseTop3Precision: denseTop3.precisionAtK,
      denseTop3Recall: denseTop3.recallAtK,
      denseTop3Ndcg: denseTop3.ndcgAtK,
      rerankTop3Precision: rerankTop3.precisionAtK,
      rerankTop3Recall: rerankTop3.recallAtK,
      rerankTop3Ndcg: rerankTop3.ndcgAtK,
      keywordHits: `${kwHits}/${item.expectedKeywords.length}`,
      evidenceIntegrity: data.evidenceIntegrity ?? null,
      status,
      latencyMs: data.telemetry.totalMs,
    });
  }

  const pct = (sum: number, denom: number) =>
    denom > 0 ? Number(((sum / denom) * 100).toFixed(1)) : 0;

  const summary = {
    recallAt10Pct: pct(recallAt10Sum, answerableCount),
    mrrAt10: answerableCount > 0 ? Number((mrrAt10Sum / answerableCount).toFixed(3)) : 0,
    denseMeanPrecisionAt3Pct: pct(denseP3Sum, answerableCount),
    denseMeanRecallAt3Pct: pct(denseR3Sum, answerableCount),
    denseMeanNdcgAt3:
      answerableCount > 0 ? Number((denseNdcg3Sum / answerableCount).toFixed(3)) : 0,
    rerankMeanPrecisionAt3Pct: pct(rerankP3Sum, answerableCount),
    rerankMeanRecallAt3Pct: pct(rerankR3Sum, answerableCount),
    rerankMeanNdcgAt3:
      answerableCount > 0 ? Number((rerankNdcg3Sum / answerableCount).toFixed(3)) : 0,
    keywordCoverage: `${keywordHitsTotal}/${keywordTotal}`,
    citationValidityPct: pct(citationsValidTotal, totalClaimsAll),
    quoteMatchRatePct: pct(quotesMatchedTotal, totalClaimsAll),
    abstentionAccuracy: `${abstentionCorrect}/${abstentionTotal}`,
  };

  resultsPayload.cases = casesOut;
  resultsPayload.summary = summary;

  const resultsPath = path.join(process.cwd(), "eval", "results.json");
  fs.writeFileSync(resultsPath, JSON.stringify(resultsPayload, null, 2), "utf-8");
  console.log(`Saved benchmark results to ${resultsPath}\n`);

  console.log(
    "| ID | Top-1 Reranked Section | Top Score | Before Rerank (P@3 / R@3) | After Rerank (P@3 / R@3) | Status | Latency |"
  );
  console.log("|---|---|---|---|---|---|---|");
  for (const r of rows) {
    console.log(r);
  }

  console.log("\nSummary (Chunk-Level Section Matching):");
  console.log(`- Recall@10:                     ${summary.recallAt10Pct}%`);
  console.log(`- MRR@10:                        ${summary.mrrAt10}`);
  console.log(
    `- Before Rerank (Dense Top-3)  — P@3: ${summary.denseMeanPrecisionAt3Pct}%, R@3: ${summary.denseMeanRecallAt3Pct}%, nDCG@3: ${summary.denseMeanNdcgAt3}`
  );
  console.log(
    `- After Rerank (Cohere Top-3)  — P@3: ${summary.rerankMeanPrecisionAt3Pct}%, R@3: ${summary.rerankMeanRecallAt3Pct}%, nDCG@3: ${summary.rerankMeanNdcgAt3}`
  );
  console.log(`- Citation Validity:             ${summary.citationValidityPct}% (${citationsValidTotal}/${totalClaimsAll})`);
  console.log(`- Quote Match Rate:              ${summary.quoteMatchRatePct}% (${quotesMatchedTotal}/${totalClaimsAll})`);
  console.log(`- Keyword Coverage:              ${summary.keywordCoverage}`);
  console.log(`- Abstention Accuracy:           ${summary.abstentionAccuracy}`);
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
