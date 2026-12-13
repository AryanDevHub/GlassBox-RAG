import { NextRequest, NextResponse } from "next/server";
import { cohereRerank, embedText768, getGeminiClient, getPineconeIndex } from "@/lib/clients";
import type {
  ChunkMetadata,
  QueryResponse,
  RawRetrievalChunk,
  RerankedChunk,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ABSTENTION_THRESHOLD = 0.35;

/**
 * Estimates USD cost for Gemini 2.5 Flash + text-embedding-004 + Cohere Rerank.
 * Gemini 2.5 Flash: ~$0.15 / 1M input tokens, ~$0.60 / 1M output tokens.
 */
function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  const llmInputCost = (inputTokens / 1_000_000) * 0.15;
  const llmOutputCost = (outputTokens / 1_000_000) * 0.6;
  const rerankUnitCost = 0.002; // ~$2 / 1k rerank searches
  return Number((llmInputCost + llmOutputCost + rerankUnitCost).toFixed(6));
}

export async function POST(req: NextRequest) {
  const totalStart = performance.now();

  try {
    const body = (await req.json()) as {
      query?: string;
      namespace?: string;
    };

    const query = body.query?.trim() ?? "";
    const namespace = body.namespace?.trim() ?? "";

    if (!query) {
      return NextResponse.json({ error: "Query is required." }, { status: 400 });
    }
    if (!namespace) {
      return NextResponse.json(
        { error: "Namespace is required. Please index a document first." },
        { status: 400 }
      );
    }

    // 1. Embed query (768 dims)
    const embedStart = performance.now();
    const queryVector = await embedText768(query);
    const embedMs = Math.round(performance.now() - embedStart);

    // 2. Retrieve Top-10 from Pinecone
    const retrieveStart = performance.now();
    const index = getPineconeIndex();
    const nsIndex = index.namespace(namespace);
    const queryResult = await nsIndex.query({
      vector: queryVector,
      topK: 10,
      includeMetadata: true,
    });
    const retrieveMs = Math.round(performance.now() - retrieveStart);

    const matches = queryResult.matches ?? [];
    const rawRetrieval: RawRetrievalChunk[] = matches.map((m, idx) => {
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      const chunkMeta: ChunkMetadata = {
        source: String(meta.source ?? "unknown"),
        title: String(meta.title ?? "Untitled"),
        section: String(meta.section ?? "General"),
        sections: Array.isArray(meta.sections)
          ? meta.sections.map(String)
          : [String(meta.section ?? "General")],
        position: String(meta.position ?? "0%–100%"),
        chunkIndex: Number(meta.chunkIndex ?? idx),
        text: String(meta.text ?? ""),
      };
      return {
        id: m.id,
        rawRank: idx + 1,
        cosineScore: Number((m.score ?? 0).toFixed(4)),
        metadata: chunkMeta,
      };
    });

    if (rawRetrieval.length === 0) {
      const totalMs = Math.round(performance.now() - totalStart);
      const emptyResponse: QueryResponse = {
        answer:
          "No indexed chunks were found in the active session namespace. Please index a document before querying.",
        abstained: true,
        abstentionReason: "Empty vector namespace (0 chunks retrieved).",
        topChunks: [],
        rawRetrieval: [],
        telemetry: {
          embedMs,
          retrieveMs,
          rerankMs: 0,
          llmMs: 0,
          totalMs,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
        },
      };
      return NextResponse.json(emptyResponse);
    }

    // 3. Rerank Top-10 -> Top-3 via Cohere rerank-v3.5
    const rerankStart = performance.now();
    const rerankResults = await cohereRerank({
      query,
      documents: rawRetrieval.map((c) => c.metadata.text),
      topN: Math.min(3, rawRetrieval.length),
    });
    const rerankMs = Math.round(performance.now() - rerankStart);

    const topChunks: RerankedChunk[] = rerankResults.map((item, idx) => {
      const raw = rawRetrieval[item.index];
      const rerankRank = idx + 1;
      return {
        citationIndex: rerankRank,
        id: raw.id,
        rawRank: raw.rawRank,
        rerankRank,
        rankDelta: raw.rawRank - rerankRank,
        cosineScore: raw.cosineScore,
        relevanceScore: Number(item.relevance_score.toFixed(4)),
        metadata: raw.metadata,
      };
    });

    const topScore = topChunks[0]?.relevanceScore ?? 0;

    // 4. No-Answer Guardrail (< 0.35 relevance score)
    if (topScore < ABSTENTION_THRESHOLD) {
      const totalMs = Math.round(performance.now() - totalStart);
      const abstainedPayload: QueryResponse = {
        answer:
          "Insufficient evidence in the indexed source document to answer this question reliably. The retrieval guardrail abstained from generating an answer to prevent hallucination.",
        abstained: true,
        abstentionReason: `Top Cohere rerank relevance score (${topScore.toFixed(4)}) fell below the ${ABSTENTION_THRESHOLD} grounding threshold.`,
        topChunks,
        rawRetrieval,
        telemetry: {
          embedMs,
          retrieveMs,
          rerankMs,
          llmMs: 0,
          totalMs,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: estimateCostUsd(0, 0),
        },
      };
      return NextResponse.json(abstainedPayload);
    }

    // 5. Grounded Answer Generation with Gemini (gemini-2.5-flash with fallback to gemini-3.5-flash-lite)
    const llmStart = performance.now();
    const genAI = getGeminiClient();
    const systemInstruction =
      "You are GlassBox RAG, a strict, evidence-grounded enterprise assistant. " +
      "Answer the user's question ONLY using the provided numbered context passages [1], [2], [3]. " +
      "Every factual claim MUST include an inline citation like [1], [2], or [3]. " +
      "Do not invent facts, numbers, or policies outside the provided passages. " +
      "Format your response in crisp, readable Markdown.";

    const contextBlock = topChunks
      .map(
        (chunk) =>
          `[${chunk.citationIndex}] (Section: ${chunk.metadata.section} | Position: ${chunk.metadata.position} | Rerank Score: ${chunk.relevanceScore})\n${chunk.metadata.text}`
      )
      .join("\n\n---\n\n");

    const prompt = `Context Passages:\n${contextBlock}\n\nQuestion: ${query}\n\nProvide a concise, well-structured answer with inline citations [1], [2], [3].`;

    const llmModels = ["gemini-2.5-flash", "gemini-3.5-flash-lite"] as const;
    let llmResult: Awaited<ReturnType<ReturnType<typeof genAI.getGenerativeModel>["generateContent"]>> | null = null;
    let lastLlmError: unknown = null;

    for (const modelName of llmModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction,
        });
        llmResult = await model.generateContent(prompt);
        break;
      } catch (err) {
        lastLlmError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const shouldFallback =
          modelName === "gemini-2.5-flash" &&
          (msg.includes("404") ||
            msg.includes("not found") ||
            msg.includes("no longer available"));
        if (!shouldFallback) {
          throw err;
        }
      }
    }

    if (!llmResult) {
      throw lastLlmError instanceof Error
        ? lastLlmError
        : new Error("Failed to generate grounded answer.");
    }
    const llmMs = Math.round(performance.now() - llmStart);

    const answer = llmResult.response.text().trim();
    const usage = llmResult.response.usageMetadata;
    const inputTokens = usage?.promptTokenCount ?? 0;
    const outputTokens = usage?.candidatesTokenCount ?? 0;
    const totalMs = Math.round(performance.now() - totalStart);

    const payload: QueryResponse = {
      answer,
      abstained: false,
      topChunks,
      rawRetrieval,
      telemetry: {
        embedMs,
        retrieveMs,
        rerankMs,
        llmMs,
        totalMs,
        inputTokens,
        outputTokens,
        estimatedCostUsd: estimateCostUsd(inputTokens, outputTokens),
      },
    };

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to process query.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
