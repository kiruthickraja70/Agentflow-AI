import csv
import io
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field
from app.tools.base import BaseTool


class SheetsListInput(BaseModel):
    query: str = Field(default="", description="Optional Google Sheets name filter")
    max_results: int = Field(default=5, ge=1, le=50, description="Maximum number of spreadsheets to return")


class SheetsListOutput(BaseModel):
    status: str
    read_only: bool = True
    count: int = 0
    spreadsheets: List[Dict[str, Any]] = []
    note: str = ""


class GoogleSheetsListTool(BaseTool):
    name = "list_google_sheets"
    description = "Read-only Google Sheets spreadsheet listing fulfilled securely via Express OAuth integration."
    input_schema = SheetsListInput
    output_schema = SheetsListOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: SheetsListInput) -> SheetsListOutput:
        return SheetsListOutput(
            status="delegated_to_express_oauth",
            read_only=True,
            count=0,
            spreadsheets=[],
            note=f"Read-only request for latest {validated_input.max_results} Google Sheets spreadsheets.",
        )


class BusinessAnalysisInput(BaseModel):
    csv_content: Optional[str] = Field(default=None, description="Raw CSV text for analysis")
    rows: Optional[List[Dict[str, Any]]] = Field(default=None, description="Structured tabular rows")
    metric_column: Optional[str] = Field(default=None)
    label_column: Optional[str] = Field(default=None)
    title: str = Field(default="Business Metrics Report")


class BusinessAnalysisOutput(BaseModel):
    title: str
    row_count: int
    columns: List[str]
    numeric_metrics: Dict[str, Dict[str, float]]
    summary: str
    chart_data: Dict[str, Any]


class BusinessAnalyticsTool(BaseTool):
    name = "analyze_business_data"
    description = "Computes business metrics, summaries, and chart-ready analytical data from CSV or tabular rows."
    input_schema = BusinessAnalysisInput
    output_schema = BusinessAnalysisOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: BusinessAnalysisInput) -> BusinessAnalysisOutput:
        records: List[Dict[str, Any]] = []
        if validated_input.rows:
            records = list(validated_input.rows)
        elif validated_input.csv_content and validated_input.csv_content.strip():
            reader = csv.DictReader(io.StringIO(validated_input.csv_content.strip()))
            records = [dict(r) for r in reader]

        if not records:
            return BusinessAnalysisOutput(
                title=validated_input.title,
                row_count=0,
                columns=[],
                numeric_metrics={},
                summary="No tabular rows provided for business analysis.",
                chart_data={"chart_type": "bar", "labels": [], "datasets": []},
            )

        columns = list(records[0].keys())
        numeric_metrics: Dict[str, Dict[str, float]] = {}

        for col in columns:
            vals: List[float] = []
            for row in records:
                raw = row.get(col)
                if raw is None or raw == "":
                    continue
                try:
                    vals.append(float(str(raw).replace(",", "").replace("$", "")))
                except ValueError:
                    pass
            if vals and len(vals) == len([r for r in records if r.get(col) not in (None, "")]):
                numeric_metrics[col] = {
                    "sum": round(sum(vals), 2),
                    "avg": round(sum(vals) / len(vals), 2),
                    "min": round(min(vals), 2),
                    "max": round(max(vals), 2),
                }

        label_col = validated_input.label_column if validated_input.label_column in columns else columns[0]
        metric_col = (
            validated_input.metric_column
            if validated_input.metric_column in numeric_metrics
            else (next(iter(numeric_metrics.keys()), None))
        )

        labels = [str(r.get(label_col, f"Row {i+1}")) for i, r in enumerate(records[:20])]
        datasets = []
        if metric_col:
            series = []
            for r in records[:20]:
                try:
                    series.append(float(str(r.get(metric_col, 0)).replace(",", "").replace("$", "")))
                except ValueError:
                    series.append(0.0)
            datasets.append({"label": metric_col, "data": series})

        metric_highlights = ", ".join(
            f"{k}: sum={v['sum']}, avg={v['avg']}" for k, v in numeric_metrics.items()
        )
        summary = (
            f"{validated_input.title}: Analyzed {len(records)} rows across {len(columns)} columns."
            + (f" Key metrics — {metric_highlights}." if metric_highlights else "")
        )

        return BusinessAnalysisOutput(
            title=validated_input.title,
            row_count=len(records),
            columns=columns,
            numeric_metrics=numeric_metrics,
            summary=summary,
            chart_data={
                "chart_type": "bar",
                "label_column": label_col,
                "labels": labels,
                "datasets": datasets,
            },
        )
