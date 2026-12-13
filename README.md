# GlassBox RAG — Human-Centered Retrieval & Rerank Inspector

> **[Resume Link](#)** | **[Live Demo URL](#)**

**GlassBox RAG** is a production-minded, transparent "Mini RAG" web application built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, and **Lucide Icons**. Instead of treating retrieval as an opaque black box, GlassBox exposes every stage of the pipeline—chunking boundaries, Pinecone Top-10 cosine retrieval, Cohere `rerank-v3.5` Top-3 promotion/demotion deltas, no-answer abstention guardrails, clickable inline citations, and per-stage latency/cost telemetry.

---

## Architecture Diagram

```mermaid
flowchart LR
    U["User / Reviewer"] -->|Text, .pdf/.docx/.csv/.json/.txt/.md, or Images| ING["POST /api/ingest"]
    ING -->|unpdf / mammoth / Gemini Vision OCR -> Chunker| EMB1["Gemini text-embedding-004 (768d)"]
    EMB1 -->|Batch Upsert + Metadata| PC[("Pinecone Vector Index (Cosine, 768d)")]

    U -->|Query + Session Namespace| QRY["POST /api/query"]
    QRY -->|Embed Query| EMB2["Gemini text-embedding-004 (768d)"]
    EMB2 -->|Top-10 Cosine Search| PC
    PC -->|10 Candidate Chunks| COH["Cohere Rerank API (rerank-v3.5)"]
    COH -->|Top-3 Relevance Scores| GRD{"Top Score >= 0.35?"}
    GRD -->|No| ABS["Abstained Response (Zero Hallucination)"]
    GRD -->|Yes| LLM["Gemini 2.5 Flash (Strict [1][2][3] Citations)"]
    LLM -->|Answer + Telemetry + Rerank Diff| UI["GlassBox Split Inspector UI"]
    ABS --> UI
```

---

## Tech Stack & Server-Side Security

All API keys are strictly confined to Next.js Route Handlers (`/app/api/ingest` and `/app/api/query`) for zero-cold-start serverless deployment on Vercel:

- **Multimodal Extraction**: `.pdf` via `unpdf`, `.docx` via `mammoth`, `.csv`/`.json`/`.txt`/`.md` UTF-8 decoders, and image OCR/table extraction (`.png`, `.jpg`, `.jpeg`, `.webp`) via Gemini Vision (`gemini-2.5-flash` / `gemini-3.5-flash-lite`)
- **Embeddings**: Google Gemini `text-embedding-004` via `@google/generative-ai` (`outputDimensionality: 768`)
- **Vector Store**: Pinecone Serverless via `@pinecone-database/pinecone` with per-session **namespace isolation**
- **Reranker**: Cohere `rerank-v3.5` via REST (`https://api.cohere.com/v2/rerank`)
- **Grounded Generation**: Google Gemini `gemini-2.5-flash`

---

## Pinecone Index Configuration

Create a Pinecone index matching these exact specifications before running locally or deploying to Vercel:

| Setting | Value |
|---|---|
| **Index Name** | `glassbox-rag` (or set `PINECONE_INDEX_NAME`) |
| **Dimensions** | `768` (`text-embedding-004` with `outputDimensionality: 768`) |
| **Metric** | `cosine` |
| **Cloud / Region** | Serverless — `AWS us-east-1` |
| **Isolation** | Per-session `namespace` (`session-<id>`) |

---

## Ingestion, Chunking & Reranker Parameters

| Parameter | Value | Rationale |
|---|---|---|
| **Supported Inputs** | Text, `.pdf` (`unpdf`), `.docx` (`mammoth`), `.csv`, `.json`, `.txt`, `.md`, Images (`.png`, `.jpg`, `.jpeg`, `.webp` via Gemini Vision) | Single-endpoint multimodal ingestion with zero extra API keys |
| **Target Chunk Size** | `~1,000 tokens` (`3,800 chars`) | Balances semantic completeness with focused embedding density |
| **Chunk Overlap** | `15%` (`570 chars`) | Prevents boundary information loss across adjacent paragraphs |
| **Chunk Metadata** | `{ source, title, section, sections, position, chunkIndex, text }` | Tracks both the primary heading and all section headings inside each chunk for accurate retrieval & scroll-to-citation |
| **Stage 1 Retrieval** | `Top-10` (Pinecone Cosine) | High-recall candidate pool before cross-encoder scoring |
| **Stage 2 Reranking** | `Top-3` (`rerank-v3.5`) | Cross-encoder precision filtering with rank-delta visibility |
| **Abstention Guardrail** | `relevanceScore < 0.35` | Bypasses LLM generation on out-of-scope queries to prevent hallucination |

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and supply your server-side API keys:

```bash
cp .env.example .env.local
```

```env
GEMINI_API_KEY=your_gemini_api_key_here
PINECONE_API_KEY=your_pinecone_api_key_here
PINECONE_INDEX_NAME=glassbox-rag
COHERE_API_KEY=your_cohere_api_key_here
```

### 3. Run Locally

```bash
npm run dev
```

Open `http://localhost:3000`, click **Load Sample Doc**, click **Index Document**, and test both the in-scope questions and the out-of-scope abstention test.

---

## Gold Set Evaluation (`/eval`)

The `/eval/gold_set.json` suite benchmarks **Precision@3**, **Recall@3**, and **Abstention Accuracy** against the live `/api/query` endpoint using the built-in *AetherCloud Enterprise Security & SLA Policy (v3.2)* sample document.

Run the benchmark while `npm run dev` is running:

```bash
npm run eval
```

### Gold Set Results Table

Measured live against `http://localhost:3000/api/query` (saved in [eval/results.json](eval/results.json)):

| ID | Query Focus | Top-1 Reranked Section | Top Score | Precision@3 | Recall@3 | Status | Latency |
|---|---|---|---|---|---|---|---|
| `Q1` | Monthly Uptime SLA & Service Credits | `AetherCloud Enterprise Security, Compliance & SLA Policy (v3.2)` | `0.7813` | `33%` | `100%` | `PASS (3/3 kw)` | `8719ms` |
| `Q2` | TLS 1.3, AES-256-GCM & CMK Revocation | `AetherCloud Enterprise Security, Compliance & SLA Policy (v3.2)` | `0.8591` | `67%` | `100%` | `PASS (3/3 kw)` | `5860ms` |
| `Q3` | DR RTO/RPO & Backup Retention | `3. Data Encryption & Key Management` | `0.6139` | `33%` | `100%` | `PASS (3/3 kw)` | `2805ms` |
| `Q4` | Breach Notification & Critical CVE SLA | `6. Compliance, Certifications & Privacy` | `0.9243` | `33%` | `100%` | `PASS (2/2 kw)` | `5761ms` |
| `Q5` | Parental Leave & Wellness Stipend *(Out-of-Scope)* | `Out-of-scope (Abstain)` | `0.2075` | `N/A` | `N/A` | `PASS (Abstained)` | `5991ms` |

- **Mean Precision@3 (answerable)**: `41.7%`
- **Mean Recall@3 (answerable)**: `100.0%`
- **Abstention Accuracy**: `1/1` (`100%`, top score `0.2075 < 0.35`)
- **Keyword Coverage**: `11/11` (`100%` across `Q1`–`Q4`)

---

## Remarks: Free-Tier Rate Limits & Architectural Trade-Offs

1. **Multi-Section Chunking Trade-Off**:
   - With `~1,000`-token (`3,800`-char) chunks and `15%` (`570`-char) overlap, a `~1,500`-word document produces `3` chunks where each chunk spans multiple policy sections.
   - Tracking `sections: string[]` alongside the primary `section` ensures evaluation and inspection capture every heading contained in a chunk; for a 3-chunk corpus, Top-3 reranking yields `100.0%` Recall@3 and `41.7%` Precision@3 (since all 3 chunks are returned in Top-3 while 1–2 contain the target section).

2. **Gemini Model Fallback**:
   - `lib/clients.ts` targets `text-embedding-004` (`outputDimensionality: 768`) with an automatic fallback to `gemini-embedding-001` (`768` dims) if `text-embedding-004` is unavailable on newer Google AI Studio keys.
   - `app/api/query/route.ts` targets `gemini-2.5-flash` with an automatic fallback to `gemini-3.5-flash-lite` if `gemini-2.5-flash` returns `404 Not Found` for new API keys.

3. **Free-Tier Rate Limits**:
   - **Gemini API Free Tier**: Enforces per-minute request (RPM) and token (TPM) quotas; `/api/ingest` bounds concurrent embedding calls to batches of `5` to avoid burst throttling.
   - **Cohere Trial Key**: Limited to 10–40 requests/minute depending on tier; sufficient for interactive single-user inspection and the 5-query `/eval/run_eval.ts` suite.
   - **Pinecone Serverless Starter**: Upserts and queries are fast (<100ms), though newly created namespaces may exhibit ~1–2s eventual consistency immediately after the first upsert.

4. **Browser-Native TTS Accessibility & Other Trade-Offs**:
   - **Browser-Native "Read Aloud" (`window.speechSynthesis`)**: `components/AnswerRenderer.tsx` provides a zero-dependency **Listen / Stop** toggle (`Volume2` / `Square` icons) that strips `[1]`/`[2]`/`[3]` citation markers and Markdown syntax for natural narration, gracefully hides when unsupported, and auto-cancels on unmount or new answers.
   - **No-Answer Guardrail (`0.35` threshold)**: Prioritizes precision and zero-hallucination over recall on ambiguous queries.
   - **Session Namespace Isolation vs. Global Corpus**: Isolating each browser session into its own Pinecone namespace keeps demos multi-tenant safe without requiring user auth, at the cost of re-indexing per session.
   - **Client-Side Chunk Mirroring**: Returning the chunk array from `/api/ingest` allows the Source Inspector List to render immediately with zero extra Pinecone `fetch` round-trips.
