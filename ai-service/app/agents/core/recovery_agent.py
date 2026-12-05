import random
from typing import Callable, Dict, Any, Optional
from app.tools.base import SecurityViolation, ToolExecutionError

MAX_RETRIES = 3
BACKOFF_SCHEDULE = [1.0, 2.0, 4.0]

NON_RETRYABLE_CATEGORIES = {
    "SECURITY_VIOLATION",
    "AUTH_EXPIRED",
    "PERMISSION_DENIED",
    "INVALID_INPUT",
}

class RecoveryAgent:
    name = "Recovery Agent"

    def __init__(self, jitter_fn: Optional[Callable[[], float]] = None):
        self.jitter_fn = jitter_fn or (lambda: round(random.uniform(0.05, 0.35), 3))

    def classify_error(self, error: Exception | str) -> str:
        if isinstance(error, SecurityViolation):
            return "SECURITY_VIOLATION"

        msg = str(error).lower()

        if any(k in msg for k in ["anti-ssrf", "traversal", "strictly prohibited", "not in the allowlisted", "securityviolation"]):
            return "SECURITY_VIOLATION"

        if any(k in msg for k in ["401", "unauthorized", "auth_expired", "token expired", "invalid api key", "authentication"]):
            return "AUTH_EXPIRED"

        if any(k in msg for k in ["403", "permission denied", "forbidden", "access denied"]):
            return "PERMISSION_DENIED"

        if any(k in msg for k in ["invalid input schema", "validationerror"]):
            return "INVALID_INPUT"

        if any(k in msg for k in ["429", "rate limit", "too many requests", "quota", "resource_exhausted"]):
            return "RATE_LIMIT"

        if any(
            k in msg
            for k in [
                "timeout",
                "timed out",
                "deadline",
                "transient",
                "connection reset",
                "temporarily unavailable",
                "unavailable",
                "high demand",
                "504",
                "503",
                "502",
            ]
        ):
            return "TRANSIENT"

        if "validation" in msg:
            return "VALIDATION_FAILED"

        return "API_FAILURE"

    def decide_recovery(
        self,
        error_category: str,
        error_message: str,
        current_retry_count: int,
    ) -> Dict[str, Any]:
        """
        Determines bounded retry vs escalation.
        Never retries auth, permission, or security failures automatically.
        Never relaxes validation rules.
        """
        if error_category in NON_RETRYABLE_CATEGORIES:
            return {
                "should_retry": False,
                "action": "escalate_non_retryable",
                "backoff_seconds": 0.0,
                "reason": f"Automatic retry prohibited for error category '{error_category}'.",
            }

        if current_retry_count >= MAX_RETRIES:
            return {
                "should_retry": False,
                "action": "escalate_retries_exhausted",
                "backoff_seconds": 0.0,
                "reason": f"Maximum retry limit ({MAX_RETRIES}) exhausted.",
            }

        base_backoff = BACKOFF_SCHEDULE[current_retry_count]
        jitter = max(0.0, float(self.jitter_fn()))
        backoff = round(base_backoff + jitter, 3)
        return {
            "should_retry": True,
            "action": "retry_with_backoff",
            "backoff_seconds": backoff,
            "reason": f"Recoverable '{error_category}' failure. Retrying after {backoff}s backoff.",
        }
