from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.hmac_auth import verify_internal_hmac
from app.agents.specialists import list_specialists, route_task_to_specialist
from app.tools.registry import tool_registry

router = APIRouter(
    prefix="/ai/agents",
    tags=["Specialist Agents"],
    dependencies=[Depends(verify_internal_hmac)],
)


class AgentRouteRequest(BaseModel):
    task: str = Field(..., min_length=1, max_length=4000)
    preferred_agent: Optional[str] = None
    context: Dict[str, Any] = {}


@router.get("")
async def get_agents_directory():
    specialists = list_specialists()
    for spec in specialists:
        spec["tools_ready"] = all(tool_registry.is_allowlisted(t) for t in spec["supported_tools"])
    return {"success": True, "count": len(specialists), "agents": specialists}


@router.post("/route")
async def route_agent_task(req: AgentRouteRequest):
    specialist = route_task_to_specialist(req.task, req.preferred_agent)
    try:
        tool_call = specialist.prepare_tool_call(req.task, req.context)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    tool_name = tool_call["tool_name"]
    tool_obj = tool_registry.get_tool(tool_name)
    return {
        "success": True,
        "agent_id": specialist.id,
        "agent_name": specialist.name,
        "tool_name": tool_name,
        "tool_params": tool_call["tool_params"],
        "requires_approval": bool(tool_obj.requires_approval),
    }
