import { NextRequest, NextResponse } from "next/server";
import mammoth from "mammoth";
import { extractText } from "unpdf";
import { chunkDocument } from "@/lib/chunker";
import { invalidateBm25Cache } from "@/lib/bm25-cache";
import {
  batchEmbedTexts768,
  getPineconeIndex,
  withGeminiKeyRotation,
  withTransientRetry,
} from "@/lib/clients";
import {
  attachSessionCookie,
  buildVersionedNamespace,
  createSignedSessionCookie,
  resolveServerSession,
} from "@/lib/session";
import type { IngestResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UPSERT_BATCH_SIZE = 50;
const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024; // 10 MB limit (note: Vercel free tier edge limit is 4.5 MB)
const MAX_TEXT_CHARS = 5_000_000; // ~1,000,000 words

const IMAGE_MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const SUPPORTED_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".pdf",
  ".docx",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
]);

type ErrorCode =
  | "INVALID_FILE_SIGNATURE"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMIT_EXCEEDED"
  | "DAILY_QUOTA_EXCEEDED"
  | "PINECONE_TIMEOUT"
  | "INVALID_INPUT"
  | "INGEST_FAILED";

class ClientInputError extends Error {
  status: number;
  code: ErrorCode;
  constructor(message: string, status = 400, code: ErrorCode = "INVALID_INPUT") {
    super(message);
    this.name = "ClientInputError";
    this.status = status;
    this.code = code;
  }
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
}

function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 // F
  );
}

function hasDocxMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && // P
    bytes[1] === 0x4b && // K
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function formatCsvText(raw: string): string {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return "";
  const header = lines[0];
  if (lines.length === 1) return header;
  return `CSV Columns: ${header}\n\n${lines.slice(1).join("\n")}`;
}

function formatJsonText(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

async function extractImageTextWithGemini(
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  const base64 = buffer.toString("base64");
  const prompt =
    "Transcribe all visible text, headings, numbers, and Markdown tables from this image verbatim without adding commentary.";

  const models = ["gemini-2.5-flash", "gemini-3.5-flash-lite"] as const;
  let lastError: unknown = null;

  for (const modelName of models) {
    try {
      return await withGeminiKeyRotation(async (genAI) => {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent([
          prompt,
          {
            inlineData: {
              data: base64,
              mimeType,
            },
          },
        ]);
        return result.response.text().trim();
      });
    } catch (err) {
      lastError = err;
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

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to extract text from image.");
}

async function extractTextFromFile(file: File): Promise<string> {
  if (file.size > MAX_PAYLOAD_BYTES) {
    throw new ClientInputError(
      "Uploaded file exceeds the 4 MB server payload limit. Large PDFs/DOCX should be parsed client-side.",
      413,
      "PAYLOAD_TOO_LARGE"
    );
  }

  const ext = getExtension(file.name);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new ClientInputError(
      `Unsupported file type "${ext || "unknown"}". Supported: .pdf, .docx, .csv, .json, .txt, .md, .png, .jpg, .jpeg, .webp.`
    );
  }

  if (ext === ".txt" || ext === ".md") {
    return await file.text();
  }

  if (ext === ".csv") {
    return formatCsvText(await file.text());
  }

  if (ext === ".json") {
    return formatJsonText(await file.text());
  }

  if (ext === ".pdf") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!hasPdfMagicBytes(bytes)) {
      throw new ClientInputError(
        `Invalid PDF signature for "${file.name}". Expected %PDF header.`,
        400,
        "INVALID_FILE_SIGNATURE"
      );
    }

    try {
      const { text } = await extractText(bytes, { mergePages: true });
      const cleaned = (text ?? "").trim();
      if (!cleaned) {
        throw new ClientInputError(
          "No readable text could be extracted from this PDF. It may be scanned-only or empty."
        );
      }
      return cleaned;
    } catch (err) {
      if (err instanceof ClientInputError) throw err;
      const msg = err instanceof Error ? err.message.toLowerCase() : "";
      if (msg.includes("password") || msg.includes("encrypt")) {
        throw new ClientInputError(
          "This PDF appears to be encrypted or password-protected. Please upload an unlocked PDF."
        );
      }
      throw new ClientInputError(`Unable to parse PDF "${file.name}".`);
    }
  }

  if (ext === ".docx") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!hasDocxMagicBytes(bytes)) {
      throw new ClientInputError(
        `Invalid DOCX signature for "${file.name}". Expected ZIP/PK header.`,
        400,
        "INVALID_FILE_SIGNATURE"
      );
    }

    try {
      const buffer = Buffer.from(bytes);
      const result = await mammoth.extractRawText({ buffer });
      const cleaned = result.value.trim();
      if (!cleaned) {
        throw new ClientInputError(
          "No readable text was found inside this DOCX document."
        );
      }
      return cleaned;
    } catch (err) {
      if (err instanceof ClientInputError) throw err;
      throw new ClientInputError(`Unable to parse DOCX "${file.name}".`);
    }
  }

  // Image OCR / Visual Extraction (.png, .jpg, .jpeg, .webp)
  const mimeType = IMAGE_MIME_MAP[ext];
  const buffer = Buffer.from(await file.arrayBuffer());
  const extracted = await extractImageTextWithGemini(buffer, mimeType);
  if (!extracted) {
    throw new ClientInputError(
      "No readable text could be extracted from this image."
    );
  }
  return extracted;
}

