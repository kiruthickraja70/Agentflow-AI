# Agentflow AI

**Intelligent Problem Resolution and Multi-Agent Workflow Automation Platform**

![React](https://img.shields.io/badge/Frontend-React%2018%20%2B%20Vite-61DAFB?logo=react&logoColor=white)
![Express](https://img.shields.io/badge/Backend-Node.js%20%2B%20Express-339933?logo=node.js&logoColor=white)
![FastAPI](https://img.shields.io/badge/AI%20Engine-FastAPI%20%2B%20LangGraph-009688?logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-47A248?logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Queue%20%26%20Cache-Redis%20%2B%20BullMQ-DC382D?logo=redis&logoColor=white)
![Qdrant](https://img.shields.io/badge/Vector%20DB-Qdrant-243B53)

---

## Overview & Problem Statement

Modern operational and knowledge work spans multiple tools, unstructured documents, and multi-step troubleshooting tasks that single-prompt chatbots cannot reliably execute. Unconstrained LLM agents also introduce serious risks when given access to external APIs, local commands, or user credentials.

**Agentflow AI** solves this by separating **planning and reasoning** (Python FastAPI + LangGraph) from **credentialed execution, queuing, and security enforcement** (Node.js + Express + Redis/BullMQ + MongoDB). Natural-language requests are analyzed into dependency-aware Directed Acyclic Graph (DAG) execution plans, routed to specialized agents with strict tool allowlists, paused at cryptographic human-in-the-loop approval gates for sensitive actions, and streamed to the UI in real time.

---

## Key Features

- **Multi-Agent Orchestration (LangGraph + DAG Engine):** Converts natural-language problem submissions into structured execution plans (`Understanding` → `Planner` → `Dispatch` → `Execute` → `Validate` → `Recover` → `Report`) with dependency tracking and jittered retries.
- **5 Domain Specialist Agents:**
  - **IT Support Agent:** Diagnoses database connectivity, application errors, system performance, and plans network troubleshooting.
  - **Email Agent:** Searches Gmail, lists Google Calendar events, drafts messages, and gates outbound sends behind approval.
  - **Document Agent:** Answers grounded questions over uploaded files and lists Google Drive documents.
  - **Business Agent:** Analyzes CSV/business datasets, identifies trends/KPIs, and lists/appends Google Sheets.
  - **Career Agent:** Builds structured learning roadmaps and career development plans.
- **Cryptographic Human-in-the-Loop Approval Gate:** Sensitive write tools (`send_email_message`, `append_spreadsheet_row`, `restart_local_service`) pause execution and issue 32-byte random tokens encrypted with AES-256-GCM in Redis (15-minute TTL), bound to SHA-256 `tokenHash` + `paramHash` in MongoDB, and consumed atomically via `GETDEL`.
- **Distributed Job Execution & Recovery:** BullMQ workers backed by Redis handle queued execution jobs, distributed execution leases, startup recovery leader locks, and graceful `SIGINT`/`SIGTERM` shutdown.
- **Hybrid Document Intelligence & RAG:** Extracts text from PDF, DOCX, TXT, CSV, XLSX, and PPTX files, generates 3072-dimensional `gemini-embedding-001` embeddings stored in Qdrant, and combines dense vector search with BM25 + MMR reranking and page/slide/sheet citations.
- **Express-Side Google Workspace Integration:** Uses Google OAuth 2.0 (PKCE + signed state + AES-256-GCM encrypted tokens) inside Express so OAuth tokens are never exposed to FastAPI, LLMs, or the frontend. Live external writes remain disabled by default (`ENABLE_LIVE_EXTERNAL_WRITES=false`).
- **Real-Time Workspace UI:** React 18 SPA with `React.lazy` + `Suspense` route splitting, interactive DAG/workflow views (`@xyflow/react`), and live Socket.IO updates scoped to authenticated user/execution rooms.

---

## Architecture Overview

```mermaid
flowchart LR
    U["User Browser (React 18 + Vite)"] -->|HTTPS / JWT + Socket.IO| API["Express API & Worker (Node.js)"]

    subgraph Data_and_Queue["Persistence, Queue & Security"]
        MDB[("MongoDB Atlas\nUsers, Problems, Plans,\nExecutions, Logs, Integrations")]
        RED[("Redis\nAES-256-GCM Approval Tokens,\nLeases & BullMQ Queue")]
    end

    API <--> MDB
    API <--> RED
    API -->|"Google OAuth 2.0\n(Gmail, Drive, Sheets, Calendar)"| GW["Google Workspace APIs"]

    API -->|"HMAC-SHA256 Signed Requests\n(Timestamp + Nonce)"| AI["FastAPI AI Service (Python 3.11+)"]

    subgraph AI_Engine["LangGraph & Specialist Engine"]
        LG["LangGraph Orchestrator\nUnderstanding -> Planner"]
        EX["DAG Execution Engine\nDispatch, Validate, Recover, Report"]
        SP["Specialist Agents\nIT Support | Email | Document\nBusiness | Career"]
        TR["Allowlisted Tool Registry\n(SSRF & Shell Guard)"]
        LG --> EX --> SP --> TR
    end

    AI --> AI_Engine
    AI_Engine -->|"LLM & Embeddings\n(gemini-3.5-flash-lite / gemini-embedding-001)"| GEM["Google Gemini API"]
    AI_Engine <-->|"Hybrid RAG\n(Vector + BM25 + MMR)"| QDR[("Qdrant Vector DB")]
```

For deeper architectural details, see [ARCHITECTURE.md](./ARCHITECTURE.md) and [docs/architecture.md](./docs/architecture.md).

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend (`client/`)** | React 18, Vite 5, Bootstrap 5, React Bootstrap, React Router DOM 6, `@xyflow/react`, Axios, Socket.IO Client, React Icons |
| **Backend (`server/`)** | Node.js, Express 4, Mongoose 8 (MongoDB Atlas), JWT (`jsonwebtoken`), `bcryptjs`, Helmet, CORS, Express Validator, Multer, Socket.IO 4, Redis (`ioredis`), BullMQ 6 |
| **AI & Data (`ai-service/`)** | Python 3.11+, FastAPI, LangGraph, Google GenAI SDK (`gemini-3.5-flash-lite`, `gemini-embedding-001`), Qdrant, BM25 + MMR hybrid retrieval |
| **Infrastructure** | Docker, Docker Compose, Nginx (client container), Redis 7 (`redis:7-alpine`), Qdrant (`qdrant/qdrant:latest`) |

---

## Project Folder Structure

```text
AgentflowAi/
├── client/                         # React 18 + Vite SPA & Nginx Dockerfile
│   ├── src/
│   │   ├── components/             # UI components (ApprovalModal, ExecutionTimeline, etc.)
│   │   ├── pages/                  # Lazy-loaded route views (Dashboard, ProblemSolver, etc.)
│   │   ├── layouts/                # AppLayout shell
│   │   ├── routes/                 # ProtectedRoute wrapper
│   │   └── services/               # Axios API & Socket.IO clients
│   ├── Dockerfile
│   ├── package.json
│   └── vite.config.js
├── server/                         # Express API, BullMQ worker, MongoDB & Redis layer
│   ├── src/
│   │   ├── config/                 # MongoDB & Redis connections
│   │   ├── controllers/            # Route handlers
│   │   ├── middleware/             # JWT auth, rate limiting, uploads, error handling
│   │   ├── models/                 # Mongoose schemas
│   │   ├── routes/                 # /api/v1/* endpoints + /health and /ready
│   │   ├── services/               # BullMQ queue, approvalTokenStore, controlledWriteService, OAuth
│   │   ├── sockets/                # Authenticated Socket.IO rooms
│   │   ├── tests/                  # Unit, integration, approval, and audit test scripts
│   │   ├── utils/                  # AES-256-GCM crypto & HMAC signer
│   │   └── validators/             # Request validation schemas
│   ├── .env.example
│   ├── Dockerfile
│   └── package.json
├── ai-service/                     # Python FastAPI + LangGraph + RAG engine
│   ├── app/
│   │   ├── agents/
│   │   │   ├── core/               # Understanding, Planner, Dispatch, Execution, Validation, Recovery, Reporting
│   │   │   └── specialists/        # IT Support, Email, Document, Business, Career agents
│   │   ├── api/                    # FastAPI routers & HMAC verification
│   │   ├── config/                 # Pydantic settings
│   │   ├── document_processing/    # Extractor, chunker, Gemini embeddings
│   │   ├── orchestration/          # LangGraph problem workflow & DAG execution engine
│   │   ├── rag/                    # Hybrid retriever & grounded QA service
│   │   ├── schemas/                # Request/response Pydantic models
│   │   ├── tools/                  # Allowlisted ToolRegistry & specialist tools
│   │   └── vector_store/           # Qdrant vector store service
│   ├── tests/                      # Unit, mocked RAG, and live provider tests
│   ├── .env.example
│   ├── Dockerfile
│   └── requirements.txt
├── docs/
│   ├── architecture.md
│   └── screenshots/                # UI screenshot assets & capture guide
├── .env.example                    # Root Docker Compose environment template
├── .env.production.example         # Production environment template
├── docker-compose.yml              # Multi-service orchestration (redis, qdrant, ai-service, server, client)
├── ARCHITECTURE.md
├── CONTRIBUTING.md
├── DEPLOYMENT.md
├── FINAL_AUDIT_REPORT.md
├── SECURITY.md
└── TESTING.md
```

---

## Installation & Environment Setup

### Prerequisites
- **Node.js** 18+ and **npm**
- **Python** 3.11+
- **MongoDB** (Atlas or local instance)
- **Redis** 7+
- **Qdrant** (local binary or Docker container)
- **Docker & Docker Compose** (for containerized deployment)

### Environment Configuration
Copy the example templates and fill in your own values (never commit real `.env` files):

```powershell
copy .env.example .env
copy server\.env.example server\.env
copy ai-service\.env.example ai-service\.env
```

> **Security Note:** Generate strong random values for `JWT_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, and `INTERNAL_API_SECRET` (must match between `server` and `ai-service`). Keep `ENABLE_LIVE_EXTERNAL_WRITES=false` unless you intentionally want to enable controlled external writes.

---

## Local Development Commands (Windows PowerShell)

Start each service in its own terminal after ensuring Redis and Qdrant are running:

1. **Express Backend (`http://localhost:5000`):**
   ```powershell
   cd server
   npm install
   npm run dev
   ```

2. **Python FastAPI AI Service (`http://127.0.0.1:8000`):**
   ```powershell
   cd ai-service
   python -m venv venv
   .\venv\Scripts\python.exe -m pip install -r requirements.txt
   .\venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
   ```

3. **React Vite Frontend (`http://localhost:5173`):**
   ```powershell
   cd client
   npm install
   npm run dev
   ```

---

## Docker Deployment

Validate your Compose configuration and launch all 5 services (`redis`, `qdrant`, `ai-service`, `server`, `client`):

```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --build
```

Verify service readiness:
```powershell
curl -fsS http://localhost:5000/api/v1/ready
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for production hardening, Atlas network policies, and shutdown behavior.

---

## API Documentation

- **FastAPI Interactive OpenAPI Docs:** `http://127.0.0.1:8000/docs` (when `ai-service` is running)
- **Express API Base Path:** `http://localhost:5000/api/v1`
  - **Liveness & Readiness:** `GET /api/v1/health`, `GET /api/v1/ready`
  - **Core Resources:** `/auth`, `/problems`, `/executions`, `/documents`, `/agents`, `/tasks`, `/workflows`, `/notifications`, `/analytics`, `/integrations`

---

## Testing & Verified Results

Full commands and scope are documented in [TESTING.md](./TESTING.md) and [FINAL_AUDIT_REPORT.md](./FINAL_AUDIT_REPORT.md). Summary of verified results from the repository audit:

| Component | Command / Suite | Verified Result |
|---|---|---|
| **Frontend Build** | `npm --prefix client run build` | **PASS** — `vite build` transformed 475 modules (`dist/assets/index-*.js` + lazy chunks) |
| **AI Tool Registry** | `unittest tests/test_tool_registry.py` | **PASS** — 9/9 tests (allowlist, shell/eval block, SSRF & traversal guards) |
| **Execution Engine** | `unittest tests/test_execution_engine.py` | **PASS** — 13/13 tests (DAG dependencies, jittered retries, HMAC-SHA256, approval gates) |
| **Specialist Routing** | `python -m tests.test_specialists_phase5` | **PASS** — IT Support, Email, Document, Business, and Career routing verified |
| **RAG & Extraction** | `test_document_extractor.py`, `test_rag_mocked.py`, `test_rag_live.py` | **PASS** — Hybrid BM25+vector+MMR retrieval, citations, and Gemini fallback verified |
| **Auth & Problems** | `node src/tests/auth.test.js`, `problems.test.js` | **PASS** — 7/7 auth tests and 5/5 problem lifecycle tests |
| **Approval Gate** | `node src/tests/approval.test.js` | **PASS** — 17/17 tests (AES-256-GCM Redis TTL, SHA-256 hash binding, replay/tamper blocks) |
| **Workflows & Agents** | `node src/tests/phase6.test.js`, `agents.test.js` | **PASS** — Conditional workflows, regression fixes, mocked Google Workspace & specialists |
| **Docker Config** | `docker compose config --quiet` | **PASS** — Compose schema valid (`docker compose build` noted as blocked locally by network/disk constraints in audit) |

---

## Security & Configuration Notes

- **No Secrets in Git:** All `.env` files are excluded via [`.gitignore`](./.gitignore).
- **Ownership Isolation:** All user resources enforce `userId` ownership scoping; cross-user lookups return `404`.
- **Safe Defaults:** `ENABLE_LIVE_EXTERNAL_WRITES` defaults to `false`; external writes require explicit configuration plus a valid, unconsumed single-use approval token.
- **Known Limitations:** See [SECURITY.md](./SECURITY.md) for current dependency audit notes and multi-replica Socket.IO scaling requirements (`@socket.io/redis-adapter`).

---

## Screenshots

| View | Preview | Route & Description |
|---|---|---|
| **Sign In Console** | ![Sign In Console](./docs/screenshots/login.webp) | `/login` — JWT authentication screen for the Agentflow AI console |
| **Operations Dashboard** | ![Operations Dashboard](./docs/screenshots/dashboard.webp) | `/dashboard` — Live task metrics, execution success rate, specialist agent activity, and recent runs |
| **Visual Workflow Builder** | ![Visual Workflow Builder](./docs/screenshots/workflow-builder.webp) | `/workflows` — Multi-agent DAG builder with templates, dependencies, conditional execution, and human approval gates |
| **Execution History & Monitor** | ![Execution History](./docs/screenshots/execution-history.webp) | `/executions` — Searchable execution monitor with status filters, step progress, and run inspection |
| **Document Intelligence & RAG** | ![Document Intelligence](./docs/screenshots/document-intelligence.webp) | `/documents` — Multi-format upload, grounded RAG Q&A Assistant, and Qdrant semantic vector search |
| **External Integrations** | ![External Integrations](./docs/screenshots/integrations.webp) | `/integrations` — Google Workspace OAuth 2.0 + PKCE connections (Gmail, Drive, Sheets, Calendar) and webhooks |

---

## Future Enhancements

- Add `@socket.io/redis-adapter` to support horizontally scaled multi-replica Express instances.
- Expand automated Playwright/Cypress E2E browser UI test coverage.
- Upgrade remaining transitive frontend dependencies flagged by `npm audit --omit=dev`.
- Add role-based team workspaces and shared workflow templates.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

---

## Contact & Repository

- **Repository:** https://github.com/kiruthickraja70/Agentflow-AI
- **Maintainer:** [@kiruthickraja70](https://github.com/kiruthickraja70)
