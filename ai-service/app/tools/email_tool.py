import asyncio
import re
import smtplib
import uuid
from email.message import EmailMessage
from typing import Any, Dict, List
from pydantic import BaseModel, Field, field_validator
from app.config.settings import settings
from app.tools.base import BaseTool, SecurityViolation

_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


class GmailListInput(BaseModel):
    query: str = Field(default="", description="Optional Gmail search query")
    max_results: int = Field(default=5, ge=1, le=25, description="Number of latest emails to retrieve")


class GmailListOutput(BaseModel):
    status: str
    read_only: bool = True
    count: int = 0
    messages: List[Dict[str, Any]] = []
    note: str = ""


class GmailListTool(BaseTool):
    name = "list_gmail_messages"
    description = "Read-only Gmail inbox listing fulfilled securely via Express OAuth integration."
    input_schema = GmailListInput
    output_schema = GmailListOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: GmailListInput) -> GmailListOutput:
        # Express fulfills the live Gmail REST call using the user's encrypted OAuth tokens.
        # FastAPI never receives Google OAuth secrets or tokens.
        return GmailListOutput(
            status="delegated_to_express_oauth",
            read_only=True,
            count=0,
            messages=[],
            note=f"Read-only request for latest {validated_input.max_results} Gmail messages.",
        )


class EmailClassifyInput(BaseModel):
    subject: str = Field(..., min_length=1, max_length=300)
    body: str = Field(..., min_length=1, max_length=10000)
    sender: str = Field(default="unknown@example.com")


class EmailClassifyOutput(BaseModel):
    category: str
    urgency: str
    sentiment: str
    summary: str
    suggested_action: str


class EmailDraftInput(BaseModel):
    recipient: str = Field(..., description="Target email recipient")
    subject: str = Field(..., description="Subject line")
    context: str = Field(..., description="Context for response drafting")


class EmailDraftOutput(BaseModel):
    draft_id: str
    recipient: str
    subject: str
    body_preview: str
    status: str


class SendEmailInput(BaseModel):
    draft_id: str
    recipient: str
    subject: str
    body: str = Field(default="")
    authorized: bool = Field(default=False, description="Explicit operator authorization flag")

    @field_validator("recipient")
    @classmethod
    def validate_recipient(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Valid recipient email address is required.")
        return cleaned


class SendEmailOutput(BaseModel):
    status: str
    dry_run: bool
    message: str
    recipient: str
    provider: str = "none"


class EmailClassifierTool(BaseTool):
    name = "classify_and_summarize_email"
    description = "Classifies email category/urgency/sentiment and generates a concise summary."
    input_schema = EmailClassifyInput
    output_schema = EmailClassifyOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: EmailClassifyInput) -> EmailClassifyOutput:
        combined = f"{validated_input.subject} {validated_input.body}".lower()
        if any(k in combined for k in ("outage", "down", "urgent", "critical", "500", "failed")):
            category, urgency = "incident_escalation", "high"
        elif any(k in combined for k in ("invoice", "billing", "payment", "refund")):
            category, urgency = "billing_inquiry", "medium"
        elif any(k in combined for k in ("interview", "resume", "candidate", "offer")):
            category, urgency = "recruiting", "medium"
        else:
            category, urgency = "general_support", "low"

        sentiment = "negative" if any(k in combined for k in ("angry", "broken", "failed", "unacceptable", "down")) else "neutral"
        snippet = validated_input.body.strip().replace("\n", " ")[:220]
        return EmailClassifyOutput(
            category=category,
            urgency=urgency,
            sentiment=sentiment,
            summary=f"[{category}] From {validated_input.sender}: {snippet}",
            suggested_action="Draft response and route for human approval before sending.",
        )


class EmailDrafterTool(BaseTool):
    name = "draft_email_message"
    description = "Generates a structured email response draft into the review queue."
    input_schema = EmailDraftInput
    output_schema = EmailDraftOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: EmailDraftInput) -> EmailDraftOutput:
        draft_id = f"draft_{uuid.uuid4().hex[:8]}"
        body = f"Hello,\n\nRegarding: {validated_input.subject}\n\n{validated_input.context}\n\nBest regards,\nAgentflow Support"
        return EmailDraftOutput(
            draft_id=draft_id,
            recipient=validated_input.recipient,
            subject=validated_input.subject,
            body_preview=body[:240],
            status="draft_created",
        )


class EmailSenderTool(BaseTool):
    name = "send_email_message"
    description = "Dispatches email via configured SMTP provider after mandatory human approval."
    input_schema = SendEmailInput
    output_schema = SendEmailOutput
    requires_approval = True
    is_state_mutating = True

    @staticmethod
    def _send_smtp_sync(recipient: str, subject: str, body: str) -> None:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
        msg["To"] = recipient
        msg.set_content(body or f"Regarding: {subject}")

        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            if settings.SMTP_USE_TLS:
                server.starttls()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)

    async def _run(self, validated_input: SendEmailInput) -> SendEmailOutput:
        if not settings.SMTP_HOST or not settings.SMTP_USER:
            return SendEmailOutput(
                status="provider_not_configured",
                dry_run=True,
                message=(
                    f"Human approval gate passed, but live SMTP provider is not configured (SMTP_HOST/SMTP_USER missing). "
                    f"No external email was sent to {validated_input.recipient}."
                ),
                recipient=validated_input.recipient,
                provider="unconfigured",
            )

        if not validated_input.authorized:
            raise SecurityViolation("Human approval is required before sending a live email.")

        await asyncio.to_thread(
            self._send_smtp_sync,
            validated_input.recipient,
            validated_input.subject,
            validated_input.body,
        )
        return SendEmailOutput(
            status="sent",
            dry_run=False,
            message=f"Email successfully dispatched to {validated_input.recipient} via {settings.SMTP_HOST}.",
            recipient=validated_input.recipient,
            provider="smtp",
        )
