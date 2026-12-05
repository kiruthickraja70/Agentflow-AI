import re
from typing import Any, Dict

DRIVE_LIST_REGEX = re.compile(r"\b(google\s+drive|gdrive|drive\s+files?)\b")


class DocumentAgent:
    id = "document"
    name = "Document Agent"
    description = "Specialist in read-only Google Drive file listing, document summarization, analysis, and citation-backed RAG Q&A."
    capabilities = [
        "Read-only Google Drive file listing",
        "Document summarization",
        "Cross-document entity & risk analysis",
        "Multi-document question answering (RAG)",
        "Page/slide/sheet-level citation generation",
    ]
    supported_tools = ["list_google_drive_files", "analyze_and_answer_documents"]
    requires_approval_tools = []

    def prepare_tool_call(self, action: str, context: Dict[str, Any]) -> Dict[str, Any]:
        action_lower = (action or "").lower()
        full_text = f"{action_lower} {str(context.get('description', '')).lower()}".strip()

        if DRIVE_LIST_REGEX.search(full_text) or (
            "drive" in full_text
            and any(k in full_text for k in ("list", "show", "fetch", "retrieve", "latest", "files"))
        ):
            count_match = re.search(r"\b(\d{1,2})\b", full_text)
            max_results = int(context.get("max_results") or (int(count_match.group(1)) if count_match else 5))
            max_results = max(1, min(max_results, 50))
            return {
                "tool_name": "list_google_drive_files",
                "tool_params": {
                    "query": str(context.get("query", "")),
                    "max_results": max_results,
                },
            }

        mode = "qa"
        if "summar" in action_lower:
            mode = "summarize"
        elif "analy" in action_lower:
            mode = "analyze"

        return {
            "tool_name": "analyze_and_answer_documents",
            "tool_params": {
                "user_id": str(context.get("user_id", "")),
                "query": context.get("query") or context.get("description") or action,
                "mode": mode,
                "document_ids": context.get("document_ids"),
                "top_k": int(context.get("top_k", 5)),
            },
        }
