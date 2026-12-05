# Agentflow AI — Production Deployment Guide

## Architecture Overview
- **Frontend (`client`)**: React 18 + Vite + Bootstrap 5 with route-level `React.lazy` + `Suspense` code splitting.
- **Backend (`server`)**: Node.js + Express + Mongoose (MongoDB Atlas) + Socket.IO + Redis + BullMQ.
- **AI Service (`ai-service`)**: Python 3.11 + FastAPI + LangGraph + Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001` 3072 dims) + Qdrant.

## Security & Network Hardening
1. **MongoDB Atlas Access Control**:
   - **Never** use `0.0.0.0/0` as a permanent IP access policy. Restrict MongoDB Atlas Network Access to your VPC NAT gateway / server egress IPs or use PrivateLink.
2. **Secrets & Encryption**:
   - Store `JWT_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, `INTERNAL_API_SECRET`, `GEMINI_API_KEY`, and `GOOGLE_CLIENT_SECRET` in a secrets manager (never in Git).
   - Approval tokens are stored encrypted (AES-256-GCM) in Redis with a 15-minute TTL (`PX`), hashed with SHA-256 in MongoDB, and never logged.
3. **External Write Gate**:
   - Keep `ENABLE_LIVE_EXTERNAL_WRITES=false` unless explicitly enabling Express-side controlled writes.

## Health & Readiness Checks
- **Express Liveness**: `GET /api/v1/health` (returns HTTP `200` when Express is up).
- **Express Readiness**: `GET /api/v1/ready` (verifies MongoDB connection, Redis `PING` when configured, and AI Service `/health`; returns HTTP `503` if degraded).
- **AI Service Health**: `GET /health`.

## Logging & Monitoring
- Express logs structured request/error/recovery events and persists durable audit trails in MongoDB `ExecutionLog` (never logging OAuth tokens, passwords, or approval tokens).
- Monitor BullMQ queue depth (`agentflow-executions`), Redis memory/persistence (`--appendonly yes`), MongoDB Atlas connection pool metrics, and `/api/v1/ready` HTTP status.

## Running with Docker Compose
1. Copy `.env.production.example` to `.env` and populate all secret placeholders.
2. Build and start services:
   ```bash
   docker compose --env-file .env up -d --build
   ```
3. Verify readiness:
   ```bash
   curl -fsS http://localhost:5000/api/v1/ready
   ```
4. Graceful shutdown:
   - `server/src/server.js` handles `SIGINT` and `SIGTERM`, closing the BullMQ worker/queue, Redis connection, and HTTP server cleanly.
