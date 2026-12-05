from typing import TypedDict, List, Dict, Any, Optional
from langgraph.graph import StateGraph, END
from app.schemas.problem import ProblemAnalyzeRequest, ProblemAnalyzeResponse, ProblemPlanRequest, ProblemPlanResponse
from app.agents.core.understanding_agent import UnderstandingAgent
from app.agents.core.planner_agent import PlannerAgent

class ProblemWorkflowState(TypedDict):
    problem_id: str
    title: str
    description: str
    category: str
    attachments: List[Dict[str, Any]]
    analysis: Optional[Dict[str, Any]]
    plan: Optional[Dict[str, Any]]

understanding_agent = UnderstandingAgent()
planner_agent = PlannerAgent()

async def understanding_node(state: ProblemWorkflowState) -> Dict[str, Any]:
    req = ProblemAnalyzeRequest(
        problem_id=state["problem_id"],
        title=state["title"],
        description=state["description"],
        category=state.get("category", "general"),
        attachments=state.get("attachments", [])
    )
    res = await understanding_agent.analyze(req)
    return {"analysis": res.dict(), "category": res.category}

def planner_node(state: ProblemWorkflowState) -> Dict[str, Any]:
    category = state.get("category", "general")
    analysis = state.get("analysis", {})
    req = ProblemPlanRequest(
        problem_id=state["problem_id"],
        title=state["title"],
        description=state["description"],
        category=category,
        requirements=analysis.get("requirements", [])
    )
    res = planner_agent.create_plan(req)
    return {"plan": res.dict()}

def build_problem_graph() -> Any:
    workflow = StateGraph(ProblemWorkflowState)
    workflow.add_node("understanding", understanding_node)
    workflow.add_node("planner", planner_node)

    workflow.set_entry_point("understanding")
    workflow.add_edge("understanding", "planner")
    workflow.add_edge("planner", END)

    return workflow.compile()

problem_graph = build_problem_graph()
