from typing import Dict, Any, List, Optional
from pydantic import ValidationError
from app.tools.registry import ToolRegistry, tool_registry as default_registry

class ValidationAgent:
    name = "Validation Agent"

    def __init__(self, registry: Optional[ToolRegistry] = None):
        self.registry = registry or default_registry

    def validate_tool_output(
        self,
        tool_name: str,
        tool_output: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """
        Validates actual tool outputs against Pydantic schemas, error states, and evidence rules.
        Never weakens rules or fabricates success for empty/failed outputs.
        """
        defects: List[str] = []

        if not tool_output or not isinstance(tool_output, dict):
            return {
                "validation_status": "FAILED",
                "defects": ["Tool returned empty or non-dictionary output."],
            }

        # Check explicit error keys
        if tool_output.get("error"):
            defects.append(f"Tool reported error: {tool_output.get('error')}")

        # Validate against registered Pydantic output schema
        try:
            tool = self.registry.get_tool(tool_name)
            tool.output_schema(**tool_output)
        except ValidationError as ve:
            defects.append(f"Output failed Pydantic schema '{tool.output_schema.__name__}': {ve.errors()}")
        except Exception as e:
            defects.append(f"Schema validation error: {str(e)}")

        # Tool-specific evidence assertions
        if tool_name == "probe_network_socket":
            if not tool_output.get("security_verified"):
                defects.append("Network probe missing security_verified flag.")
            if not tool_output.get("resolved_ip"):
                defects.append("Network probe missing resolved_ip evidence.")

        elif tool_name == "read_system_log":
            if not isinstance(tool_output.get("lines"), list):
                defects.append("Log reader output 'lines' must be a list.")

        elif tool_name == "query_knowledge_base":
            if not tool_output.get("summary") or not tool_output.get("citations"):
                defects.append("Knowledge query output missing summary or citations.")

        elif tool_name == "draft_email_message":
            if not tool_output.get("draft_id") or tool_output.get("status") != "draft_created":
                defects.append("Email drafter failed to produce a valid draft_id.")

        elif tool_name in {"send_email_message", "append_spreadsheet_row", "restart_local_service"}:
            if not tool_output.get("dry_run"):
                defects.append(f"Safety invariant violation: '{tool_name}' must operate in dry_run mode in Phase 3.")

        if defects:
            return {
                "validation_status": "FAILED",
                "defects": defects,
            }

        return {
            "validation_status": "PASSED",
            "defects": [],
        }
