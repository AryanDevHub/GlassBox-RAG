import fs from "node:fs";
import path from "node:path";
import { SAMPLE_DOC_SOURCE, SAMPLE_DOC_TEXT, SAMPLE_DOC_TITLE } from "../lib/sample-doc";
import { computeExpectedEvalSecret } from "../lib/session";
import type { QueryResponse } from "../lib/types";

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

function evaluateTop3PrimarySection(
  sections: string[],
  expectedSections: string[]
): { precisionAt3: number; recallAt3: number } {
  const expectedSet = new Set(expectedSections);
  const relevantCount = sections.filter((s) => expectedSet.has(s)).length;
  const uniqueMatched = new Set(sections.filter((s) => expectedSet.has(s)));
  return {
    precisionAt3: sections.length > 0 ? relevantCount / sections.length : 0,
    recallAt3: expectedSet.size > 0 ? uniqueMatched.size / expectedSet.size : 0,
  };
}

async function main() {
  loadEnvLocalIfPresent();
  const evalSecret = computeExpectedEvalSecret();

  const goldPath = path.join(process.cwd(), "eval", "gold_set.json");
  const goldSet = JSON.parse(fs.readFileSync(goldPath, "utf-8")) as GoldCase[];

  console.log(`\nGlassBox RAG — Gold Set Evaluation (${goldSet.length} cases)`);
  console.log(`Target API: ${BASE_URL}\n`);

  // 1. Ingest the expanded sample document into the eval namespace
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

  // 2. Run each gold set query
  let densePrecisionSum = 0;
  let denseRecallSum = 0;
  let rerankPrecisionSum = 0;
  let rerankRecallSum = 0;
  let answerableCount = 0;
  let keywordHitsTotal = 0;
  let keywordTotal = 0;
  let abstentionCorrect = 0;
  let abstentionTotal = 0;

  const rows: string[] = [];
  const resultsPayload: {
    timestamp: string;
    namespace: string;
    ingest: { chunkCount: number; latencyMs: number };
    cases: Array<{
      id: string;
      question: string;
      shouldAbstain: boolean;
      abstained: boolean;
      topScore: number;
      topSection: string | null;
      denseTop3Precision: number | null;
      denseTop3Recall: number | null;
      rerankTop3Precision: number | null;
      rerankTop3Recall: number | null;
      keywordHits: string | null;
      claimsCount: number;
      status: string;
      latencyMs: number;
    }>;
    summary: {
      denseMeanPrecisionAt3: number;
      denseMeanRecallAt3: number;
      rerankMeanPrecisionAt3: number;
      rerankMeanRecallAt3: number;
      keywordCoverage: string;
      abstentionAccuracy: string;
    };
  } = {
    timestamp: new Date().toISOString(),
    namespace: ingestData.namespace,
    ingest: { chunkCount: ingestData.chunkCount, latencyMs: ingestData.latencyMs },
    cases: [],
    summary: {
      denseMeanPrecisionAt3: 0,
      denseMeanRecallAt3: 0,
      rerankMeanPrecisionAt3: 0,
      rerankMeanRecallAt3: 0,
      keywordCoverage: "0/0",
      abstentionAccuracy: "0/0",
    },
  };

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
        `| ${item.id} | Out-of-scope (Abstain) | ${topScore.toFixed(4)} | N/A | N/A | ${status} | ${data.telemetry.totalMs}ms |`
      );
      resultsPayload.cases.push({
        id: item.id,
        question: item.question,
        shouldAbstain: true,
        abstained: data.abstained,
        topScore,
        topSection: data.topChunks[0]?.metadata.section ?? null,
        denseTop3Precision: null,
        denseTop3Recall: null,
        rerankTop3Precision: null,
        rerankTop3Recall: null,
        keywordHits: null,
        claimsCount: data.claims?.length ?? 0,
        status,
        latencyMs: data.telemetry.totalMs,
      });
      continue;
    }

    answerableCount += 1;

    // Strict primary-section matching: Before Rerank (Dense Top-3) vs After Rerank (Cohere Top-3)
    const denseTop3Sections = data.rawRetrieval
      .slice(0, 3)
      .map((c) => c.metadata.section);
    const rerankTop3Sections = data.topChunks.map((c) => c.metadata.section);

    const denseMetrics = evaluateTop3PrimarySection(
      denseTop3Sections,
      item.expectedSections
    );
    const rerankMetrics = evaluateTop3PrimarySection(
      rerankTop3Sections,
      item.expectedSections
    );

    densePrecisionSum += denseMetrics.precisionAt3;
    denseRecallSum += denseMetrics.recallAt3;
    rerankPrecisionSum += rerankMetrics.precisionAt3;
    rerankRecallSum += rerankMetrics.recallAt3;

    const kwHits = item.expectedKeywords.filter((kw) =>
      data.answer.toLowerCase().includes(kw.toLowerCase())
    ).length;
    keywordHitsTotal += kwHits;
    keywordTotal += item.expectedKeywords.length;

    const status =
      !data.abstained && rerankMetrics.recallAt3 > 0 && kwHits > 0
        ? "PASS"
        : "CHECK";

    rows.push(
      `| ${item.id} | ${rerankTop3Sections[0] ?? "None"} | ${topScore.toFixed(
        4
      )} | ${(denseMetrics.precisionAt3 * 100).toFixed(0)}% / ${(
        denseMetrics.recallAt3 * 100
      ).toFixed(0)}% | ${(rerankMetrics.precisionAt3 * 100).toFixed(0)}% / ${(
        rerankMetrics.recallAt3 * 100
      ).toFixed(0)}% | ${status} (${kwHits}/${item.expectedKeywords.length} kw) | ${
        data.telemetry.totalMs
      }ms |`
    );

    resultsPayload.cases.push({
      id: item.id,
      question: item.question,
      shouldAbstain: false,
      abstained: data.abstained,
      topScore,
      topSection: rerankTop3Sections[0] ?? null,
      denseTop3Precision: denseMetrics.precisionAt3,
      denseTop3Recall: denseMetrics.recallAt3,
      rerankTop3Precision: rerankMetrics.precisionAt3,
      rerankTop3Recall: rerankMetrics.recallAt3,
      keywordHits: `${kwHits}/${item.expectedKeywords.length}`,
      claimsCount: data.claims?.length ?? 0,
      status,
      latencyMs: data.telemetry.totalMs,
    });
  }

  const denseAvgP = answerableCount > 0 ? (densePrecisionSum / answerableCount) * 100 : 0;
  const denseAvgR = answerableCount > 0 ? (denseRecallSum / answerableCount) * 100 : 0;
  const rerankAvgP = answerableCount > 0 ? (rerankPrecisionSum / answerableCount) * 100 : 0;
  const rerankAvgR = answerableCount > 0 ? (rerankRecallSum / answerableCount) * 100 : 0;

  resultsPayload.summary = {
    denseMeanPrecisionAt3: Number(denseAvgP.toFixed(1)),
    denseMeanRecallAt3: Number(denseAvgR.toFixed(1)),
    rerankMeanPrecisionAt3: Number(rerankAvgP.toFixed(1)),
    rerankMeanRecallAt3: Number(rerankAvgR.toFixed(1)),
    keywordCoverage: `${keywordHitsTotal}/${keywordTotal}`,
    abstentionAccuracy: `${abstentionCorrect}/${abstentionTotal}`,
  };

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

  console.log("\nSummary (Strict Primary-Section Matching):");
  console.log(`- Before Rerank (Dense Top-3)  — Mean P@3: ${denseAvgP.toFixed(1)}%, Mean R@3: ${denseAvgR.toFixed(1)}%`);
  console.log(`- After Rerank (Cohere Top-3)  — Mean P@3: ${rerankAvgP.toFixed(1)}%, Mean R@3: ${rerankAvgR.toFixed(1)}%`);
  console.log(`- Keyword Coverage:              ${keywordHitsTotal}/${keywordTotal}`);
  console.log(`- Abstention Accuracy:           ${abstentionCorrect}/${abstentionTotal}`);
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
