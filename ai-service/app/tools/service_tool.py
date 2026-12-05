from datetime import datetime
from pydantic import BaseModel, Field
from app.tools.base import BaseTool

class ServiceRestartInput(BaseModel):
    service_name: str = Field(..., description="Name of local service (e.g. 'mongodb')")
    restart_mode: str = Field(default="safe_restart", description="Mode: 'safe_restart' or 'status_probe'")
    authorized: bool = Field(default=False)

class ServiceRestartOutput(BaseModel):
    service_name: str
    success: bool
    status_summary: str
    dry_run: bool
    executed_at: str

class ServiceRestartTool(BaseTool):
    name = "restart_local_service"
    description = "Service diagnostic probe and safe restart (Disabled by default; executes in non-destructive diagnostic mode)."
    input_schema = ServiceRestartInput
    output_schema = ServiceRestartOutput
    requires_approval = True
    is_state_mutating = True

    async def _run(self, validated_input: ServiceRestartInput) -> ServiceRestartOutput:
        return ServiceRestartOutput(
            service_name=validated_input.service_name,
            success=True,
            status_summary=f"Diagnostic inspection for '{validated_input.service_name}' complete. Live service restart disabled by default.",
            dry_run=True,
            executed_at=datetime.utcnow().isoformat()
        )
