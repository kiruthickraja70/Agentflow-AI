import asyncio
from typing import TypedDict, List, Dict, Any, Optional, Callable, Awaitable
from langgraph.graph import StateGraph, END

from app.schemas.execution import (
    ExecutionRunRequest,
    ExecutionStepInput,
    StepExecutionResult,
    RecoveryAttemptLog,
    ExecutionReport,
)
from app.tools.registry import ToolRegistry, tool_registry as default_registry
from app.agents.core.dispatch_agent import DispatchAgent
from app.agents.core.execution_agent import ExecutionAgent
from app.agents.core.validation_agent import ValidationAgent
from app.agents.core.recovery_agent import RecoveryAgent
from app.agents.core.reporting_agent import ReportingAgent


class ExecutionGraphState(TypedDict):
    execution_id: str
    problem_id: str
    plan_id: str
    user_id: str
    context: Dict[str, Any]
    steps: List[Dict[str, Any]]
    approved_steps: List[int]
    completed_steps: List[int]
    failed_steps: List[int]
    waiting_steps: List[int]
    prior_outputs: Dict[int, Dict[str, Any]]
    step_results: List[Dict[str, Any]]
    active_step: Optional[Dict[str, Any]]
    specialist_call: Optional[Dict[str, Any]]
    exec_outcome: Optional[Dict[str, Any]]
    validation_outcome: Optional[Dict[str, Any]]
    current_retry_count: int
    current_recovery_history: List[Dict[str, Any]]
    recovery_decision: Optional[Dict[str, Any]]
    last_error_category: Optional[str]
    last_error_message: Optional[str]
    status: str
    final_report: Optional[Dict[str, Any]]


