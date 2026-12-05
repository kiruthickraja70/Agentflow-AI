import re
from typing import Dict, Any, Type, Optional
from app.tools.base import BaseTool, SecurityViolation, ToolExecutionError
from app.tools.network import NetworkProbeTool
from app.tools.log_reader import SandboxedLogReaderTool
from app.tools.knowledge import KnowledgeBaseTool
from app.tools.email_tool import EmailClassifierTool, EmailDrafterTool, EmailSenderTool, GmailListTool
from app.tools.sheet_tool import SheetAppendTool
from app.tools.service_tool import ServiceRestartTool
from app.tools.it_diagnostics_tool import (
    DatabaseDiagnosticTool,
    AppErrorAnalysisTool,
    SystemPerformanceDiagnosticTool,
    NetworkTroubleshootingPlanTool,
)
from app.tools.document_rag_tool import DocumentRagTool, DriveListTool
from app.tools.business_analytics_tool import BusinessAnalyticsTool, GoogleSheetsListTool
from app.tools.calendar_tool import GoogleCalendarListTool
from app.tools.career_tool import CareerProfileTool

class ToolRegistry:
    """
    Central Secure Tool Registry enforcing:
    - Strict immutable allowlist of registered tools.
    - Zero arbitrary code execution (no eval, exec, sh, bash, Python script running).
    - Typed Pydantic input & output validation.
    """
    def __init__(self, log_dir: Optional[str] = None):
        self._tools: Dict[str, BaseTool] = {}
        self._register_default_tools(log_dir)

    def _register_default_tools(self, log_dir: Optional[str] = None):
        default_tool_instances = [
            NetworkProbeTool(),
            SandboxedLogReaderTool(log_dir=log_dir),
            KnowledgeBaseTool(),
            EmailClassifierTool(),
            EmailDrafterTool(),
            EmailSenderTool(),
            GmailListTool(),
            SheetAppendTool(),
            ServiceRestartTool(),
            DatabaseDiagnosticTool(),
            AppErrorAnalysisTool(),
            SystemPerformanceDiagnosticTool(),
            NetworkTroubleshootingPlanTool(),
            DocumentRagTool(),
            DriveListTool(),
            BusinessAnalyticsTool(),
            GoogleSheetsListTool(),
            GoogleCalendarListTool(),
            CareerProfileTool(),
        ]
        for tool in default_tool_instances:
            self._tools[tool.name] = tool

    def get_tool(self, tool_name: str) -> BaseTool:
        # Zero arbitrary code execution guard: reject any shell/eval/code invocation attempts
        dangerous_tokens = {"sh", "bash", "zsh", "eval", "exec", "python", "python3", "python_script", "cmd", "cmd.exe", "powershell"}
        cleaned_token = tool_name.lower().strip()
        if cleaned_token in dangerous_tokens or any(re.search(r'\b' + re.escape(bad) + r'\b', cleaned_token) for bad in dangerous_tokens):
            raise SecurityViolation(f"Execution of arbitrary shell or script engine '{tool_name}' is strictly prohibited.")

        if tool_name not in self._tools:
            raise SecurityViolation(
                f"Tool '{tool_name}' is not in the allowlisted tool registry. Allowed tools: {list(self._tools.keys())}"
            )
        return self._tools[tool_name]

    def is_allowlisted(self, tool_name: str) -> bool:
        return tool_name in self._tools

    async def execute_tool(self, tool_name: str, params: Dict[str, Any]) -> Dict[str, Any]:
        tool = self.get_tool(tool_name)
        return await tool.execute(params)

tool_registry = ToolRegistry()
