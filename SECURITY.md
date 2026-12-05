# Agentflow AI — Security Architecture & Controls

## Implemented Controls
1. **Authentication & Ownership**:
   - Passwords hashed with `bcryptjs`; API protected by JWT Bearer authentication.
   - Strict user ownership (`userId` scoping) enforced on Problems, Plans, Executions, Documents, Tasks, Workflows, Notifications, and Integrations (returning `404` on cross-user access).
   - Socket.IO connections authenticate via JWT and isolate per-user (`user_<id>`) and per-execution (`execution_<id>`) rooms.
2. **Human-in-the-Loop Cryptographic Approval Gate**:
   - Sensitive write tools (`send_email_message`, `append_spreadsheet_row`, `restart_local_service`) require explicit approval (`requires_approval=True`).
   - 32-byte random approval tokens are encrypted with AES-256-GCM in Redis (`PX` 15-minute TTL), stored only as SHA-256 `tokenHash` + `paramHash` in MongoDB, compared with `crypto.timingSafeEqual`, and consumed atomically via `GETDEL` + MongoDB `findOneAndUpdate`.
   - `ENABLE_LIVE_EXTERNAL_WRITES` defaults to `false`; live writes are blocked unless explicitly enabled and verified by `controlledWriteService.js`.
3. **Inter-Service & Tool Security**:
   - Express <-> FastAPI calls are signed with HMAC-SHA256 + timestamp + nonce replay protection.
   - `ToolRegistry` enforces an immutable allowlist, blocks shell/eval execution, and blocks IPv4/IPv6 SSRF targets (`169.254.169.254`, private RFC1918, ULA, link-local).
   - Google OAuth uses PKCE + signed state + AES-256-GCM encrypted access/refresh tokens; tokens are never sent to FastAPI, LLMs, logs, or the frontend.

## Known Security Limitations
- **Client Dependencies**: `npm audit --omit=dev` in `client/` reported 4 high and 1 moderate transitive vulnerabilities (0 in `server/`).
- **Socket.IO Multi-Replica Scaling**: Scaling Express horizontally requires adding `@socket.io/redis-adapter`.
- **MongoDB Atlas Network Policy**: Production deployments must restrict Atlas IP allowlisting to server egress IPs/VPC (never `0.0.0.0/0`).
