import hashlib
import json
from typing import Dict, Any, Optional
from app.tools.registry import ToolRegistry, tool_registry as default_registry

class ExecutionAgent:
    name = "Execution Agent"

    def __init__(self, registry: Optional[ToolRegistry] = None):
        self.registry = registry or default_registry

    @staticmethod
    def compute_idempotency_key(
        execution_id: str,
        step_number: int,
        tool_name: str,
        tool_params: Dict[str, Any],
    ) -> str:
        canonical_params = json.dumps(tool_params, sort_keys=True, separators=(",", ":"))
        param_hash = hashlib.sha256(canonical_params.encode("utf-8")).hexdigest()
        raw = f"{execution_id}:{step_number}:{tool_name}:{param_hash}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    async def execute_step_tool(
        self,
        execution_id: str,
        step_number: int,
        tool_name: str,
        tool_params: Dict[str, Any],
        step_requires_approval: bool = False,
        is_approved: bool = False,
    ) -> Dict[str, Any]:
        """
        Validates tool allowlist, checks human approval gates, and executes via Secure Tool Registry.
        Never executes arbitrary shell, eval, exec, or generated code.
        """
        tool = self.registry.get_tool(tool_name)
        idempotency_key = self.compute_idempotency_key(execution_id, step_number, tool_name, tool_params)

        # Enforce human approval gate (cannot be bypassed)
        if (tool.requires_approval or step_requires_approval) and not is_approved:
            return {
                "status": "waiting_approval",
                "idempotency_key": idempotency_key,
                "tool_name": tool_name,
                "tool_input": tool_params,
                "tool_output": None,
                "dry_run": False,
            }

        # Validate parameters using tool's Pydantic schema and execute
        output = await self.registry.execute_tool(tool_name, tool_params)

        return {
            "status": "executed",
            "idempotency_key": idempotency_key,
            "tool_name": tool_name,
            "tool_input": tool_params,
            "tool_output": output,
            "dry_run": bool(output.get("dry_run", False)),
        }
