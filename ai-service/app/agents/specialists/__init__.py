from typing import Any, Dict, List, Optional
from app.agents.specialists.it_support_agent import ITSupportAgent
from app.agents.specialists.email_agent import EmailAgent
from app.agents.specialists.document_agent import DocumentAgent
from app.agents.specialists.business_agent import BusinessAgent
from app.agents.specialists.career_agent import CareerAgent

SPECIALIST_REGISTRY = {
    "IT Support Agent": ITSupportAgent(),
    "Email Agent": EmailAgent(),
    "Document Agent": DocumentAgent(),
    "Business Agent": BusinessAgent(),
    "Career Agent": CareerAgent(),
}

ROUTING_KEYWORDS = {
    "IT Support Agent": ("server", "port", "socket", "database", "mongo", "qdrant", "redis", "error", "debug", "latency", "network", "timeout", "restart", "laptop", "windows", "slow", "slowly", "overheating", "battery", "ram", "disk space", "troubleshoot", "diagnose_system_performance", "wifi", "wi-fi", "dns", "router", "packet loss", "lan", "network adapter", "plan_network_troubleshooting"),
    "Email Agent": ("email", "gmail", "inbox", "reply", "draft", "send mail", "smtp", "classify", "triage", "calendar", "google calendar", "event", "events", "upcoming", "agenda", "schedule", "list_google_calendar_events"),
    "Document Agent": ("document", "pdf", "docx", "pptx", "summarize", "citation", "rag", "question", "contract", "policy", "google drive", "drive", "gdrive"),
    "Business Agent": ("csv", "excel", "xlsx", "revenue", "kpi", "metric", "chart", "ledger", "invoice", "sales", "report", "analytics", "google sheet", "google sheets", "spreadsheet", "spreadsheets"),
    "Career Agent": ("resume", "cv", "career", "skill gap", "interview", "interview preparation", "job", "role", "hiring", "learning plan", "learning roadmap", "study plan", "roadmap", "full stack", "developer"),
}


def get_specialist(agent_name: str):
    if not agent_name:
        return None
    if agent_name in SPECIALIST_REGISTRY:
        return SPECIALIST_REGISTRY[agent_name]
    low = agent_name.strip().lower()
    for key, spec in SPECIALIST_REGISTRY.items():
        if key.lower() == low or getattr(spec, "id", "").lower() == low:
            return spec
    return None


def list_specialists() -> List[Dict[str, Any]]:
    return [
        {
            "id": spec.id,
            "name": spec.name,
            "description": spec.description,
            "capabilities": list(spec.capabilities),
            "supported_tools": list(spec.supported_tools),
            "requires_approval_tools": list(spec.requires_approval_tools),
            "status": "active",
        }
        for spec in SPECIALIST_REGISTRY.values()
    ]


def route_task_to_specialist(task_text: str, preferred_agent: Optional[str] = None):
    if preferred_agent:
        explicit = get_specialist(preferred_agent)
        if explicit is not None:
            return explicit

    text_low = (task_text or "").lower()
    best_name = "IT Support Agent"
    best_score = -1
    for agent_name, keywords in ROUTING_KEYWORDS.items():
        score = sum(1 for kw in keywords if kw in text_low)
        if score > best_score:
            best_score = score
            best_name = agent_name

    return SPECIALIST_REGISTRY[best_name]


__all__ = [
    "ITSupportAgent",
    "EmailAgent",
    "DocumentAgent",
    "BusinessAgent",
    "CareerAgent",
    "SPECIALIST_REGISTRY",
    "get_specialist",
    "list_specialists",
    "route_task_to_specialist",
]
