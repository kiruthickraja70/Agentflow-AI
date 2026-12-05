# Agentflow AI — Intelligent Problem Resolution Platform

Agentflow AI is a multi-agent problem resolution platform that transforms natural-language requests into structured DAG execution plans, coordinates 5 specialist agents, enforces cryptographic human-in-the-loop approvals for sensitive actions, validates outputs, recovers from transient failures, and generates grounded reports.

## Technology Stack
- **Frontend (`client/`)**: React 18, Vite, Bootstrap 5, React Bootstrap, React Router DOM, `@xyflow/react`, Socket.IO Client (with `React.lazy` + `Suspense` route splitting).
- **Backend (`server/`)**: Node.js, Express.js, MongoDB Atlas / Mongoose, JWT, bcryptjs, Helmet, CORS, Socket.IO, Redis (`ioredis`), BullMQ.
- **AI Service (`ai-service/`)**: Python 3.11+, FastAPI, LangGraph, Google GenAI SDK (`gemini-3.5-flash-lite`, `gemini-embedding-001` 3072-dim), Qdrant, BM25 + MMR hybrid retrieval.

## Folder Structure
- `client/` — React 18 SPA & Nginx production Dockerfile
- `server/` — Express API, BullMQ worker/leases, Redis encrypted approval token store, MongoDB models, Google OAuth & read-only integrations
- `ai-service/` — FastAPI engine, LangGraph orchestration, specialist agents, allowlisted tool registry, document extraction & RAG pipeline
- `DEPLOYMENT.md` — Docker Compose, health/readiness probes, and production deployment guide
- `ARCHITECTURE.md` — System, AI orchestration, and RAG architecture
- `TESTING.md` — Automated unit, integration, live-provider, and E2E test instructions
- `SECURITY.md` — Security controls, approval gate design, and known limitations

## Local Startup (Windows PowerShell)

1. **Configure Environment Files** (copy `.env.example` -> `.env` in `server/`, `ai-service/`, and `client/` without committing secrets).
2. **Express Backend**:
   ```powershell
   cd server
   npm install
   npm run dev
   ```
3. **Python FastAPI AI Service**:
   ```powershell
   cd ai-service
   .\venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
   ```
4. **React Vite Frontend**:
   ```powershell
   cd client
   npm install
   npm run dev
   ```

## Docker Startup
See [DEPLOYMENT.md](./DEPLOYMENT.md) and `.env.production.example` for `docker compose config`, `docker compose build`, and `docker compose up -d`.

## Screenshots
*Add application screenshots (Dashboard, Problem Solver, Agent Directory, Execution Details, Document Intelligence) to `docs/screenshots/` after deployment.*

## Contributing
See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines on branches, security hygiene, and running tests before submitting a pull request.

## Documentation Index
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [TESTING.md](./TESTING.md)
- [SECURITY.md](./SECURITY.md)
- [DEPLOYMENT.md](./DEPLOYMENT.md)
- [FINAL_AUDIT_REPORT.md](./FINAL_AUDIT_REPORT.md)
