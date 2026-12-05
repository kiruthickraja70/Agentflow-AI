from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
from datetime import datetime

class AttachmentItem(BaseModel):
    filename: str
    path: Optional[str] = None
    mime_type: Optional[str] = None
    size: Optional[int] = None

class ProblemAnalyzeRequest(BaseModel):
    problem_id: str
    title: str
    description: str
    category: Optional[str] = "general"
    attachments: Optional[List[AttachmentItem]] = []

class ProblemAnalyzeResponse(BaseModel):
    problem_id: str
    category: str
    detected_intent: str
    requirements: List[str]
    missing_information: List[str]
    clarification_questions: List[str]
    recommended_specialists: List[str]
    confidence_score: float
    source: str = "deterministic_fallback"  # "gemini" or "deterministic_fallback"
    gemini_model: Optional[str] = None
    llm_status: Optional[str] = None
    analysis_timestamp: datetime = Field(default_factory=datetime.utcnow)

class ExecutionStep(BaseModel):
    step_number: int
    agent: str
    action: str
    description: str
    depends_on: List[int] = []
    requires_approval: bool = False
    approval_reason: Optional[str] = None

class ProblemPlanRequest(BaseModel):
    problem_id: str
    title: str
    description: str
    category: str
    requirements: Optional[List[str]] = []
    clarification_answers: Optional[Dict[str, str]] = {}

class ProblemPlanResponse(BaseModel):
    problem_id: str
    plan_id: str
    selected_agents: List[str]
    steps: List[ExecutionStep]
    estimated_duration_seconds: int
    requires_human_approval: bool
    approval_summary: Optional[str] = None
    plan_timestamp: datetime = Field(default_factory=datetime.utcnow)
