import re
from typing import Any, Dict

SHEETS_LIST_REGEX = re.compile(r"\b(google\s+sheets?|spreadsheets?|gsheets?|sheets?)\b")
SHEETS_READ_VERBS = (
    "list",
    "show",
    "fetch",
    "retrieve",
    "read",
    "view",
    "get",
    "latest",
    "recent",
    "find",
    "check",
    "open",
    "display",
    "inspect",
    "my",
)
NEGATED_WRITE_REGEX = re.compile(
    r"\b(do\s+not|don't|never|without|no|read[- ]only)\b.*\b(append|add\s+row|insert\s+row|write\s+row|update|edit|modify|delete)\b"
)
EXPLICIT_APPEND_REGEX = re.compile(
    r"\b(append_spreadsheet_row|append|add\s+(?:a\s+)?row|insert\s+(?:a\s+)?row|write\s+(?:a\s+)?row)\b"
)


class BusinessAgent:
    id = "business"
    name = "Business Agent"
    description = "Specialist in read-only Google Sheets listing, CSV/Excel analysis, business KPI metrics, summaries, and chart-ready data."
    capabilities = [
        "Read-only Google Sheets spreadsheet listing",
        "CSV & tabular Excel dataset analysis",
        "Business KPI & metric aggregation",
        "Executive data summaries & reports",
        "Chart-ready analytical datasets",
        "Approval-gated ledger row updates",
    ]
    supported_tools = ["list_google_sheets", "analyze_business_data", "append_spreadsheet_row"]
    requires_approval_tools = ["append_spreadsheet_row"]

    def prepare_tool_call(self, action: str, context: Dict[str, Any]) -> Dict[str, Any]:
        action_lower = (action or "").lower()
        full_text = f"{action_lower} {str(context.get('description', '')).lower()}".strip()

        has_negated_write = bool(NEGATED_WRITE_REGEX.search(full_text))
        has_explicit_append = bool(EXPLICIT_APPEND_REGEX.search(action_lower)) and not has_negated_write
        has_sheets_target = bool(SHEETS_LIST_REGEX.search(full_text)) or "list_google_sheets" in full_text
        has_read_intent = any(re.search(r"\b" + re.escape(k) + r"\b", full_text) for k in SHEETS_READ_VERBS)

        # Read-only Google Sheets intent has higher priority than write-tool matching
        if "list_google_sheets" in action_lower or (
            has_sheets_target and (has_read_intent or has_negated_write) and not has_explicit_append
        ):
            count_match = re.search(r"\b(\d{1,2})\b", full_text)
            max_results = int(context.get("max_results") or (int(count_match.group(1)) if count_match else 5))
            max_results = max(1, min(max_results, 50))
            return {
                "tool_name": "list_google_sheets",
                "tool_params": {
                    "query": str(context.get("query", "")),
                    "max_results": max_results,
                },
            }

        # Only select append_spreadsheet_row when user explicitly asks to append/add/insert/write a row
        if has_explicit_append:
            return {
                "tool_name": "append_spreadsheet_row",
                "tool_params": {
                    "sheet_id": context.get("sheet_id", "finance_ledger_2026"),
                    "row_data": context.get("row_data", ["INV-2026-001", "Acme Corp", 1540.00, "Reconciled"]),
                    "authorized": False,
                },
            }

        return {
            "tool_name": "analyze_business_data",
            "tool_params": {
                "csv_content": context.get("csv_content"),
                "rows": context.get("rows"),
                "metric_column": context.get("metric_column"),
                "label_column": context.get("label_column"),
                "title": context.get("title") or action[:100] or "Business Metrics Report",
            },
        }
