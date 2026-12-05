from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
from datetime import datetime

class ExecutionStepInput(BaseModel):
    step_number: int
    agent: str
    action: str
    description: str
    depends_on: List[int] = []
    requires_approval: bool = False
    approval_reason: Optional[str] = None
    approved: bool = False
    tool_name: Optional[str] = None
    tool_params: Optional[Dict[str, Any]] = None

class RecoveryAttemptLog(BaseModel):
    attempt: int
    error_category: str
    error_message: str
    backoff_seconds: float
    action_taken: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class StepExecutionResult(BaseModel):
    step_number: int
    agent: str
    action: str
    tool_name: Optional[str] = None
    tool_input: Optional[Dict[str, Any]] = None
    tool_output: Optional[Dict[str, Any]] = None
    status: str  # "passed" | "failed" | "waiting_approval" | "skipped"
    validation_status: str  # "PASSED" | "FAILED" | "PENDING"
    validation_defects: List[str] = []
    retry_count: int = 0
    recovery_history: List[RecoveryAttemptLog] = []
    idempotency_key: Optional[str] = None
    dry_run: bool = False
    error_category: Optional[str] = None
    error_message: Optional[str] = None

class ExecutionRunRequest(BaseModel):
    execution_id: str
    problem_id: str
    plan_id: str
    user_id: str
    context: Dict[str, Any] = {}
    steps: List[ExecutionStepInput]
    approved_steps: List[int] = []

class ExecutionReport(BaseModel):
    execution_id: str
    problem_id: str
    resolution_status: str  # "resolved" | "partially_resolved" | "failed" | "waiting_approval"
    summary: str
    completed_steps: List[int]
    failed_steps: List[int]
    waiting_approval_steps: List[int] = []
    evidence: List[Dict[str, Any]]
    recovery_history: List[Dict[str, Any]]
    generated_at: datetime = Field(default_factory=datetime.utcnow)
