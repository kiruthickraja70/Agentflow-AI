from fastapi import APIRouter, HTTPException
from app.schemas.problem import ProblemAnalyzeRequest, ProblemAnalyzeResponse, ProblemPlanRequest, ProblemPlanResponse
from app.agents.core.understanding_agent import UnderstandingAgent
from app.agents.core.planner_agent import PlannerAgent
from app.orchestration.problem_workflow import problem_graph

router = APIRouter(prefix="/ai", tags=["AI Problem Resolution"])
understanding_agent = UnderstandingAgent()
planner_agent = PlannerAgent()

@router.post("/analyze", response_model=ProblemAnalyzeResponse)
async def analyze_problem(req: ProblemAnalyzeRequest):
    try:
        return await understanding_agent.analyze(req)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Understanding Agent failed: {str(e)}")

@router.post("/plan", response_model=ProblemPlanResponse)
async def plan_problem(req: ProblemPlanRequest):
    try:
        return planner_agent.create_plan(req)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Planner Agent failed: {str(e)}")

@router.post("/orchestrate")
async def orchestrate_problem(req: ProblemAnalyzeRequest):
    try:
        initial_state = {
            "problem_id": req.problem_id,
            "title": req.title,
            "description": req.description,
            "category": req.category or "general",
            "attachments": [a.dict() for a in req.attachments] if req.attachments else [],
            "analysis": None,
            "plan": None
        }
        result = await problem_graph.ainvoke(initial_state)
        return {
            "success": True,
            "problem_id": req.problem_id,
            "analysis": result.get("analysis"),
            "plan": result.get("plan")
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Problem workflow orchestration failed: {str(e)}")
