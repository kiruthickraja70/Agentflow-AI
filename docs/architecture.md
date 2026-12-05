# Agentflow AI — Phase 3 Architecture & Security Specification

## 1. Cryptographic HMAC-SHA256 Inter-Service Authentication
* Inter-service communication between Express and FastAPI requires a signed payload:
  `Signature = HMAC_SHA256(secret, timestamp + ":" + method + ":" + path + ":" + sha256(body))`
* Header: `x-internal-signature`, `x-internal-timestamp`
* Constant-time verification: `hmac.compare_digest` in Python / `crypto.timingSafeEqual` in Node.js.
* Max clock drift / timestamp window: 300 seconds (rejects replayed requests).

## 2. Network Probe Security & Anti-SSRF
* **Strict Hostname & DNS Validation**:
  - Resolve DNS before connecting.
  - Reject private IP blocks (RFC 1918: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
  - Reject link-local (`169.254.0.0/16`) and Cloud Metadata services (`169.254.169.254`).
  - Reject broadcast, multicast, loopback unless explicitly whitelisted for local diagnostics (`127.0.0.1`, `localhost`).
  - **Anti-DNS Rebinding**: Connect directly to the validated IP address rather than re-resolving.
* **Port Allowlist**: Strictly limited to `[27017, 80, 443, 6379, 8000, 5000, 3000]`.
* Connection timeout capped at 3000ms.

## 3. Sandboxed Log Inspection & Anti-Path Traversal
* All log inspection is restricted to the designated `logs/` directory.
* Paths must be resolved to their canonical form using `os.path.realpath`.
* The resolved path must start with the canonical log directory prefix (`commonpath`). Any `..` or attempt to step outside is rejected with `SecurityViolation`.
* Output size cap: 50KB maximum per read (safe truncation with alert).

## 4. Idempotency & Crash Recovery
* Stable logical idempotency key:
  `IdempotencyKey = SHA256(execution_id + ":" + step_number + ":" + tool_name + ":" + sha256(canonical_json(params)))`
* Does not generate a new logical idempotency key simply because `retry_count` changes.
* Invocation state tracking: `prepared`, `invoking`, `succeeded`, `failed`, `outcome_unknown`.
* State reconciliation before retrying uncertain state-mutating actions.

## 5. Approval Security
* Cryptographically secure 64-character token (`crypto.randomBytes(32).toString('hex')`).
* Delivered only to the authenticated execution owner (never broadcast to public/shared rooms).
* Store only SHA-256 token hash in MongoDB.
* Bind approval hash to user ID, execution ID, step number, and immutable tool parameter hash.
* Atomic consumption via `findOneAndUpdate` ensuring single-use and preventing race conditions.

## 6. Zero Arbitrary Code Execution
* **Strict Allowlist**: Only tools registered in `ToolRegistry` with typed Pydantic schemas can execute.
* No `eval`, `exec`, `sh`, `bash`, `cmd`, or unsanitized code execution.
* Email sending, spreadsheet writes, and service restarts remain in dry-run/disabled mode in Phase 3.
