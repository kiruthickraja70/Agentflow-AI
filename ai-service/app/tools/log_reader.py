import os
from typing import List, Optional
from pydantic import BaseModel, Field
from app.tools.base import BaseTool, SecurityViolation, ToolExecutionError

MAX_LOG_SIZE_BYTES = 50 * 1024  # 50 KB hard cap

class LogInspectionInput(BaseModel):
    filename: str = Field(..., description="Log filename relative to sandboxed logs directory")
    max_lines: int = Field(default=100, ge=1, le=500)
    error_keyword: Optional[str] = Field(default=None, description="Optional keyword filter (e.g. 'error', 'failed')")

class LogInspectionOutput(BaseModel):
    filename: str
    lines: List[str]
    total_matched: int
    truncated: bool
    byte_count: int

class SandboxedLogReaderTool(BaseTool):
    name = "read_system_log"
    description = "Inspect system and application logs with strict path traversal containment and size limits."
    input_schema = LogInspectionInput
    output_schema = LogInspectionOutput
    requires_approval = False
    is_state_mutating = False

    def __init__(self, log_dir: Optional[str] = None):
        if log_dir is None:
            # Default sandboxed directory in workspace
            base_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
            self.log_dir = os.path.realpath(os.path.join(base_dir, "logs"))
        else:
            self.log_dir = os.path.realpath(log_dir)

        os.makedirs(self.log_dir, exist_ok=True)

    def _resolve_safe_path(self, filename: str) -> str:
        # Anti-Path Traversal Check
        if ".." in filename or filename.startswith("/") or filename.startswith("\\"):
            raise SecurityViolation(f"Path traversal detected in filename '{filename}'. Access denied.")

        target_path = os.path.realpath(os.path.join(self.log_dir, filename))

        # Enforce canonical path containment
        if os.path.commonpath([self.log_dir, target_path]) != self.log_dir:
            raise SecurityViolation(f"Target path '{target_path}' escapes designated log sandbox '{self.log_dir}'.")

        return target_path

    async def _run(self, validated_input: LogInspectionInput) -> LogInspectionOutput:
        target_path = self._resolve_safe_path(validated_input.filename)

        if not os.path.isfile(target_path):
            return LogInspectionOutput(
                filename=validated_input.filename,
                lines=[],
                total_matched=0,
                truncated=False,
                byte_count=0
            )

        lines = []
        truncated = False
        total_bytes = 0
        keyword = validated_input.error_keyword.lower() if validated_input.error_keyword else None

        with open(target_path, "r", encoding="utf-8", errors="replace") as f:
            for raw_line in f:
                line = raw_line.rstrip("\r\n")
                if keyword and keyword not in line.lower():
                    continue

                line_bytes = len(line.encode("utf-8"))
                if total_bytes + line_bytes > MAX_LOG_SIZE_BYTES:
                    truncated = True
                    break

                lines.append(line)
                total_bytes += line_bytes

                if len(lines) >= validated_input.max_lines:
                    break

        return LogInspectionOutput(
            filename=validated_input.filename,
            lines=lines,
            total_matched=len(lines),
            truncated=truncated,
            byte_count=total_bytes
        )
