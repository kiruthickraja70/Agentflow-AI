import asyncio
import hmac
import hashlib
import time
from typing import Dict
from fastapi import Request, HTTPException
from app.config.settings import settings

MAX_TIMESTAMP_DRIFT_SECONDS = 300


class NonceReplayStore:
    """
    Atomic replay-prevention store for HMAC nonces with TTL expiration.
    Uses an asyncio.Lock to prevent concurrent race conditions on duplicate nonces.
    """
    def __init__(self, ttl_seconds: int = MAX_TIMESTAMP_DRIFT_SECONDS):
        self.ttl_seconds = ttl_seconds
        self._seen_nonces: Dict[str, float] = {}
        self._lock = asyncio.Lock()

    async def check_and_consume(self, nonce: str) -> bool:
        now = time.time()
        async with self._lock:
            expired = [k for k, exp in self._seen_nonces.items() if exp <= now]
            for k in expired:
                del self._seen_nonces[k]

            if nonce in self._seen_nonces:
                return False

            self._seen_nonces[nonce] = now + self.ttl_seconds
            return True


nonce_store = NonceReplayStore()


def compute_hmac_signature(
    secret: str,
    timestamp: str,
    nonce: str,
    method: str,
    path: str,
    body_bytes: bytes,
) -> str:
    body_hash = hashlib.sha256(body_bytes).hexdigest()
    payload = f"{timestamp}:{nonce}:{method.upper()}:{path}:{body_hash}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()


async def verify_internal_hmac(request: Request):
    secret = settings.INTERNAL_API_SECRET
    if not secret:
        raise HTTPException(
            status_code=500,
            detail="Inter-service HMAC secret is not configured on AI service.",
        )

    timestamp = request.headers.get("x-internal-timestamp")
    nonce = request.headers.get("x-internal-nonce")
    signature = request.headers.get("x-internal-signature")

    if not timestamp or not nonce or not signature:
        raise HTTPException(
            status_code=401,
            detail="Missing inter-service HMAC authentication headers (timestamp, nonce, signature).",
        )

    if len(nonce) < 16 or len(nonce) > 128:
        raise HTTPException(status_code=401, detail="Invalid HMAC nonce format.")

    try:
        req_ts = int(timestamp)
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid HMAC timestamp format.")

    now_ts = int(time.time())
    if abs(now_ts - req_ts) > MAX_TIMESTAMP_DRIFT_SECONDS:
        raise HTTPException(
            status_code=401,
            detail="Inter-service request timestamp expired or outside allowed drift window.",
        )

    body_bytes = await request.body()
    expected_sig = compute_hmac_signature(
        secret=secret,
        timestamp=timestamp,
        nonce=nonce,
        method=request.method,
        path=request.url.path,
        body_bytes=body_bytes,
    )

    if not hmac.compare_digest(expected_sig, signature):
        raise HTTPException(status_code=403, detail="Invalid inter-service HMAC signature.")

    accepted = await nonce_store.check_and_consume(nonce)
    if not accepted:
        raise HTTPException(
            status_code=401,
            detail="HMAC nonce replay detected. Request rejected.",
        )
