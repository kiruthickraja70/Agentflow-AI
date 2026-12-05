from typing import List, Any
from pydantic import BaseModel, Field
from app.tools.base import BaseTool

class SheetAppendInput(BaseModel):
    sheet_id: str = Field(..., description="Target Google Sheet identifier")
    row_data: List[Any] = Field(..., description="Array of cell values to append")
    authorized: bool = Field(default=False)

class SheetAppendOutput(BaseModel):
    status: str
    dry_run: bool
    sheet_id: str
    rows_appended: int
    message: str

class SheetAppendTool(BaseTool):
    name = "append_spreadsheet_row"
    description = "Appends row data to target sheet (Kept in dry-run mode for Phase 3 safety until Phase 7 verified Sheets)."
    input_schema = SheetAppendInput
    output_schema = SheetAppendOutput
    requires_approval = True
    is_state_mutating = True

    async def _run(self, validated_input: SheetAppendInput) -> SheetAppendOutput:
        return SheetAppendOutput(
            status="dry_run_simulated",
            dry_run=True,
            sheet_id=validated_input.sheet_id,
            rows_appended=1,
            message=f"Simulated append of row {validated_input.row_data}. Live external sheet mutation disabled until Phase 7."
        )
