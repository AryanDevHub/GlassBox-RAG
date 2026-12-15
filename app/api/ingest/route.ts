import { NextRequest, NextResponse } from "next/server";
import mammoth from "mammoth";
import { extractText } from "unpdf";
import { chunkDocument } from "@/lib/chunker";
import { embedText768, getGeminiClient, getPineconeIndex } from "@/lib/clients";
import { attachSessionCookie, resolveServerSession } from "@/lib/session";
import type { IngestResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMBED_CONCURRENCY = 5;
const UPSERT_BATCH_SIZE = 50;
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4 MB Vercel serverless limit guard
const MAX_TEXT_CHARS = 80_000; // ~40 chunks max to prevent serverless timeout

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

class ClientInputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ClientInputError";
    this.status = status;
  }
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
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
  const genAI = getGeminiClient();
  const base64 = buffer.toString("base64");
  const prompt =
    "Transcribe all visible text, headings, numbers, and Markdown tables from this image verbatim without adding commentary.";

  const models = ["gemini-2.5-flash", "gemini-3.5-flash-lite"] as const;
  let lastError: unknown = null;

  for (const modelName of models) {
    try {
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
      "Uploaded file exceeds the 4 MB server payload limit. Large PDFs should be parsed client-side.",
      413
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
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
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
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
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

export async function POST(req: NextRequest) {
  const startedAt = performance.now();

  try {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
        return NextResponse.json(
          { error: "Request payload exceeds the 4 MB limit." },
          { status: 413 }
        );
      }
    }

    const session = resolveServerSession(req, { createIfMissing: true });
    if (!session) {
      return NextResponse.json(
        { error: "Unable to establish a server session." },
        { status: 500 }
      );
    }

    let text = "";
    let title = "Untitled Document";
    let source = "pasted-text.txt";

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
          { error: "JSON payload exceeds the 4 MB limit." },
          { status: 413 }
        );
      }

      const body = JSON.parse(rawBody) as {
        text?: string;
        title?: string;
        source?: string;
      };
      text = body.text ?? "";
      if (body.title?.trim()) title = body.title.trim();
      if (body.source?.trim()) source = body.source.trim();
    }

    if (!text.trim()) {
      return NextResponse.json(
        {
          error:
            "No readable text found. Paste text or upload a supported document (.pdf, .docx, .csv, .json, .txt, .md) or image (.png, .jpg, .jpeg, .webp).",
        },
        { status: 400 }
      );
    }

    if (text.length > MAX_TEXT_CHARS) {
      return NextResponse.json(
        {
          error: `Extracted document text (${text.length.toLocaleString()} chars) exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit (~40 chunks). Please split or trim the document.`,
        },
        { status: 400 }
      );
    }

    const activeNamespace = session.namespace;
    const chunks = chunkDocument({ text, source, title });

    if (chunks.length === 0) {
      return NextResponse.json(
        { error: "No indexable chunks could be extracted from the document." },
        { status: 400 }
      );
    }

    // Embed chunks in bounded parallel batches
    const vectors: {
      id: string;
      values: number[];
      metadata: {
        source: string;
        title: string;
        section: string;
        sections: string[];
        position: string;
        chunkIndex: number;
        text: string;
      };
    }[] = [];

    for (let i = 0; i < chunks.length; i += EMBED_CONCURRENCY) {
      const batch = chunks.slice(i, i + EMBED_CONCURRENCY);
      const embeddings = await Promise.all(batch.map((c) => embedText768(c.text)));

      batch.forEach((chunk, idx) => {
        vectors.push({
          id: `${activeNamespace}-${chunk.id}`,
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
        });
      });
    }

    const index = getPineconeIndex();
    const nsIndex = index.namespace(activeNamespace);

    // Clear previous vectors in this session namespace so re-indexing stays clean
    try {
      await nsIndex.deleteAll();
    } catch (deleteErr) {
      console.warn(
        `[ingest] deleteAll failed for namespace "${activeNamespace}" (may not exist yet):`,
        deleteErr instanceof Error ? deleteErr.message : deleteErr
      );
    }

    for (let i = 0; i < vectors.length; i += UPSERT_BATCH_SIZE) {
      const batch = vectors.slice(i, i + UPSERT_BATCH_SIZE);
      await nsIndex.upsert(batch);
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    const payload: IngestResponse = {
      ok: true,
      namespace: activeNamespace,
      title,
      source,
      chunkCount: chunks.length,
      latencyMs,
      chunks,
    };

    const res = NextResponse.json(payload);
    return attachSessionCookie(res, session.cookieToSet);
  } catch (error) {
    if (error instanceof ClientInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[ingest] Unhandled error:", error);
    return NextResponse.json(
      { error: "Document ingestion failed due to a server error." },
      { status: 500 }
    );
  }
}
