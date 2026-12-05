# Agentflow AI — System Architecture

Agentflow AI separates **untrusted LLM reasoning and planning** (Python FastAPI + LangGraph) from **credentialed execution, persistence, queuing, and approval enforcement** (Node.js + Express + Redis + MongoDB).

## End-to-End Architecture

```mermaid
flowchart LR
    U["React 18 SPA (client/)"] -->|JWT + Socket.IO| API["Express API & Worker (server/)"]
    API <--> MDB[("MongoDB Atlas\nUsers, Problems, Plans, Executions, Logs")]
    API <--> RED[("Redis\nAES-256-GCM Tokens, Leases, BullMQ")]
    API -->|"OAuth 2.0 (Read-Only / Controlled Write)"| GW["Google Workspace\n(Gmail, Drive, Sheets, Calendar)"]
    API -->|"HMAC-SHA256 + Nonce + Timestamp"| AI["FastAPI AI Service (ai-service/)"]
    AI --> LG["LangGraph + DAG Execution Engine"]
    LG --> SP["5 Specialist Agents\n(IT Support, Email, Document, Business, Career)"]
    SP --> TR["Allowlisted ToolRegistry"]
    AI --> GEM["Gemini API\n(gemini-3.5-flash-lite / gemini-embedding-001)"]
    AI <--> QDR[("Qdrant Vector DB\n3072-dim Hybrid RAG")]
```

## Core Layers

### 1. Frontend (`client/`)
- **Framework:** React 18 + Vite 5 + Bootstrap 5 / React Bootstrap.
- **Routing:** `React.lazy` + `Suspense` route-level code splitting for `/`, `/login`, `/register`, `/dashboard`, `/solve`, `/executions`, `/executions/:id`, `/agents`, `/workflows`, `/documents`, `/tasks`, `/integrations`, `/analytics`, and `/settings`.
- **Visualization & Real-Time:** `@xyflow/react` for workflow/DAG visualization and `socket.io-client` for live execution and approval notifications.

### 2. Backend API & Distributed Worker (`server/`)
- **API Surface:** Versioned `/api/v1/*` routes (`/auth`, `/problems`, `/executions`, `/documents`, `/agents`, `/tasks`, `/workflows`, `/notifications`, `/analytics`, `/integrations`), plus `GET /api/v1/health` (liveness) and `GET /api/v1/ready` (readiness checking MongoDB, Redis, and AI Service).
- **Persistence (MongoDB / Mongoose):** `User`, `Problem`, `ExecutionPlan`, `Execution`, `ExecutionLog`, `Document`, `DocumentChat`, `Task`, `Workflow`, `Notification`, `Integration`, and `IntegrationApproval`.
- **Redis & BullMQ (`server/src/config/redis.js`, `approvalTokenStore.js`, `executionQueue.js`):**
  - AES-256-GCM encrypted single-use approval tokens with 15-minute `PX` TTL and atomic `GETDEL` consumption.
  - BullMQ `agentflow-executions` queue with distributed execution leases, startup recovery leader locks, and graceful `SIGINT`/`SIGTERM` shutdown.
- **Google Workspace Fulfillment:** Read-only Gmail, Drive, Sheets, and Calendar requests execute directly inside Express using per-user encrypted OAuth tokens so credentials never leave the Node boundary.

### 3. FastAPI + LangGraph AI Service (`ai-service/`)
- **Security Boundary:** Protected by inter-service HMAC-SHA256 verification (`x-internal-timestamp`, `x-internal-nonce`, `x-internal-signature`).
- **Orchestration Lifecycle:** `UnderstandingAgent` → `PlannerAgent` (via LangGraph `StateGraph`) → `DispatchAgent` → `ExecutionAgent` → `ValidationAgent` → `RecoveryAgent` → `ReportingAgent`.
- **Specialist Agents:** `IT Support Agent`, `Email Agent`, `Document Agent`, `Business Agent`, and `Career Agent`.
- **Allowlisted Tool Registry:** Rejects unregistered tools, shell/eval execution, path traversal, and SSRF targets (`169.254.169.254`, private IPv4/IPv6 ranges).

## Document Intelligence & RAG Pipeline

```text
UPLOAD -> EXTRACT (PDF, DOCX, TXT, CSV, XLSX, PPTX) -> CLEAN -> CHUNK
  -> EMBED (gemini-embedding-001, 3072 dims) -> STORE (Qdrant)
  -> RETRIEVE (Vector + BM25 Hybrid) -> RERANK (MMR)
  -> GENERATE (gemini-3.5-flash-lite with 3-attempt retry + backoff)
  -> CITE (page/slide/sheet citations + grounded fallback)
```
