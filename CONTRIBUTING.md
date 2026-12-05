# Contributing to Agentflow AI

Thank you for your interest in contributing to **Agentflow AI**!

## Development Workflow

1. **Fork & Branch:** Fork the repository and create a descriptive feature branch from `main` (for example, `feat/specialist-tool` or `docs/architecture-diagram`).
2. **Protect Secrets:** Never commit `.env` files, API keys, MongoDB connection strings with credentials, JWT secrets, OAuth tokens, or database dumps.
3. **Safe Test Defaults:** Keep `ENABLE_LIVE_EXTERNAL_WRITES=false` during all automated tests and use mocked providers for external write paths.
4. **Run Verification Before Opening a PR:**
   - Python AI Service tests (`ai-service/tests/`)
   - Express Backend tests (`server/src/tests/`)
   - Frontend production build (`npm --prefix client run build`)
   - See [TESTING.md](./TESTING.md) for exact commands.
5. **Pull Request Standards:**
   - Keep changes focused, modular, and aligned with the existing Express + FastAPI + React separation of concerns.
   - Update relevant documentation (`README.md`, `ARCHITECTURE.md`, `TESTING.md`) when adding endpoints, agents, or configuration variables.
   - Include test results in your PR description.
