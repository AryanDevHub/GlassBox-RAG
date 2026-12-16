# GlassBox RAG — Transparent Retrieval & Rerank Workspace

> **[Live Demo](https://glass-box-rag-h7gi.vercel.app/)** | **[Candidate Resume](https://drive.google.com/file/d/1OmEeBEuXFYH4TQAnum3VKCaaXTZeRZZl/view?usp=sharing)**

GlassBox RAG is an inspectable Retrieval-Augmented Generation web app built with Next.js App Router, TypeScript, and Tailwind CSS. Rather than hiding retrieval behind a single chat response, it exposes every pipeline stage: section-aware chunking, hybrid Pinecone + BM25 search, Cohere reranking with rank deltas, deterministic quote verification, abstention guardrails, and per-query latency and cost telemetry.

## System Architecture

```mermaid
flowchart LR
    U[User] -->|Docs / Images / Text| I[POST /api/ingest]
    I -->|Parse & Chunk ~500 tok| E1[Gemini Embeddings 768d]
    E1 -->|Versioned Upsert| P[(Pinecone Cosine Index)]
    U -->|Query + Signed Cookie| Q[POST /api/query]
    Q -->|Adaptive Planner| H[Hybrid Dense + BM25 RRF]
    H -->|Top-15 Candidates| R[Cohere rerank-v3.5]
    R -->|Top-5 & Score Check| G{Score >= 0.15?}
    G -->|No| A[Abstained + Doc Discovery]
    G -->|Yes| L[Gemini 2.5 Flash + Audit]
    L --> UI[Split Inspector UI]
```

## Vector Index & Pipeline Settings

- **Vector Store:** Pinecone Serverless (`glassbox-rag`, `768` dimensions, `cosine` metric, `us-east-1`), isolated per user via HMAC-SHA256 signed `HttpOnly` session cookies (`ns_<uuid>_v<ts>`).
- **Chunking Strategy:** Recursive boundary splitting at ~500 tokens (`2,000` chars) with 15% overlap (`300` chars) and metadata tracking (`source`, `title`, `section`, `sections`, `position`, `chunkIndex`).
- **Ingestion Formats:** Client-side PDF (`pdfjs-dist`) and DOCX (`mammoth`) extraction up to 10 MB; server-side CSV, JSON, Markdown, TXT, and image OCR via Gemini Vision up to 4 MB.
- **Hybrid Retrieval & Reranking:** Combines batched Gemini embeddings (768d) and cached Okapi BM25 via Reciprocal Rank Fusion (Top-15), followed by Cohere `rerank-v3.5` (Top-5) and adjacent-chunk context expansion.
- **Guardrails & Grounding:** Abstains when top relevance falls below `0.15` (with `0.35` high-confidence threshold), strips prompt injections inside documents, and audits every inline citation (`[1]`, `[2]`, `[3]`) against verbatim source quotes.

## Quick Start

1. **Install packages:** `npm install`
2. **Configure environment:** Copy `.env.example` to `.env.local` and set `GEMINI_API_KEYS` (comma-separated for automatic 429 rotation), `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, and `COHERE_API_KEY`.
3. **Start dev server:** `npm run dev` and open `http://localhost:3000`.
4. **Run checks & eval:** Run `npm test` for unit tests or `npm run eval` (while dev server runs) to execute the 10-case gold-set benchmark.

## Gold Set Evaluation (`/eval`)

Benchmarked against the bundled 10-section enterprise policy (`eval/gold_set.json`, results saved in `eval/results.json`):

- **Retrieval Quality:** 100.0% Recall@10 and 0.905 MRR@10 across 7 answerable queries.
- **Reranker Impact (Top-3):** Improved mean Precision@3 from 61.9% to 66.7% and nDCG@3 from 0.901 to 1.000 at 100% Recall@3.
- **Grounding & Safety:** 100% citation validity (`20/20`), 100% verbatim quote match (`20/20`), `18/18` keyword hits, and `3/3` abstentions on out-of-scope and prompt-injection tests.

## Remarks & Next Steps

- **Free-Tier Quotas & Resilience:** Free-tier Gemini keys enforce strict RPM/TPM caps; `/api/ingest` batches uploads into 25,000-char chunks with cooldown retries, and `lib/clients.ts` automatically rotates across multiple `GEMINI_API_KEYS` on `429` errors.
- **Architectural Trade-Offs:** Per-session Pinecone namespaces ensure zero cross-user data leakage without user login, at the cost of re-indexing per browser session. Browser-native `SpeechRecognition` and `speechSynthesis` keep voice I/O zero-cost, though voice availability varies across Chromium browsers.
- **What I'd Do Next:** Persist multi-key rotation state in Redis/Upstash across serverless cold starts, add streaming token responses for lower perceived latency, and support cross-document filtering tags.
