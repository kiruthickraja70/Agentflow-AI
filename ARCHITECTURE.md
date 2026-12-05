# Agentflow AI — Architecture

## High-Level Components
1. **React 18 SPA (`client/`)**: Route-split via `React.lazy` and `Suspense`, authenticating via JWT Bearer tokens and subscribing to real-time execution/approval events over Socket.IO.
2. **Express API & Worker (`server/`)**:
   - Exposes versioned `/api/v1/*` endpoints, `/api/v1/health` (liveness), and `/api/v1/ready` (readiness).
   - Persists `User`, `Problem`, `ExecutionPlan`, `Execution`, `ExecutionLog`, `Document`, `Task`, `Workflow`, `Notification`, and `Integration` in MongoDB.
   - Uses Redis (`server/src/config/redis.js`) for AES-256-GCM encrypted single-use approval tokens (`approvalTokenStore.js`), distributed execution leases (`executionQueue.js`), startup recovery leader locks, and BullMQ job queuing.
   - Executes read-only Google Workspace operations (Gmail, Drive, Sheets, Calendar) directly in Express using per-user encrypted OAuth tokens so tokens never reach FastAPI or LLMs.
3. **FastAPI + LangGraph AI Service (`ai-service/`)**:
   - Protected by inter-service HMAC-SHA256 (`x-internal-timestamp`, `x-internal-nonce`, `x-internal-signature`).
   - Lifecycle: `UNDERSTAND` -> `PLAN` -> `RESEARCH` -> `EXECUTE` -> `VALIDATE` -> `RECOVER` -> `REPORT`.
   - **Specialist Agents**: `IT Support Agent`, `Email Agent`, `Document Agent`, `Business Agent`, `Career Agent`.
   - **Allowlisted Tool Registry**: Strictly rejects unregistered tools, shell/eval commands, and SSRF targets.

## Document Intelligence & RAG Pipeline
`UPLOAD -> EXTRACT (PDF/DOCX/TXT/CSV/XLSX/PPTX) -> CLEAN -> CHUNK -> EMBED (gemini-embedding-001, 3072d) -> STORE (Qdrant) -> RETRIEVE (Vector + BM25 Hybrid) -> RERANK (MMR) -> GENERATE (gemini-3.5-flash-lite with 3-attempt retry + backoff) -> CITE (page/slide/sheet citations + grounded fallback)`.