class ExecutionEngine:
    def __init__(
        self,
        registry: Optional[ToolRegistry] = None,
        sleep_fn: Optional[Callable[[float], Awaitable[None]]] = None,
        recovery_agent: Optional[RecoveryAgent] = None,
    ):
        self.registry = registry or default_registry
        self.sleep_fn = sleep_fn or asyncio.sleep
        self.dispatch_agent = DispatchAgent()
        self.execution_agent = ExecutionAgent(registry=self.registry)
        self.validation_agent = ValidationAgent(registry=self.registry)
        self.recovery_agent = recovery_agent or RecoveryAgent()
        self.reporting_agent = ReportingAgent()
        self.graph = self._build_graph()

    def _build_graph(self):
        workflow = StateGraph(ExecutionGraphState)

        workflow.add_node("dispatch", self._dispatch_node)
        workflow.add_node("specialist", self._specialist_node)
        workflow.add_node("execute", self._execution_node)
        workflow.add_node("validate", self._validation_node)
        workflow.add_node("recover", self._recovery_node)
        workflow.add_node("report", self._reporting_node)

        workflow.set_entry_point("dispatch")

        workflow.add_conditional_edges(
            "dispatch",
            self._route_after_dispatch,
            {"specialist": "specialist", "report": "report"},
        )
        workflow.add_edge("specialist", "execute")
        workflow.add_conditional_edges(
            "execute",
            self._route_after_execution,
            {"validate": "validate", "recover": "recover", "report": "report"},
        )
        workflow.add_conditional_edges(
            "validate",
            self._route_after_validation,
            {"dispatch": "dispatch", "recover": "recover"},
        )
        workflow.add_conditional_edges(
            "recover",
            self._route_after_recovery,
            {"execute": "execute", "dispatch": "dispatch"},
        )
        workflow.add_edge("report", END)

        return workflow.compile()

    def _dispatch_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        steps = [ExecutionStepInput(**s) for s in state["steps"]]
        completed = list(state["completed_steps"])
        failed = list(state["failed_steps"])
        waiting = list(state["waiting_steps"])
        step_results = list(state["step_results"])

        next_step, newly_blocked = self.dispatch_agent.resolve_next_step(
            steps, completed, failed, waiting
        )

        # Record any steps blocked by failed prerequisites
        for b in newly_blocked:
            failed.append(b.step_number)
            res = StepExecutionResult(
                step_number=b.step_number,
                agent=b.agent,
                action=b.action,
                status="failed",
                validation_status="FAILED",
                validation_defects=[f"Blocked due to failed dependency step(s): {b.depends_on}"],
                error_category="DEPENDENCY_FAILED",
                error_message="Prerequisite step failed.",
            )
            step_results.append(res.model_dump())

        if next_step is None:
            new_status = "WAITING_APPROVAL" if waiting else ("FAILED" if failed and not completed else "COMPLETED")
            return {
                "active_step": None,
                "failed_steps": failed,
                "step_results": step_results,
                "status": new_status,
            }

        return {
            "active_step": next_step.model_dump(),
            "failed_steps": failed,
            "step_results": step_results,
            "current_retry_count": 0,
            "current_recovery_history": [],
            "exec_outcome": None,
            "validation_outcome": None,
            "recovery_decision": None,
            "last_error_category": None,
            "last_error_message": None,
            "status": "RUNNING",
        }

    def _specialist_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        step = ExecutionStepInput(**state["active_step"])
        specialist_call = self.dispatch_agent.prepare_specialist_invocation(
            step=step,
            context=state["context"],
            prior_outputs=state["prior_outputs"],
        )
        return {"specialist_call": specialist_call}

    async def _execution_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        step = ExecutionStepInput(**state["active_step"])
        spec_call = state["specialist_call"]
        tool_name = spec_call["tool_name"]
        tool_params = spec_call["tool_params"]
        is_approved = step.approved or (step.step_number in state["approved_steps"])

        try:
            outcome = await self.execution_agent.execute_step_tool(
                execution_id=state["execution_id"],
                step_number=step.step_number,
                tool_name=tool_name,
                tool_params=tool_params,
                step_requires_approval=step.requires_approval,
                is_approved=is_approved,
            )

            if outcome["status"] == "waiting_approval":
                waiting = list(state["waiting_steps"])
                waiting.append(step.step_number)
                step_results = list(state["step_results"])
                res = StepExecutionResult(
                    step_number=step.step_number,
                    agent=step.agent,
                    action=step.action,
                    tool_name=tool_name,
                    tool_input=tool_params,
                    tool_output=None,
                    status="waiting_approval",
                    validation_status="PENDING",
                    idempotency_key=outcome["idempotency_key"],
                    dry_run=False,
                )
                step_results.append(res.model_dump())
                return {
                    "exec_outcome": outcome,
                    "waiting_steps": waiting,
                    "step_results": step_results,
                    "status": "WAITING_APPROVAL",
                }

            return {"exec_outcome": outcome}

        except Exception as exc:
            err_cat = self.recovery_agent.classify_error(exc)
            return {
                "exec_outcome": {
                    "status": "error",
                    "tool_name": tool_name,
                    "tool_input": tool_params,
                    "tool_output": None,
                    "idempotency_key": self.execution_agent.compute_idempotency_key(
                        state["execution_id"], step.step_number, tool_name, tool_params
                    ),
                },
                "last_error_category": err_cat,
                "last_error_message": str(exc),
            }

    def _validation_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        step = ExecutionStepInput(**state["active_step"])
        outcome = state["exec_outcome"]
        tool_name = outcome["tool_name"]
        tool_output = outcome.get("tool_output")

        val = self.validation_agent.validate_tool_output(tool_name, tool_output)

        if val["validation_status"] == "PASSED":
            completed = list(state["completed_steps"])
            completed.append(step.step_number)
            prior_outputs = dict(state["prior_outputs"])
            prior_outputs[step.step_number] = tool_output
            step_results = list(state["step_results"])
            res = StepExecutionResult(
                step_number=step.step_number,
                agent=step.agent,
                action=step.action,
                tool_name=tool_name,
                tool_input=outcome.get("tool_input"),
                tool_output=tool_output,
                status="passed",
                validation_status="PASSED",
                validation_defects=[],
                retry_count=state["current_retry_count"],
                recovery_history=[RecoveryAttemptLog(**r) for r in state["current_recovery_history"]],
                idempotency_key=outcome.get("idempotency_key"),
                dry_run=bool(outcome.get("dry_run", False)),
            )
            step_results.append(res.model_dump())
            return {
                "validation_outcome": val,
                "completed_steps": completed,
                "prior_outputs": prior_outputs,
                "step_results": step_results,
            }

        return {
            "validation_outcome": val,
            "last_error_category": "VALIDATION_FAILED",
            "last_error_message": "; ".join(val["defects"]),
        }

    async def _recovery_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        step = ExecutionStepInput(**state["active_step"])
        err_cat = state.get("last_error_category") or "API_FAILURE"
        err_msg = state.get("last_error_message") or "Unknown error"
        retry_count = state["current_retry_count"]

        decision = self.recovery_agent.decide_recovery(err_cat, err_msg, retry_count)
        history = list(state["current_recovery_history"])

        log_entry = RecoveryAttemptLog(
            attempt=retry_count + 1,
            error_category=err_cat,
            error_message=err_msg,
            backoff_seconds=decision["backoff_seconds"],
            action_taken=decision["action"],
        )
        history.append(log_entry.model_dump())

        if decision["should_retry"]:
            if decision["backoff_seconds"] > 0:
                await self.sleep_fn(decision["backoff_seconds"])
            return {
                "recovery_decision": decision,
                "current_retry_count": retry_count + 1,
                "current_recovery_history": history,
            }

        # Escalate: mark step as failed and persist result
        failed = list(state["failed_steps"])
        failed.append(step.step_number)
        step_results = list(state["step_results"])
        outcome = state.get("exec_outcome") or {}
        val_outcome = state.get("validation_outcome") or {}

        res = StepExecutionResult(
            step_number=step.step_number,
            agent=step.agent,
            action=step.action,
            tool_name=outcome.get("tool_name"),
            tool_input=outcome.get("tool_input"),
            tool_output=outcome.get("tool_output"),
            status="failed",
            validation_status="FAILED",
            validation_defects=val_outcome.get("defects", [err_msg]),
            retry_count=retry_count,
            recovery_history=[RecoveryAttemptLog(**r) for r in history],
            idempotency_key=outcome.get("idempotency_key"),
            dry_run=False,
            error_category=err_cat,
            error_message=err_msg,
        )
        step_results.append(res.model_dump())

        return {
            "recovery_decision": decision,
            "current_recovery_history": history,
            "failed_steps": failed,
            "step_results": step_results,
        }

    def _reporting_node(self, state: ExecutionGraphState) -> Dict[str, Any]:
        results = [StepExecutionResult(**r) for r in state["step_results"]]
        report = self.reporting_agent.generate_report(
            execution_id=state["execution_id"],
            problem_id=state["problem_id"],
            step_results=results,
            engine_status=state["status"],
        )
        return {"final_report": report.model_dump()}

    @staticmethod
    def _route_after_dispatch(state: ExecutionGraphState) -> str:
        return "report" if state["active_step"] is None else "specialist"

    @staticmethod
    def _route_after_execution(state: ExecutionGraphState) -> str:
        if state["status"] == "WAITING_APPROVAL":
            return "report"
        outcome = state.get("exec_outcome") or {}
        if outcome.get("status") == "error":
            return "recover"
        return "validate"

    @staticmethod
    def _route_after_validation(state: ExecutionGraphState) -> str:
        val = state.get("validation_outcome") or {}
        return "dispatch" if val.get("validation_status") == "PASSED" else "recover"

    @staticmethod
    def _route_after_recovery(state: ExecutionGraphState) -> str:
        decision = state.get("recovery_decision") or {}
        return "execute" if decision.get("should_retry") else "dispatch"

    async def run(self, req: ExecutionRunRequest) -> Dict[str, Any]:
        initial_state: ExecutionGraphState = {
            "execution_id": req.execution_id,
            "problem_id": req.problem_id,
            "plan_id": req.plan_id,
            "user_id": req.user_id,
            "context": req.context,
            "steps": [s.model_dump() for s in req.steps],
            "approved_steps": list(req.approved_steps),
            "completed_steps": [],
            "failed_steps": [],
            "waiting_steps": [],
            "prior_outputs": {},
            "step_results": [],
            "active_step": None,
            "specialist_call": None,
            "exec_outcome": None,
            "validation_outcome": None,
            "current_retry_count": 0,
            "current_recovery_history": [],
            "recovery_decision": None,
            "last_error_category": None,
            "last_error_message": None,
            "status": "RUNNING",
            "final_report": None,
        }
        return await self.graph.ainvoke(initial_state)
