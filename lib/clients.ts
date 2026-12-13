import { GoogleGenerativeAI } from "@google/generative-ai";
import { Pinecone } from "@pinecone-database/pinecone";

let genAIClient: GoogleGenerativeAI | null = null;
let pineconeClient: Pinecone | null = null;

export function getGeminiClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY environment variable.");
  }
  if (!genAIClient) {
    genAIClient = new GoogleGenerativeAI(apiKey);
  }
  return genAIClient;
}

export function getPineconeIndex() {
  const apiKey = process.env.PINECONE_API_KEY;
  const indexName = process.env.PINECONE_INDEX_NAME;
  if (!apiKey) {
    throw new Error("Missing PINECONE_API_KEY environment variable.");
  }
  if (!indexName) {
    throw new Error("Missing PINECONE_INDEX_NAME environment variable.");
  }
  if (!pineconeClient) {
    pineconeClient = new Pinecone({ apiKey });
  }
  return pineconeClient.index(indexName);
}

/**
 * Embeds text using Gemini text-embedding-004 (explicitly enforcing
 * outputDimensionality: 768), with automatic fallback to gemini-embedding-001
 * (768 dims) for newer Google AI Studio keys where text-embedding-004 may
 * not be enabled.
 */
export async function embedText768(text: string): Promise<number[]> {
  const genAI = getGeminiClient();
  const modelsToTry = ["text-embedding-004", "gemini-embedding-001"] as const;
  let lastError: unknown = null;

  for (const modelName of modelsToTry) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.embedContent({
        content: { role: "user", parts: [{ text }] },
        outputDimensionality: 768,
      } as Parameters<typeof model.embedContent>[0]);

      const values = result.embedding?.values;
      if (!values || values.length !== 768) {
        throw new Error(
          `Expected 768-dim embedding from ${modelName}, got ${values?.length ?? 0}.`
        );
      }
      return values;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : "";
      const shouldFallback =
        modelName === "text-embedding-004" &&
        (msg.includes("404") ||
          msg.includes("not found") ||
          msg.includes("not supported") ||
          msg.includes("unsupported"));
      if (!shouldFallback) {
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to generate 768-dim embedding.");
}

export interface CohereRerankResultItem {
  index: number;
  relevance_score: number;
}

/**
 * Calls Cohere Rerank API v2 (rerank-v3.5) via REST.
 */
export async function cohereRerank(params: {
  query: string;
  documents: string[];
  topN?: number;
}): Promise<CohereRerankResultItem[]> {
  const apiKey = process.env.COHERE_API_KEY;
  if (!apiKey) {
    throw new Error("Missing COHERE_API_KEY environment variable.");
  }

  const response = await fetch("https://api.cohere.com/v2/rerank", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model: "rerank-v3.5",
      query: params.query,
      documents: params.documents,
      top_n: params.topN ?? 3,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Cohere Rerank API error (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as {
    results?: CohereRerankResultItem[];
  };

  if (!data.results) {
    throw new Error("Cohere Rerank API returned an unexpected payload without results.");
  }

  return data.results;
}
