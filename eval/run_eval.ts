import fs from "node:fs";
import path from "node:path";
import { SAMPLE_DOC_SOURCE, SAMPLE_DOC_TEXT, SAMPLE_DOC_TITLE } from "../lib/sample-doc";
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
const EVAL_NAMESPACE = "eval-gold-set";

async function main() {
  const goldPath = path.join(process.cwd(), "eval", "gold_set.json");
  const goldSet = JSON.parse(fs.readFileSync(goldPath, "utf-8")) as GoldCase[];

  console.log(`\nGlassBox RAG — Gold Set Evaluation (${goldSet.length} cases)`);
  console.log(`Target API: ${BASE_URL}\n`);

  // 1. Ingest the sample document into the eval namespace
  console.log("1) Ingesting sample document into namespace:", EVAL_NAMESPACE);
  const ingestRes = await fetch(`${BASE_URL}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: SAMPLE_DOC_TEXT,
      title: SAMPLE_DOC_TITLE,
      source: SAMPLE_DOC_SOURCE,
      namespace: EVAL_NAMESPACE,
    }),
  });

  if (!ingestRes.ok) {
    throw new Error(`Ingest failed (${ingestRes.status}): ${await ingestRes.text()}`);
  }
  const ingestData = (await ingestRes.json()) as { chunkCount: number; latencyMs: number };
  console.log(`   Indexed ${ingestData.chunkCount} chunks in ${ingestData.latencyMs}ms.`);
  // Allow Pinecone serverless namespace eventual consistency
  await new Promise((r) => setTimeout(r, 2500));
  console.log("");

  // 2. Run each gold set query
  let precisionSum = 0;
  let recallSum = 0;
  let answerableCount = 0;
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
      precisionAt3: number | null;
      recallAt3: number | null;
      keywordHits: string | null;
      status: string;
      latencyMs: number;
    }>;
    summary: {
      meanPrecisionAt3: number;
      meanRecallAt3: number;
      abstentionAccuracy: string;
    };
  } = {
    timestamp: new Date().toISOString(),
    namespace: EVAL_NAMESPACE,
    ingest: ingestData,
    cases: [],
    summary: {
      meanPrecisionAt3: 0,
      meanRecallAt3: 0,
      abstentionAccuracy: "0/0",
    },
  };

  for (const item of goldSet) {
    const queryRes = await fetch(`${BASE_URL}/api/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: item.question,
        namespace: EVAL_NAMESPACE,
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
      const status = passed ? "PASS (Abstained)" : "FAIL (Hallucinated)";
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
        precisionAt3: null,
        recallAt3: null,
        keywordHits: null,
        status,
        latencyMs: data.telemetry.totalMs,
      });
      continue;
    }

    answerableCount += 1;

    // Evaluate Precision@3 and Recall@3 against expectedSections
    // A chunk counts as relevant if its primary section OR any heading in sections[] matches.
    const expectedSet = new Set(item.expectedSections);
    const retrievedSections = data.topChunks.map((c) => c.metadata.section);
    const getChunkHeadings = (c: (typeof data.topChunks)[number]) => {
      const list = Array.isArray(c.metadata.sections)
        ? c.metadata.sections
        : [c.metadata.section];
      return Array.from(new Set([c.metadata.section, ...list]));
    };

    const relevantInTop3 = data.topChunks.filter((c) =>
      getChunkHeadings(c).some((h) => expectedSet.has(h))
    );
    const uniqueMatchedSections = new Set<string>();
    for (const c of relevantInTop3) {
      for (const h of getChunkHeadings(c)) {
        if (expectedSet.has(h)) {
          uniqueMatchedSections.add(h);
        }
      }
    }

    const precisionAt3 =
      data.topChunks.length > 0 ? relevantInTop3.length / data.topChunks.length : 0;
    const recallAt3 =
      expectedSet.size > 0 ? uniqueMatchedSections.size / expectedSet.size : 0;

    precisionSum += precisionAt3;
    recallSum += recallAt3;

    const keywordHits = item.expectedKeywords.filter((kw) =>
      data.answer.toLowerCase().includes(kw.toLowerCase())
    ).length;

    const status =
      !data.abstained && recallAt3 > 0 && keywordHits > 0 ? "PASS" : "CHECK";

    rows.push(
      `| ${item.id} | ${retrievedSections[0] ?? "None"} | ${topScore.toFixed(
        4
      )} | ${(precisionAt3 * 100).toFixed(0)}% | ${(recallAt3 * 100).toFixed(
        0
      )}% | ${status} (${keywordHits}/${item.expectedKeywords.length} kw) | ${
        data.telemetry.totalMs
      }ms |`
    );

    resultsPayload.cases.push({
      id: item.id,
      question: item.question,
      shouldAbstain: false,
      abstained: data.abstained,
      topScore,
      topSection: retrievedSections[0] ?? null,
      precisionAt3,
      recallAt3,
      keywordHits: `${keywordHits}/${item.expectedKeywords.length}`,
      status,
      latencyMs: data.telemetry.totalMs,
    });
  }

  const avgPrecision = answerableCount > 0 ? precisionSum / answerableCount : 0;
  const avgRecall = answerableCount > 0 ? recallSum / answerableCount : 0;

  resultsPayload.summary = {
    meanPrecisionAt3: Number((avgPrecision * 100).toFixed(1)),
    meanRecallAt3: Number((avgRecall * 100).toFixed(1)),
    abstentionAccuracy: `${abstentionCorrect}/${abstentionTotal}`,
  };

  const resultsPath = path.join(process.cwd(), "eval", "results.json");
  fs.writeFileSync(resultsPath, JSON.stringify(resultsPayload, null, 2), "utf-8");
  console.log(`Saved benchmark results to ${resultsPath}\n`);

  console.log("| ID | Top-1 Reranked Section | Top Score | Precision@3 | Recall@3 | Status | Latency |");
  console.log("|---|---|---|---|---|---|---|");
  for (const r of rows) {
    console.log(r);
  }

  console.log("\nSummary:");
  console.log(`- Mean Precision@3 (answerable): ${(avgPrecision * 100).toFixed(1)}%`);
  console.log(`- Mean Recall@3 (answerable):    ${(avgRecall * 100).toFixed(1)}%`);
  console.log(
    `- Abstention Accuracy:           ${abstentionCorrect}/${abstentionTotal}`
  );
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
