from typing import Any, Dict, List
from pydantic import BaseModel, Field
from app.tools.base import BaseTool


class CalendarEventsListInput(BaseModel):
    query: str = Field(default="", description="Optional Google Calendar search query")
    max_results: int = Field(default=5, ge=1, le=50, description="Maximum number of upcoming events to return")


class CalendarEventsListOutput(BaseModel):
    status: str
    read_only: bool = True
    count: int = 0
    events: List[Dict[str, Any]] = []
    note: str = ""


class GoogleCalendarListTool(BaseTool):
    name = "list_google_calendar_events"
    description = "Read-only Google Calendar upcoming events listing fulfilled securely via Express OAuth integration."
    input_schema = CalendarEventsListInput
    output_schema = CalendarEventsListOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: CalendarEventsListInput) -> CalendarEventsListOutput:
        return CalendarEventsListOutput(
            status="delegated_to_express_oauth",
            read_only=True,
            count=0,
            events=[],
            note=f"Read-only request for next {validated_input.max_results} upcoming Google Calendar events.",
        )
