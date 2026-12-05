from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config.settings import settings
from app.api.health import router as health_router
from app.api.problems import router as problems_router
from app.api.execution import router as execution_router
from app.api.documents import router as documents_router
from app.api.agents import router as agents_router

app = FastAPI(
    title="Agentflow AI Engine",
    description="Multi-Agent Orchestration & RAG Engine for Agentflow AI",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router, prefix="/api/v1")
app.include_router(problems_router, prefix="/api/v1")
app.include_router(execution_router, prefix="/api/v1")
app.include_router(documents_router, prefix="/api/v1")
app.include_router(agents_router, prefix="/api/v1")
app.include_router(health_router) # also top-level /health

@app.get("/")
async def root():
    return {
        "service": "Agentflow AI Engine",
        "status": "online",
        "docs_url": "/docs"
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=settings.AI_SERVICE_PORT, reload=True)
