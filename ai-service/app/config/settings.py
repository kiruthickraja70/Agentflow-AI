from pydantic_settings import BaseSettings
from typing import List
import os

class Settings(BaseSettings):
    AI_SERVICE_PORT: int = 8000
    ENVIRONMENT: str = "development"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_MAX_RETRIES: int = 2
    GEMINI_REQUEST_TIMEOUT_MS: int = 20000
    GEMINI_TOTAL_DEADLINE_SECONDS: float = 60.0
    OPENROUTER_API_KEY: str = ""
    INTERNAL_API_SECRET: str = ""
    QDRANT_URL: str = "http://localhost:6333"
    QDRANT_API_KEY: str = ""
    QDRANT_LOCAL_PATH: str = ""
    QDRANT_COLLECTION_NAME: str = "agentflow_documents"
    EMBEDDING_MODEL: str = "gemini-embedding-001"
    EMBEDDING_DIMENSIONS: int = 3072
    CHUNK_SIZE_CHARS: int = 1200
    CHUNK_OVERLAP_CHARS: int = 200
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True
    CORS_ORIGINS: List[str] = ["http://localhost:5173", "http://localhost:5000"]

    class Config:
        env_file = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), ".env")
        env_file_encoding = "utf-8"
        extra = "ignore"

settings = Settings()
