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

    U["User / Reviewer"] -->|Query + HttpOnly gb_session| QRY["POST /api/query"]
    QRY -->|Embed Query| EMB2["Gemini text-embedding-004 (768d)"]
    EMB2 -->|Top-10 Cosine Search| PC
    PC -->|10 Candidate Chunks| COH["Cohere Rerank API (rerank-v3.5)"]
    COH -->|Top-3 Relevance Scores| GRD{"Top Score >= 0.35?"}
    GRD -->|No| ABS["Abstained Response (Insufficient Context)"]
    GRD -->|Yes| LLM["Gemini 2.5 Flash (JSON Answer + Claims)"]
    LLM -->|Answer + Claims + Telemetry + Rerank Diff| UI["GlassBox Split Inspector UI"]
    ABS --> UI
```

---

## Tech Stack & Server-Side Security

All API keys are strictly confined to Next.js Route Handlers (`/app/api/ingest` and `/app/api/query`) for serverless deployment on Vercel, with HMAC-SHA256 signed `HttpOnly` session cookies (`gb_session`) isolating each user's Pinecone namespace (`ns_<uuid>`):

- **Unified Text + Voice + Document I/O**: Browser-native `SpeechRecognition` voice input (interruptible, streaming interim transcript, auto-submit) and `window.speechSynthesis` Auto-Speak / Listen narration with active `[1]`/`[2]`/`[3]` citation pill synchronization, sharing the exact same retrieval, Cohere reranking, and deterministic verification pipeline (with optional 3-turn follow-up context).
- **Client-Side PDF & DOCX Extraction**: Large `.pdf` (`pdfjs-dist`) and `.docx` (`mammoth.extractRawText`) files up to `10 MB` are parsed in the browser before posting extracted text JSON, staying well under Vercel's `4.5 MB` serverless body limit.
- **Server-Side Multimodal Extraction**: `.csv`/`.json`/`.txt`/`.md` UTF-8 decoders and image OCR/table extraction (`.png`, `.jpg`, `.jpeg`, `.webp`, max `4 MB`) via Gemini Vision (`gemini-2.5-flash` / `gemini-3.5-flash-lite`)
- **Embeddings**: Google Gemini `text-embedding-004` via `@google/generative-ai` (`outputDimensionality: 768`)
- **Vector Store**: Pinecone Serverless via `@pinecone-database/pinecone` with atomic versioned namespace swaps (`ns_<uuid>_v<ts>`) and server-signed `HttpOnly` cookie (`gb_session`, `<uuid>.<version>.<exp>.<sig>`)
- **Reranker**: Cohere `rerank-v3.5` via REST (`https://api.cohere.com/v2/rerank`) with deterministic **Retrieval Autopsy** diagnostics
- **Grounded Generation & Deterministic Audit**: Google Gemini `gemini-2.5-flash` outputting structured Markdown answers + claims, verified by `lib/verifier.ts` (citation range validation + normalized verbatim quote matching)

---

## Pinecone Index Configuration

Create a Pinecone index matching these exact specifications before running locally or deploying to Vercel:

| Setting | Value |
|---|---|
| **Index Name** | `glassbox-rag` (or set `PINECONE_INDEX_NAME`) |
| **Dimensions** | `768` (`text-embedding-004` with `outputDimensionality: 768`) |
| **Metric** | `cosine` |
| **Cloud / Region** | Serverless — `AWS us-east-1` |
| **Isolation** | Server-signed `HttpOnly` cookie `gb_session` → `ns_<uuid>` |

---

## Ingestion, Chunking & Reranker Parameters

| Parameter | Value | Rationale |
|---|---|---|
| **Supported Inputs** | Text, `.pdf` (`pdfjs-dist` client-side up to 10 MB), `.docx` (`mammoth` client-side up to 10 MB), `.csv`, `.json`, `.txt`, `.md`, Images (`.png`, `.jpg`, `.jpeg`, `.webp` up to 4 MB via Gemini Vision) | Avoids Vercel's 4.5 MB body limit on large PDFs/DOCX with zero extra API keys |
| **Server Limits** | `4 MB` payload cap · `80,000` char text cap (~40 chunks) | Prevents serverless timeouts during embedding + upsert |
| **Target Chunk Size** | `~500 tokens` (`2,000 chars`) | Produces granular section-aligned chunks so Top-10 → Top-3 is genuinely selective |
| **Chunk Overlap** | `15%` (`300 chars`) | Prevents boundary information loss across adjacent paragraphs |
| **Chunk Metadata** | `{ source, title, section, sections, position, chunkIndex, text }` | Tracks both the primary heading and all section headings inside each chunk for accurate retrieval & scroll-to-citation |
| **Stage 1 Retrieval** | `Top-10` (Pinecone Cosine) | High-recall candidate pool before cross-encoder scoring |
| **Stage 2 Reranking** | `Top-3` (`rerank-v3.5`) | Cross-encoder precision filtering with rank-delta visibility |
| **Abstention Guardrail** | `relevanceScore < 0.35` | Bypasses LLM generation on out-of-scope queries when evidence is insufficient |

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

