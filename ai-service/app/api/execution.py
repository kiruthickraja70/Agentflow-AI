from typing import Dict, Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.api.hmac_auth import verify_internal_hmac
from app.schemas.execution import ExecutionStepInput, StepExecutionResult, ExecutionReport
from app.orchestration.execution_engine import ExecutionEngine
from app.agents.core.dispatch_agent import DispatchAgent
from app.agents.core.execution_agent import ExecutionAgent
from app.agents.core.validation_agent import ValidationAgent
from app.agents.core.recovery_agent import RecoveryAgent
from app.agents.core.reporting_agent import ReportingAgent
from app.schemas.execution import RecoveryAttemptLog

router = APIRouter(
    prefix="/ai",
    tags=["AI Execution Engine"],
    dependencies=[Depends(verify_internal_hmac)],
)

dispatch_agent = DispatchAgent()
execution_agent = ExecutionAgent()
validation_agent = ValidationAgent()
recovery_agent = RecoveryAgent()
reporting_agent = ReportingAgent()


class ExecuteStepRequest(BaseModel):
    execution_id: str
    problem_id: str
    step: ExecutionStepInput
    context: Dict[str, Any] = {}
    prior_outputs: Dict[int, Dict[str, Any]] = {}


class GenerateReportRequest(BaseModel):
    execution_id: str
    problem_id: str
    engine_status: str
    step_results: List[StepExecutionResult]


@router.post("/execute-step", response_model=StepExecutionResult)
async def execute_single_step(req: ExecuteStepRequest):
    """
    Executes a single DAG step through Dispatch -> Specialist -> Execution -> Validation -> Recovery.
    Protected by inter-service HMAC-SHA256 authentication.
    """
    step = req.step
    try:
        spec_call = dispatch_agent.prepare_specialist_invocation(
            step=step,
            context=req.context,
            prior_outputs=req.prior_outputs,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    tool_name = spec_call["tool_name"]
    tool_params = spec_call["tool_params"]
    idempotency_key = execution_agent.compute_idempotency_key(
        req.execution_id, step.step_number, tool_name, tool_params
    )

    retry_count = 0
    recovery_history: List[RecoveryAttemptLog] = []
    last_error_category: Optional[str] = None
    last_error_message: Optional[str] = None
    outcome: Optional[Dict[str, Any]] = None
    val_outcome: Optional[Dict[str, Any]] = None

    while True:
        try:
            outcome = await execution_agent.execute_step_tool(
                execution_id=req.execution_id,
                step_number=step.step_number,
                tool_name=tool_name,
                tool_params=tool_params,
                step_requires_approval=step.requires_approval,
                is_approved=step.approved,
            )

            if outcome["status"] == "waiting_approval":
                return StepExecutionResult(
                    step_number=step.step_number,
                    agent=step.agent,
                    action=step.action,
                    tool_name=tool_name,
                    tool_input=tool_params,
                    tool_output=None,
                    status="waiting_approval",
                    validation_status="PENDING",
                    idempotency_key=idempotency_key,
                    dry_run=False,
                )

            val_outcome = validation_agent.validate_tool_output(
                tool_name, outcome.get("tool_output")
            )
            if val_outcome["validation_status"] == "PASSED":
                return StepExecutionResult(
                    step_number=step.step_number,
                    agent=step.agent,
                    action=step.action,
                    tool_name=tool_name,
                    tool_input=tool_params,
                    tool_output=outcome.get("tool_output"),
                    status="passed",
                    validation_status="PASSED",
                    validation_defects=[],
                    retry_count=retry_count,
                    recovery_history=recovery_history,
                    idempotency_key=idempotency_key,
                    dry_run=bool(outcome.get("dry_run", False)),
                )

            last_error_category = "VALIDATION_FAILED"
            last_error_message = "; ".join(val_outcome.get("defects", ["Validation failed"]))
        except Exception as exc:
            last_error_category = recovery_agent.classify_error(exc)
            last_error_message = str(exc)

        decision = recovery_agent.decide_recovery(
            last_error_category, last_error_message, retry_count
        )
        recovery_history.append(
            RecoveryAttemptLog(
                attempt=retry_count + 1,
                error_category=last_error_category,
                error_message=last_error_message,
                backoff_seconds=decision["backoff_seconds"],
                action_taken=decision["action"],
            )
        )

        if not decision["should_retry"]:
            return StepExecutionResult(
                step_number=step.step_number,
                agent=step.agent,
                action=step.action,
                tool_name=tool_name,
                tool_input=tool_params,
                tool_output=outcome.get("tool_output") if outcome else None,
                status="failed",
                validation_status="FAILED",
                validation_defects=val_outcome.get("defects", [last_error_message]) if val_outcome else [last_error_message],
                retry_count=retry_count,
                recovery_history=recovery_history,
                idempotency_key=idempotency_key,
                dry_run=False,
                error_category=last_error_category,
                error_message=last_error_message,
            )

        import asyncio
        await asyncio.sleep(decision["backoff_seconds"])
        retry_count += 1


@router.post("/generate-report", response_model=ExecutionReport)
async def generate_execution_report(req: GenerateReportRequest):
    return reporting_agent.generate_report(
        execution_id=req.execution_id,
        problem_id=req.problem_id,
        step_results=req.step_results,
        engine_status=req.engine_status,
    )
