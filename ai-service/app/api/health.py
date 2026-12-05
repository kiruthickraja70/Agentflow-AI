from fastapi import APIRouter
from app.schemas.common import HealthResponse
from app.config.settings import settings

router = APIRouter(tags=["Health"])

@router.get("/health", response_model=HealthResponse)
async def get_health():
    return HealthResponse(
        status="healthy",
        service="agentflow-ai-engine",
        version="1.0.0",
        environment=settings.ENVIRONMENT
    )
