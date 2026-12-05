from typing import List, Dict, Any, Optional, Tuple
from app.schemas.execution import ExecutionStepInput
from app.agents.specialists import get_specialist

class DispatchAgent:
    name = "Dispatch Agent"

    def resolve_next_step(
        self,
        steps: List[ExecutionStepInput],
        completed_steps: List[int],
        failed_steps: List[int],
        waiting_steps: List[int],
    ) -> Tuple[Optional[ExecutionStepInput], List[ExecutionStepInput]]:
        """
        Resolves DAG dependencies.
        Returns (next_ready_step, newly_blocked_steps).
        """
        done_or_pending = set(completed_steps) | set(failed_steps) | set(waiting_steps)
        completed_set = set(completed_steps)
        failed_set = set(failed_steps)

        blocked: List[ExecutionStepInput] = []
        ready_step: Optional[ExecutionStepInput] = None

        for step in steps:
            if step.step_number in done_or_pending:
                continue

            deps = set(step.depends_on or [])
            # If any prerequisite step failed, this step is blocked
            if deps.intersection(failed_set):
                blocked.append(step)
                continue

            # Ready only if all dependencies are completed
            if deps.issubset(completed_set):
                if ready_step is None:
                    ready_step = step

        return ready_step, blocked

    def prepare_specialist_invocation(
        self,
        step: ExecutionStepInput,
        context: Dict[str, Any],
        prior_outputs: Dict[int, Dict[str, Any]],
    ) -> Dict[str, Any]:
        """
        Selects the specialist agent and formulates typed tool parameters
        enriched with validated outputs from prerequisite steps.
        """
        enriched_context = dict(context or {})
        enriched_context["prior_outputs"] = {
            str(k): v for k, v in prior_outputs.items() if k in (step.depends_on or [])
        }

        if step.tool_name and step.tool_params is not None:
            return {
                "agent_selected": step.agent,
                "tool_name": step.tool_name,
                "tool_params": step.tool_params,
            }

        specialist = get_specialist(step.agent)
        if specialist is not None:
            tool_call = specialist.prepare_tool_call(step.action, enriched_context)
            return {
                "agent_selected": specialist.name,
                "tool_name": tool_call["tool_name"],
                "tool_params": tool_call["tool_params"],
            }

        # Core non-specialist steps (e.g., Understanding / Reporting / Validation review)
        return {
            "agent_selected": step.agent,
            "tool_name": "query_knowledge_base",
            "tool_params": {
                "query": f"{step.action} {step.description}",
                "category": enriched_context.get("category", "it_support"),
            },
        }
