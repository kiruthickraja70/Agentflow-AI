from typing import List, Dict, Any
from app.schemas.execution import StepExecutionResult, ExecutionReport

class ReportingAgent:
    name = "Reporting Agent"

    def generate_report(
        self,
        execution_id: str,
        problem_id: str,
        step_results: List[StepExecutionResult],
        engine_status: str,
    ) -> ExecutionReport:
        completed_steps = [r.step_number for r in step_results if r.status == "passed"]
        failed_steps = [r.step_number for r in step_results if r.status == "failed"]
        waiting_steps = [r.step_number for r in step_results if r.status == "waiting_approval"]

        evidence: List[Dict[str, Any]] = []
        recovery_history: List[Dict[str, Any]] = []

        for r in step_results:
            if r.tool_output is not None:
                evidence.append({
                    "step_number": r.step_number,
                    "agent": r.agent,
                    "tool_name": r.tool_name,
                    "dry_run": r.dry_run,
                    "validation_status": r.validation_status,
                    "output": r.tool_output,
                })
            for rec in r.recovery_history:
                recovery_history.append({
                    "step_number": r.step_number,
                    "attempt": rec.attempt,
                    "error_category": rec.error_category,
                    "error_message": rec.error_message,
                    "backoff_seconds": rec.backoff_seconds,
                    "action_taken": rec.action_taken,
                })

        if engine_status == "WAITING_APPROVAL" or waiting_steps:
            resolution_status = "waiting_approval"
            summary = (
                f"Execution paused at step(s) {waiting_steps} awaiting explicit human approval. "
                f"Completed {len(completed_steps)} step(s) prior to pause."
            )
        elif failed_steps and completed_steps:
            resolution_status = "partially_resolved"
            summary = (
                f"Execution partially completed: {len(completed_steps)} step(s) passed, "
                f"{len(failed_steps)} step(s) failed ({failed_steps})."
            )
        elif failed_steps and not completed_steps:
            resolution_status = "failed"
            summary = f"Execution failed: {len(failed_steps)} step(s) failed ({failed_steps})."
        elif completed_steps:
            dry_run_count = sum(1 for r in step_results if r.dry_run)
            dry_note = f" ({dry_run_count} step(s) executed in safe dry-run mode)" if dry_run_count else ""
            resolution_status = "resolved"
            summary = f"All {len(completed_steps)} execution step(s) completed and passed validation{dry_note}."
        else:
            resolution_status = "failed"
            summary = "No steps were executed."

        return ExecutionReport(
            execution_id=execution_id,
            problem_id=problem_id,
            resolution_status=resolution_status,
            summary=summary,
            completed_steps=completed_steps,
            failed_steps=failed_steps,
            waiting_approval_steps=waiting_steps,
            evidence=evidence,
            recovery_history=recovery_history,
        )
