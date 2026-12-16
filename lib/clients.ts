import "dotenv/config";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { Pinecone } from "@pinecone-database/pinecone";

const geminiClientsByKey = new Map<string, GoogleGenerativeAI>();
let currentGeminiKeyIndex = 0;
let pineconeClient: Pinecone | null = null;

export function getGeminiApiKeys(): string[] {
  const rawList = process.env.GEMINI_API_KEYS ?? "";
  const parsed = rawList
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);

  const singleKey = process.env.GEMINI_API_KEY?.trim();
  if (parsed.length === 0 && singleKey) {
    parsed.push(singleKey);
  }

  return Array.from(new Set(parsed));
}

export function isGeminiRateLimitError(err: unknown): boolean {
  if (typeof err === "object" && err !== null && "status" in err) {
    if ((err as { status?: unknown }).status === 429) return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("quota") ||
    msg.includes("too many requests") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit")
  );
}

function getClientForKey(apiKey: string): GoogleGenerativeAI {
  let client = geminiClientsByKey.get(apiKey);
  if (!client) {
    client = new GoogleGenerativeAI(apiKey);
    geminiClientsByKey.set(apiKey, client);
  }
  return client;
}

export function getGeminiClient(): GoogleGenerativeAI {
  const keys = getGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error(
      "Missing GEMINI_API_KEYS (or GEMINI_API_KEY) environment variable."
    );
  }
  const idx = currentGeminiKeyIndex % keys.length;
  return getClientForKey(keys[idx]);
}

/**
 * Executes a Gemini API call with automatic 429 key rotation across all
 * comma-separated keys in GEMINI_API_KEYS until one succeeds or all are exhausted.
 */
export async function withGeminiKeyRotation<T>(
  fn: (genAI: GoogleGenerativeAI, keyIndex: number) => Promise<T>
): Promise<T> {
  const keys = getGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error(
      "Missing GEMINI_API_KEYS (or GEMINI_API_KEY) environment variable."
    );
  }

  let lastError: unknown = null;

  for (let attempt = 0; attempt < keys.length; attempt++) {
    const idx = currentGeminiKeyIndex % keys.length;
    const client = getClientForKey(keys[idx]);

    try {
      return await fn(client, idx);
    } catch (err) {
      lastError = err;
      if (isGeminiRateLimitError(err) && attempt < keys.length - 1) {
        const nextIdx = (idx + 1) % keys.length;
        console.warn(
          `[gemini] 429 rate limit/quota hit on key #${idx + 1}/${keys.length}. Switching to key #${nextIdx + 1}...`
        );
        currentGeminiKeyIndex = nextIdx;
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All Gemini API keys have reached their rate limits.");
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
  const modelsToTry = ["text-embedding-004", "gemini-embedding-001"] as const;
  let lastError: unknown = null;

  for (const modelName of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await withGeminiKeyRotation(async (genAI) => {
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
        });
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const isTransient = msg.includes("503") || msg.includes("unavailable");
        if (isTransient && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        const shouldFallback =
          modelName === "text-embedding-004" &&
          (msg.includes("404") ||
            msg.includes("not found") ||
            msg.includes("not supported") ||
            msg.includes("unsupported"));
        if (shouldFallback) {
          break;
        }
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to generate 768-dim embedding.");
}

const BATCH_EMBED_LIMIT = 30;
const BACKOFF_MS = [1500, 3000] as const;

/**
 * Retries transient network/socket timeouts (e.g. Pinecone ConnectTimeoutError)
 * once after a brief delay.
 */
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  delayMs = 2000
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    const causeMsg =
      err instanceof Error && err.cause instanceof Error
        ? err.cause.message.toLowerCase()
        : "";
    const isTransient =
      msg.includes("timeout") ||
      msg.includes("failed to reach") ||
      msg.includes("econnreset") ||
      causeMsg.includes("timeout") ||
      causeMsg.includes("connect");
    if (!isTransient) {
      throw err;
    }
    await new Promise((r) => setTimeout(r, delayMs));
    return await fn();
  }
}

/**
 * Batch-embeds an array of texts using Gemini batchEmbedContents
 * (enforcing outputDimensionality: 768 on gemini-embedding-001 with
 * text-embedding-004 fallback) and exponential backoff (1500ms, 3000ms) on 429.
 */
export async function batchEmbedTexts768(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const modelsToTry = ["gemini-embedding-001", "text-embedding-004"] as const;
  const allEmbeddings: number[][] = [];

  for (let start = 0; start < texts.length; start += BATCH_EMBED_LIMIT) {
    const slice = texts.slice(start, start + BATCH_EMBED_LIMIT);
    let sliceVectors: number[][] | null = null;
    let lastError: unknown = null;

    for (const modelName of modelsToTry) {
      for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
        try {
          sliceVectors = await withGeminiKeyRotation(async (genAI) => {
            const model = genAI.getGenerativeModel({ model: modelName });
            const result = await model.batchEmbedContents({
              requests: slice.map((text) => ({
                content: { role: "user", parts: [{ text }] },
                outputDimensionality: 768,
              })),
            } as Parameters<typeof model.batchEmbedContents>[0]);

            const embeddings = result.embeddings ?? [];
            if (embeddings.length !== slice.length) {
              throw new Error(
                `Expected ${slice.length} embeddings from ${modelName}, got ${embeddings.length}.`
              );
            }

            return embeddings.map((e) => {
              if (!e.values || e.values.length !== 768) {
                throw new Error(
                  `Expected 768-dim embedding from ${modelName}, got ${e.values?.length ?? 0}.`
                );
              }
              return e.values;
            });
          });
          break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : "";
          const isTransient =
            msg.includes("503") ||
            msg.includes("unavailable") ||
            msg.includes("fetch failed") ||
            msg.includes("econnreset") ||
            msg.includes("etimedout");

          if (isTransient && attempt < BACKOFF_MS.length) {
            await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
            continue;
          }

          const shouldFallback =
            modelName === "gemini-embedding-001" &&
            (msg.includes("404") ||
              msg.includes("not found") ||
              msg.includes("not supported") ||
              msg.includes("unsupported"));
          if (shouldFallback) {
            break;
          }
          throw err;
        }
      }
      if (sliceVectors) break;
    }

    if (!sliceVectors) {
      throw lastError instanceof Error
        ? lastError
        : new Error("Failed to generate batched 768-dim embeddings.");
    }

    allEmbeddings.push(...sliceVectors);
  }

  return allEmbeddings;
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
    signal: AbortSignal.timeout(10_000),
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
