# Agentflow AI — Testing Guide

## 1. Python AI Service & RAG Unit Tests
Run inside `ai-service/`:
```powershell
.\venv\Scripts\python.exe -m tests.test_health
.\venv\Scripts\python.exe -m unittest tests/test_tool_registry.py
.\venv\Scripts\python.exe -m unittest tests/test_execution_engine.py
.\venv\Scripts\python.exe -m tests.test_specialists_phase5
.\venv\Scripts\python.exe -m tests.test_document_extractor
.\venv\Scripts\python.exe -m tests.test_rag_mocked
```

## 2. Express Backend & Integration Tests
Run inside `server/` (uses `MongoMemoryServer` and mocked external APIs; live Redis tests use `REDIS_URL` if configured):
```powershell
node src/tests/auth.test.js
node src/tests/problems.test.js
node src/tests/production_upgrade.test.js
node src/tests/approval.test.js
node src/tests/agents.test.js
node src/tests/phase6.test.js
node src/tests/e2e_audit.test.js
```

## 3. Frontend Production Build
Run inside `client/`:
```powershell
npm run build
```

## 4. Live External Verification (Read-Only)
- **Live RAG**: `cd ai-service; .\venv\Scripts\python.exe -m tests.test_rag_live`
- **Live Google OAuth**: `cd server; node src/tests/live_google_oauth_verify.js` (read-only; never sends emails or modifies Drive/Sheets/Calendar).
