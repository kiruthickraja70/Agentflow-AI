import asyncio
import random
from typing import List, Optional
from google import genai
from google.genai import types
from app.config.settings import settings


class EmbeddingError(Exception):
    """Sanitized embedding generation error."""


class EmbeddingService:
    """
    Async-safe Gemini embedding generator with bounded exponential backoff + jitter
    for transient rate-limit/5xx errors, and immediate failure on permanent errors.
    """

    DEPRECATED_EMBEDDING_MODELS = {"embedding-001", "models/embedding-001"}

    def __init__(
        self,
        model: Optional[str] = None,
        expected_dimensions: Optional[int] = None,
        max_retries: int = 3,
        batch_size: int = 32,
    ):
        raw_model = (model or settings.EMBEDDING_MODEL or "gemini-embedding-001").strip()
        if raw_model in self.DEPRECATED_EMBEDDING_MODELS:
            print(f"[EmbeddingService] Legacy model '{raw_model}' detected; using 'gemini-embedding-001'.")
            raw_model = "gemini-embedding-001"
        self.model = raw_model
        self.expected_dimensions = expected_dimensions or settings.EMBEDDING_DIMENSIONS
        self.max_retries = max_retries
        self.batch_size = batch_size

    def _get_client(self) -> genai.Client:
        if not settings.GEMINI_API_KEY:
            raise EmbeddingError("GEMINI_API_KEY is not configured for embedding generation.")
        return genai.Client(api_key=settings.GEMINI_API_KEY)

    @staticmethod
    def _is_transient_error(exc: Exception) -> bool:
        msg = str(exc).lower()
        transient_markers = ("429", "503", "504", "500", "unavailable", "deadline", "timeout", "rate")
        return any(marker in msg for marker in transient_markers)

    @staticmethod
    def _sanitize_error(exc: Exception) -> str:
        msg = str(exc)
        if settings.GEMINI_API_KEY and settings.GEMINI_API_KEY in msg:
            msg = msg.replace(settings.GEMINI_API_KEY, "[REDACTED]")
        return f"{type(exc).__name__}: {msg[:300]}"

    def _embed_batch_sync(self, texts: List[str], task_type: str) -> List[List[float]]:
        client = self._get_client()
        config = types.EmbedContentConfig(task_type=task_type)
        response = client.models.embed_content(
            model=self.model,
            contents=texts,
            config=config,
        )
        if not response.embeddings or len(response.embeddings) != len(texts):
            raise EmbeddingError(
                f"Expected {len(texts)} embeddings, got {len(response.embeddings or [])}."
            )
        vectors: List[List[float]] = []
        for item in response.embeddings:
            vec = list(item.values)
            if self.expected_dimensions and len(vec) != self.expected_dimensions:
                raise EmbeddingError(
                    f"Embedding dimension mismatch: expected {self.expected_dimensions}, got {len(vec)}."
                )
            vectors.append(vec)
        return vectors

    async def _embed_with_retry(self, texts: List[str], task_type: str) -> List[List[float]]:
        last_err: Optional[Exception] = None
        for attempt in range(self.max_retries + 1):
            try:
                return await asyncio.to_thread(self._embed_batch_sync, texts, task_type)
            except Exception as exc:
                last_err = exc
                if not self._is_transient_error(exc) or attempt >= self.max_retries:
                    raise EmbeddingError(self._sanitize_error(exc)) from exc
                backoff = min(8.0, (2 ** attempt) * 0.75) + random.uniform(0.05, 0.35)
                await asyncio.sleep(backoff)

        raise EmbeddingError(self._sanitize_error(last_err))  # pragma: no cover

    async def embed_documents(self, texts: List[str]) -> List[List[float]]:
        if not texts:
            return []
        all_vectors: List[List[float]] = []
        for i in range(0, len(texts), self.batch_size):
            batch = texts[i : i + self.batch_size]
            batch_vecs = await self._embed_with_retry(batch, task_type="RETRIEVAL_DOCUMENT")
            all_vectors.extend(batch_vecs)
        return all_vectors

    async def embed_query(self, query: str) -> List[float]:
        cleaned = (query or "").strip()
        if not cleaned:
            raise ValueError("Search query cannot be empty.")
        vectors = await self._embed_with_retry([cleaned], task_type="RETRIEVAL_QUERY")
        return vectors[0]


embedding_service = EmbeddingService()