async function cleanupPreviousNamespace(
  index: ReturnType<typeof getPineconeIndex>,
  previousNamespace: string
) {
  try {
    await index.namespace(previousNamespace).deleteAll();
  } catch (err) {
    console.warn(
      `[ingest] Async cleanup failed for previous namespace "${previousNamespace}":`,
      err instanceof Error ? err.message : err
    );
  }
}

export async function POST(req: NextRequest) {
  const startedAt = performance.now();

  try {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
        return NextResponse.json(
          {
            error: "Request payload exceeds the 4 MB limit.",
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 }
        );
      }
    }

    const session = resolveServerSession(req, { createIfMissing: true });
    if (!session) {
      return NextResponse.json(
        { error: "Unable to establish a server session.", code: "INGEST_FAILED" },
        { status: 500 }
      );
    }

    let text = "";
    let title = "Untitled Document";
    let source = "pasted-text.txt";
    let appendMode = false;
    let chunkOffset = 0;

    const contentType = req.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const rawText = formData.get("text");
      const formTitle = formData.get("title");

      if (typeof formTitle === "string" && formTitle.trim()) {
        title = formTitle.trim();
      }

      if (file instanceof File) {
        text = await extractTextFromFile(file);
        source = file.name;
        if (typeof formTitle !== "string" || !formTitle.trim()) {
          title = file.name.replace(/\.[^.]+$/, "");
        }
      } else if (typeof rawText === "string") {
        text = rawText;
      }
    } else {
      const rawBody = await req.text();
      if (Buffer.byteLength(rawBody, "utf8") > MAX_PAYLOAD_BYTES) {
        return NextResponse.json(
          {
            error: "JSON payload exceeds the 4 MB limit.",
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 }
        );
      }

      const body = JSON.parse(rawBody) as {
        text?: string;
        title?: string;
        source?: string;
        append?: boolean;
        chunkOffset?: number;
      };
      text = body.text ?? "";
      if (body.title?.trim()) title = body.title.trim();
      if (body.source?.trim()) source = body.source.trim();
      appendMode = body.append === true;
      if (typeof body.chunkOffset === "number" && body.chunkOffset > 0) {
        chunkOffset = Math.floor(body.chunkOffset);
      }
    }

    if (!text.trim()) {
      return NextResponse.json(
        {
          error:
            "No readable text found. Paste text or upload a supported document (.pdf, .docx, .csv, .json, .txt, .md) or image (.png, .jpg, .jpeg, .webp).",
          code: "INVALID_INPUT",
        },
        { status: 400 }
      );
    }

    if (text.length > MAX_TEXT_CHARS) {
      return NextResponse.json(
        {
          error: `Extracted document text (${text.length.toLocaleString()} chars) exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit (~40 chunks). Please split or trim the document.`,
          code: "INVALID_INPUT",
        },
        { status: 400 }
      );
    }

    const rawChunks = chunkDocument({ text, source, title });
    const chunks =
      chunkOffset > 0
        ? rawChunks.map((c) => ({
            ...c,
            chunkIndex: c.chunkIndex + chunkOffset,
            id: `chunk-${c.chunkIndex + chunkOffset}`,
          }))
        : rawChunks;

    if (chunks.length === 0) {
      return NextResponse.json(
        {
          error: "No indexable chunks could be extracted from the document.",
          code: "INVALID_INPUT",
        },
        { status: 400 }
      );
    }

    // Atomic Staged Indexing on batch 0; append to active versioned namespace on subsequent batches
    const previousNamespace =
      !appendMode && !session.isEval && session.version !== "0"
        ? session.namespace
        : null;
    const nextVersion =
      appendMode || session.isEval ? session.version : `v${Date.now()}`;
    const targetNamespace =
      appendMode || session.isEval
        ? session.namespace
        : buildVersionedNamespace(session.sessionId, nextVersion);

    // Embed all chunks in 1-2 batched Gemini batchEmbedContents calls
    const embeddings = await batchEmbedTexts768(chunks.map((c) => c.text));
    const vectors = chunks.map((chunk, idx) => ({
      id: `${targetNamespace}-${chunk.id}`,
      values: embeddings[idx],
      metadata: {
        source: chunk.source,
        title: chunk.title,
        section: chunk.section,
        sections: chunk.sections,
        position: chunk.position,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
      },
    }));

    const index = getPineconeIndex();
    const nsIndex = index.namespace(targetNamespace);

    let upsertedCount = 0;
    for (let i = 0; i < vectors.length; i += UPSERT_BATCH_SIZE) {
      const batch = vectors.slice(i, i + UPSERT_BATCH_SIZE);
      await withTransientRetry(() => nsIndex.upsert(batch));
      upsertedCount += batch.length;
    }

    if (upsertedCount !== chunks.length) {
      throw new Error(
        `Upserted vector count (${upsertedCount}) did not match chunk count (${chunks.length}).`
      );
    }

    // Clean up previous versioned namespace asynchronously AFTER upsert succeeds
    if (appendMode) {
      invalidateBm25Cache(targetNamespace);
    }
    if (previousNamespace && previousNamespace !== targetNamespace) {
      invalidateBm25Cache(previousNamespace);
      void cleanupPreviousNamespace(index, previousNamespace);
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    const payload: IngestResponse = {
      ok: true,
      namespace: targetNamespace,
      title,
      source,
      chunkCount: chunks.length,
      latencyMs,
      chunks,
    };

    const res = NextResponse.json(payload);
    if (!appendMode && !session.isEval) {
      const newCookie = createSignedSessionCookie(session.sessionId, nextVersion);
      return attachSessionCookie(res, newCookie);
    }
    return res;
  } catch (error) {
    if (error instanceof ClientInputError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }
    console.error("[ingest] Unhandled error:", error);
    const errMsg = error instanceof Error ? error.message.toLowerCase() : "";
    if (errMsg.includes("429") || errMsg.includes("quota") || errMsg.includes("too many requests")) {
      const isDailyQuota =
        errMsg.includes("requestsperday") ||
        errMsg.includes("requests per day") ||
        errMsg.includes("perday");
      if (isDailyQuota) {
        return NextResponse.json(
          {
            error:
              "Gemini Embedding Free-Tier daily quota exceeded (1,000 requests/day limit). Wait for the daily reset or switch to a fresh GEMINI_API_KEY in .env.local.",
            code: "DAILY_QUOTA_EXCEEDED",
          },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error:
            "Gemini Embedding Free-Tier per-minute quota exceeded (30,000 tokens/minute limit). Wait ~60 seconds before retrying.",
          code: "RATE_LIMIT_EXCEEDED",
        },
        { status: 429 }
      );
    }
    if (errMsg.includes("timeout") || errMsg.includes("failed to reach pinecone")) {
      return NextResponse.json(
        {
          error:
            "Pinecone connection timed out while storing vectors. Please retry this batch.",
          code: "PINECONE_TIMEOUT",
        },
        { status: 504 }
      );
    }
    return NextResponse.json(
      {
        error: "Document ingestion failed due to a server error.",
        code: "INGEST_FAILED",
      },
      { status: 500 }
    );
  }
}
