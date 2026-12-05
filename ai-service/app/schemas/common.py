from pydantic import BaseModel, Field
from typing import Optional, Any, Dict, List
from datetime import datetime

class BaseResponse(BaseModel):
    success: bool = True
    message: Optional[str] = None
    data: Optional[Any] = None
    error: Optional[str] = None
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class HealthResponse(BaseModel):
    status: str = "healthy"
    service: str = "agentflow-ai-engine"
    version: str = "1.0.0"
    environment: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)
