# Agentflow AI — Deployment Guide

## 1. Containerized Services (`docker-compose.yml`)

| Service | Port | Purpose | Health Check |
|---|---|---|---|
| `redis` | `6379` | BullMQ job queue, leases, AES-256-GCM approval tokens (`appendonly yes`) | `redis-cli ping` |
| `qdrant` | `6333` | Vector store for 3072-dim document embeddings | TCP `/healthz` check (`healthz check passed`) |
| `ai-service` | `8000` | FastAPI + LangGraph + Specialist Agents + RAG | `curl -fsS http://127.0.0.1:8000/health` |
| `server` | `5000` | Express API, BullMQ worker, Socket.IO, Google OAuth | `wget -qO- http://127.0.0.1:5000/api/v1/health` |
| `client` | `80` | React 18 production bundle served via Nginx | Depends on healthy `server` |

## 2. Environment Preparation

1. Copy `.env.production.example` (or `.env.example`) to `.env` in the repository root:
   ```powershell
   copy .env.production.example .env
   ```
2. Populate required secrets (`MONGO_URI`, `JWT_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, `INTERNAL_API_SECRET`, `GEMINI_API_KEY`, and optional Google OAuth credentials) via your secrets manager or local `.env` (never commit `.env`).
3. Keep `ENABLE_LIVE_EXTERNAL_WRITES=false` unless explicitly enabling Express-side controlled writes.

## 3. Build, Launch & Verification

```powershell
# Validate Compose configuration
docker compose --env-file .env config --quiet

# Build and start all services
docker compose --env-file .env up -d --build

# Check readiness (MongoDB + Redis + AI Service)
curl -fsS http://localhost:5000/api/v1/ready
```

## 4. Production Hardening & Operations
- **MongoDB Atlas Access Control:** Restrict Network Access to your VPC NAT gateway or egress IPs; never leave `0.0.0.0/0` enabled in production.
- **Liveness vs. Readiness:**
  - `GET /api/v1/health` returns `200` when Express is running.
  - `GET /api/v1/ready` verifies MongoDB connectivity, Redis `PING`, and AI Service `/health` (returns `503` if any dependency is degraded).
- **Graceful Shutdown:** `server/src/server.js` traps `SIGINT` and `SIGTERM` to drain and close the BullMQ worker/queue, Redis client, and HTTP server cleanly.
- **Audit Logging:** Express writes structured operational audit logs to MongoDB `ExecutionLog` without logging OAuth tokens, passwords, or approval tokens.
