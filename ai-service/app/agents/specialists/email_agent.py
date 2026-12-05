import re
from typing import Any, Dict, Optional

EMAIL_REGEX = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
NEGATED_SEND_REGEX = re.compile(
    r"\b(do\s+not\s+send|don't\s+send|not\s+send|never\s+send|without\s+sending|no\s+send|read[-\s]?only)\b"
)
AFFIRMATIVE_SEND_REGEX = re.compile(r"\b(send|dispatch)\b")
READ_INBOX_REGEX = re.compile(
    r"\b(gmail|inbox|messages|emails|latest|recent|fetch|retrieve|list|read|scan|check)\b"
)
DRAFT_REGEX = re.compile(r"\b(draft|compose)\b")
CALENDAR_REGEX = re.compile(r"\b(google\s+calendar|calendar|events?|meetings?|agenda|schedule|list_google_calendar_events)\b")
CALENDAR_READ_REGEX = re.compile(
    r"\b(list|show|fetch|retrieve|read|view|get|upcoming|next|check|open|display|inspect|my)\b"
)


def _extract_recipient(context: Dict[str, Any], text: str) -> Optional[str]:
    explicit = str(context.get("recipient") or "").strip()
    if explicit and EMAIL_REGEX.fullmatch(explicit):
        return explicit
    match = EMAIL_REGEX.search(text or "")
    return match.group(0) if match else None


class EmailAgent:
    id = "email"
    name = "Email Agent"
    description = "Specialist in read-only Gmail inbox retrieval, email classification, summarization, response drafting, and approval-gated dispatch."
    capabilities = [
        "Read-only Gmail inbox listing (latest messages)",
        "Read-only Google Calendar upcoming events listing",
        "Email urgency & category classification",
        "Thread & message summarization",
        "Structured response drafting",
        "Approval-gated SMTP/Gmail dispatch",
    ]
    supported_tools = [
        "list_gmail_messages",
        "list_google_calendar_events",
        "classify_and_summarize_email",
        "draft_email_message",
        "send_email_message",
    ]
    requires_approval_tools = ["send_email_message"]

    def prepare_tool_call(self, action: str, context: Dict[str, Any]) -> Dict[str, Any]:
        action_lower = (action or "").lower()
        desc_lower = str(context.get("description", "")).lower()
        full_text = f"{action_lower} {desc_lower}".strip()

        has_negated_send = bool(NEGATED_SEND_REGEX.search(full_text))
        has_send_verb = bool(AFFIRMATIVE_SEND_REGEX.search(action_lower))
        has_draft_verb = bool(DRAFT_REGEX.search(action_lower))
        has_read_intent = bool(READ_INBOX_REGEX.search(full_text))
        has_calendar_target = bool(CALENDAR_REGEX.search(full_text))
        has_calendar_read = bool(CALENDAR_READ_REGEX.search(full_text))
        mentions_email = bool(re.search(r"\b(gmail|inbox|emails?|messages?)\b", full_text))

        # 0. Read-only Google Calendar upcoming events listing
        if "list_google_calendar_events" in action_lower or (
            has_calendar_target and has_calendar_read and not mentions_email and not has_send_verb and not has_draft_verb
        ):
            count_match = re.search(r"\b(\d{1,2})\b", full_text)
            max_results = int(context.get("max_results") or (int(count_match.group(1)) if count_match else 5))
            max_results = max(1, min(max_results, 50))
            return {
                "tool_name": "list_google_calendar_events",
                "tool_params": {
                    "query": str(context.get("query", "")),
                    "max_results": max_results,
                },
            }

        # 1. Read-only Gmail listing takes strict precedence when read/list/retrieve/inbox
        #    is requested or sending is explicitly negated.
        if has_negated_send or (has_read_intent and not has_send_verb and not has_draft_verb):
            count_match = re.search(r"\b(\d{1,2})\b", full_text)
            max_results = int(context.get("max_results") or (int(count_match.group(1)) if count_match else 5))
            max_results = max(1, min(max_results, 25))
            return {
                "tool_name": "list_gmail_messages",
                "tool_params": {
                    "query": str(context.get("query", "")),
                    "max_results": max_results,
                },
            }

        # 2. Explicit send/dispatch ONLY when affirmative word-boundary match and NOT negated.
        #    Never invent a fake recipient address.
        if has_send_verb and not has_negated_send:
            recipient = _extract_recipient(context, f"{action} {context.get('description', '')}")
            if not recipient:
                raise ValueError(
                    "Explicit recipient email address is required for send_email_message; refusing to invent a recipient."
                )
            return {
                "tool_name": "send_email_message",
                "tool_params": {
                    "draft_id": context.get("draft_id", "draft_pending_1"),
                    "recipient": recipient,
                    "subject": context.get("subject", "Response to Inquiry"),
                    "body": context.get("body", context.get("description", "")),
                    "authorized": False,
                },
            }

        # 3. Draft response
        if has_draft_verb or "reply" in action_lower:
            recipient = _extract_recipient(context, f"{action} {context.get('description', '')}") or "pending_recipient@review.local"
            return {
                "tool_name": "draft_email_message",
                "tool_params": {
                    "recipient": recipient,
                    "subject": context.get("subject", "Follow up on ticket"),
                    "context": context.get("description", action),
                },
            }

        # 4. Classify / summarize provided email text
        if any(k in action_lower for k in ("classify", "triage", "summar")):
            return {
                "tool_name": "classify_and_summarize_email",
                "tool_params": {
                    "subject": context.get("subject", action[:120]),
                    "body": context.get("body") or context.get("description") or action,
                    "sender": context.get("sender") or "unknown@example.com",
                },
            }

        # Safe fallback: read-only listing rather than mutating draft/send
        return {
            "tool_name": "list_gmail_messages",
            "tool_params": {
                "query": str(context.get("query", "")),
                "max_results": int(context.get("max_results", 5)),
            },
        }
