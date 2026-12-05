# Agentflow AI — Security Architecture & Controls

## 1. Authentication & Ownership Isolation
- **Password & Token Security:** Passwords are hashed with `bcryptjs`; API routes require JWT Bearer authentication.
- **Strict Tenant/User Scoping:** Every user-owned resource (`Problem`, `ExecutionPlan`, `Execution`, `Document`, `Task`, `Workflow`, `Notification`, `Integration`) enforces `userId` ownership checks and returns `404` on cross-user access attempts.
- **Socket.IO Isolation:** Socket connections authenticate via JWT and join isolated `user_<id>` and `execution_<id>` rooms.

## 2. Cryptographic Human-in-the-Loop Approval Gate
- Sensitive tools (`send_email_message`, `append_spreadsheet_row`, `restart_local_service`) are marked `requires_approval=True` and pause execution before running.
- Approval tokens are 32-byte cryptographically random values encrypted with **AES-256-GCM** in Redis (`PX` 15-minute TTL) via `server/src/services/approvalTokenStore.js`.
- MongoDB stores only SHA-256 `tokenHash` and parameter-bound `paramHash` (never plaintext tokens).
- Verification uses `crypto.timingSafeEqual`, consumes Redis tokens atomically via `GETDEL`, and updates MongoDB via `findOneAndUpdate`.
- `ENABLE_LIVE_EXTERNAL_WRITES` defaults to `false` across `server` and Docker Compose; live external writes remain blocked unless explicitly enabled and verified by `controlledWriteService.js`.

## 3. Inter-Service, Tool & OAuth Security
- **HMAC-SHA256 Service Auth:** Requests between Express and FastAPI are signed with `INTERNAL_API_SECRET`, `x-internal-timestamp`, and `x-internal-nonce` to prevent tampering and replay attacks.
- **Allowlisted Tool Registry:** `ai-service/app/tools/registry.py` enforces an immutable tool allowlist, blocks shell/eval execution, rejects path traversal, and blocks SSRF targets (`169.254.169.254`, RFC1918 private IPv4, IPv6 ULA/link-local).
- **Zero-Exposure Google OAuth:** Google OAuth 2.0 uses PKCE, signed state, and AES-256-GCM encrypted tokens stored in MongoDB. Tokens are decrypted only inside Express and are never sent to FastAPI, LLMs, logs, or the frontend.

## 4. Known Security Limitations
- **Frontend Transitive Dependencies:** `npm audit --omit=dev` in `client/` previously reported 4 high and 1 moderate transitive vulnerabilities (`0` in `server/`).
- **Horizontal Socket.IO Scaling:** Multi-replica Express deployments require adding `@socket.io/redis-adapter`.
- **MongoDB Atlas Network Policy:** Production clusters must restrict Network Access to VPC/NAT egress IPs rather than `0.0.0.0/0`.

## 5. Reporting & Hygiene
- Never commit `.env` files, API keys, database URIs with credentials, or OAuth tokens.
- If an API key is ever exposed in a local file or commit history, rotate it immediately in the provider console.
