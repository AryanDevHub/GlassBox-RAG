import { NextRequest, NextResponse } from "next/server";
import { chunkDocument } from "@/lib/chunker";
import { embedText768, getPineconeIndex } from "@/lib/clients";
import type { IngestResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMBED_CONCURRENCY = 5;
const UPSERT_BATCH_SIZE = 50;

function sanitizeNamespace(ns?: string | null): string {
  const cleaned = (ns ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "-");
  return cleaned || `doc-${Date.now()}`;
}

export async function POST(req: NextRequest) {
  const startedAt = performance.now();

  try {
    let text = "";
    let title = "Untitled Document";
    let source = "pasted-text.txt";
    let namespace = "";

    const contentType = req.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const rawText = formData.get("text");
      const formTitle = formData.get("title");
      const formNs = formData.get("namespace");

      if (typeof formNs === "string") namespace = formNs;
      if (typeof formTitle === "string" && formTitle.trim()) {
        title = formTitle.trim();
      }

      if (file instanceof File) {
        const lowerName = file.name.toLowerCase();
        if (!lowerName.endsWith(".txt") && !lowerName.endsWith(".md")) {
          return NextResponse.json(
            { error: "Only .txt and .md files are supported." },
            { status: 400 }
          );
        }
        text = await file.text();
        source = file.name;
        if (!formTitle) {
          title = file.name.replace(/\.(txt|md)$/i, "");
        }
      } else if (typeof rawText === "string") {
        text = rawText;
      }
    } else {
      const body = (await req.json()) as {
        text?: string;
        title?: string;
        source?: string;
        namespace?: string;
      };
      text = body.text ?? "";
      if (body.title?.trim()) title = body.title.trim();
      if (body.source?.trim()) source = body.source.trim();
      if (body.namespace) namespace = body.namespace;
    }

    if (!text.trim()) {
      return NextResponse.json(
        { error: "Document text is empty. Paste text or upload a .txt/.md file." },
        { status: 400 }
      );
    }

    const activeNamespace = sanitizeNamespace(namespace);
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
    } catch {
      // Ignore if namespace does not exist yet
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

    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to ingest document.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
