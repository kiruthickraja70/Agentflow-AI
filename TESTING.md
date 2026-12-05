# Agentflow AI — Testing Guide

This guide covers unit, integration, build, and read-only live provider verification across all three services.

> **Safety Rule:** Always keep `ENABLE_LIVE_EXTERNAL_WRITES=false` during testing. Never send real emails or modify external Google Workspace data in automated test runs.

---

## 1. Python AI Service & RAG Tests

Run from `ai-service/` using the local virtual environment:

```powershell
cd ai-service
.\venv\Scripts\python.exe -m unittest tests/test_tool_registry.py
.\venv\Scripts\python.exe -m unittest tests/test_execution_engine.py
.\venv\Scripts\python.exe -m tests.test_specialists_phase5
.\venv\Scripts\python.exe -m tests.test_document_extractor
.\venv\Scripts\python.exe -m tests.test_rag_mocked
```

### Coverage Summary
- `test_tool_registry.py`: Allowlist enforcement, shell/eval blocking, IPv4/metadata SSRF blocking, path traversal protection, specialist tool schemas (9/9 verified).
- `test_execution_engine.py`: DAG dependencies, validation failure handling, transient retries with jittered backoff, IPv6 SSRF guards, HMAC-SHA256 verification, approval pauses (13/13 verified).
- `test_specialists_phase5.py`: Routing and tool selection for IT Support, Email, Document, Business, and Career agents.
- `test_document_extractor.py` & `test_rag_mocked.py`: Multi-format extraction, BM25 + vector + MMR retrieval, user isolation, citations, and Gemini retry/fallback behavior.

---

## 2. Express Backend & Integration Tests

Run from `server/` (uses `MongoMemoryServer` and mocked external providers; uses `REDIS_URL` if configured):

```powershell
cd server
node src/tests/auth.test.js
node src/tests/problems.test.js
node src/tests/approval.test.js
node src/tests/agents.test.js
node src/tests/phase6.test.js
node src/tests/production_upgrade.test.js
node src/tests/e2e_audit.test.js
```

### Coverage Summary
- `auth.test.js`: Health probe, registration, duplicate email rejection, login, invalid credentials, `/api/v1/auth/me` (7/7 verified).
- `problems.test.js`: Problem submission, listing, analysis, planning, and approval (5/5 verified).
- `approval.test.js`: 32-byte token generation, AES-256-GCM Redis storage + TTL, SHA-256 `tokenHash`/`paramHash`, single-use consumption, replay/tamper/cross-user rejection, audit logging (17/17 verified).
- `agents.test.js`: All 5 specialist agents, CSV analytics, Career roadmap, IT Support diagnostics, mocked Gmail/Drive/Sheets/Calendar.
- `phase6.test.js`: Task dependencies, conditional workflows, pause/resume/approval, regression tests, notifications, analytics, Socket.IO.

---

## 3. Frontend Production Build

Run from `client/`:

```powershell
cd client
npm run build
```

Verifies Vite bundling (`475 modules` transformed with `React.lazy` route chunks).

---

## 4. Read-Only Live External Verification (Optional)

Only run when valid credentials and local Qdrant/OAuth tokens are intentionally configured:

```powershell
# Live Qdrant + Gemini RAG check
cd ai-service
.\venv\Scripts\python.exe -m tests.test_rag_live

# Read-only Google OAuth check (never writes or sends messages)
cd server
node src/tests/live_google_oauth_verify.js
```