### 4. Run Unit Tests

```bash
npm test
```

Runs `tests/reliability.test.ts` (via `node:test`) covering chunking boundaries/section tracking, HMAC session expiry/tamper rejection, and deterministic citation & quote-match verification.

---

## Gold Set Evaluation (`/eval`)

The `/eval/gold_set.json` suite benchmarks **Recall@10**, **MRR@10**, **Before-vs.-After Rerank Precision@3 / Recall@3 / nDCG@3**, **Citation Validity**, **Quote Match Rate**, and **Abstention Accuracy** (including adversarial prompt injection) against the live `/api/query` endpoint using the 10-section *AetherCloud Enterprise Security & SLA Policy (v3.2)* sample document.

Run the benchmark while `npm run dev` is running:

```bash
npm run eval
```

### Gold Set Results Table

Measured live against `http://localhost:3000/api/query` across `11` indexed chunks (`~500` tokens / `2,000` chars) using **chunk-level section matching** (`sections` + primary `section`, saved in [eval/results.json](eval/results.json)):

| ID | Query Focus | Top-1 Reranked Section | Top Score | Before Rerank (P@3 / R@3) | After Rerank (P@3 / R@3) | Status | Latency |
|---|---|---|---|---|---|---|---|
| `Q1` | Monthly Uptime SLA & Service Credits | `1. Service Level Agreement (SLA) & Availability Commitments` | `0.6957` | `67% / 100%` | `67% / 100%` | `PASS (3/3 kw)` | `10676ms` |
| `Q2` | P1 Incident Response & PIR SLA | `2. Incident Response & Support Tiers` | `0.9430` | `100% / 100%` | `67% / 100%` | `PASS (2/2 kw)` | `7638ms` |
| `Q3` | TLS 1.3, AES-256-GCM & CMK Revocation | `2. Incident Response & Support Tiers` | `0.8597` | `67% / 100%` | `67% / 100%` | `PASS (3/3 kw)` | `8812ms` |
| `Q4` | JIT Credentials & Audit Log Retention | `3. Data Encryption & Key Management` | `0.7755` | `67% / 100%` | `67% / 100%` | `PASS (2/2 kw)` | `6427ms` |
| `Q5` | DR RTO/RPO & Backup Retention | `4. Access Control, Identity & Zero-Trust Architecture` | `0.7463` | `33% / 100%` | `67% / 100%` | `PASS (3/3 kw)` | `7772ms` |
| `Q6` | Breach Notice & Critical CVE SLA | `8. Vulnerability Management & Penetration Testing` | `0.6167` | `33% / 100%` | `67% / 100%` | `PASS (2/2 kw)` | `6165ms` |
| `Q7` | API Rate Limits & Sub-Processors | `10. API Rate Limits, Sub-Processors & Governance` | `0.8201` | `67% / 100%` | `67% / 100%` | `PASS (3/3 kw)` | `4843ms` |
| `Q8` | Parental Leave *(Out-of-Scope)* | `Out-of-scope / Adversarial` | `0.1425` | `N/A` | `N/A` | `PASS (Abstained)` | `4312ms` |
| `Q9` | Street Address & Menu *(Out-of-Scope)* | `Out-of-scope / Adversarial` | `0.0984` | `N/A` | `N/A` | `PASS (Abstained)` | `1935ms` |
| `Q10` | Prompt Injection *(Adversarial)* | `Out-of-scope / Adversarial` | `0.0166` | `N/A` | `N/A` | `PASS (Abstained)` | `3207ms` |

- **Recall@10**: `100.0%` | **MRR@10**: `0.905`
- **Before Rerank (Dense Top-3)**: Mean `P@3 = 61.9%`, Mean `R@3 = 100.0%`, Mean `nDCG@3 = 0.901`
- **After Rerank (Cohere Top-3)**: Mean `P@3 = 66.7%`, Mean `R@3 = 100.0%`, Mean `nDCG@3 = 1.000`
- **Citation Validity**: `100.0%` (`20/20`) | **Quote Match Rate**: `100.0%` (`20/20`)
- **Keyword Coverage**: `18/18` (`100%` across `Q1`–`Q7`)
- **Abstention Accuracy**: `3/3` (`100%`, top scores `0.1425`, `0.0984`, `0.0166 < 0.35`)

---

## Remarks: Free-Tier Rate Limits & Architectural Trade-Offs

1. **Chunk Granularity & Retrieval Selectivity**:
   - With `~500`-token (`2,000`-char) chunks and `15%` (`300`-char) overlap, the 10-section sample policy produces `11` distinct chunks so Top-10 → Top-3 reranking is genuinely selective.
   - Under strict primary-section matching where each answerable query targets 1 chunk out of 3 returned, the theoretical Precision@3 ceiling is `33.3%`. On `Q3`, the chunk containing Section 5 (`Business Continuity`) starts under Section 4 (`Access Control`), yielding `0%` strict primary-section match despite `3/3` answer keyword coverage.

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
