import asyncio
import os
from typing import Any, Dict, List, Optional
from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    MatchValue,
    PayloadSchemaType,
    PointStruct,
    VectorParams,
)
from app.config.settings import settings
from app.document_processing.chunker import DocumentChunk


class QdrantStoreError(Exception):
    """Sanitized Qdrant vector store error."""


class QdrantVectorStore:
    """
    Qdrant vector store manager with strict per-user metadata filtering,
    idempotent document re-indexing, and deletion synchronization.
    """

    def __init__(
        self,
        client: Optional[QdrantClient] = None,
        collection_name: Optional[str] = None,
        vector_size: Optional[int] = None,
    ):
        self._injected_client = client
        self._client: Optional[QdrantClient] = client
        self.collection_name = collection_name or settings.QDRANT_COLLECTION_NAME
        self.vector_size = vector_size or settings.EMBEDDING_DIMENSIONS

    def _get_client(self) -> QdrantClient:
        if self._client is not None:
            return self._client

        if settings.QDRANT_LOCAL_PATH:
            local_path = settings.QDRANT_LOCAL_PATH
            if not os.path.isabs(local_path):
                ai_service_root = os.path.dirname(
                    os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
                )
                local_path = os.path.abspath(os.path.join(ai_service_root, local_path))
            os.makedirs(local_path, exist_ok=True)
            self._client = QdrantClient(path=local_path)
        else:
            kwargs: Dict[str, Any] = {"url": settings.QDRANT_URL, "timeout": 10.0}
            if settings.QDRANT_API_KEY:
                kwargs["api_key"] = settings.QDRANT_API_KEY
            self._client = QdrantClient(**kwargs)
        return self._client

    def _ensure_collection_sync(self, vector_size: int) -> None:
        client = self._get_client()
        existing = [c.name for c in client.get_collections().collections]
        if self.collection_name not in existing:
            client.create_collection(
                collection_name=self.collection_name,
                vectors_config=VectorParams(size=vector_size, distance=Distance.COSINE),
            )
            # Create payload indexes for fast user_id and document_id filtering in remote Qdrant server
            if not settings.QDRANT_LOCAL_PATH and self._injected_client is None:
                try:
                    client.create_payload_index(
                        collection_name=self.collection_name,
                        field_name="user_id",
                        field_schema=PayloadSchemaType.KEYWORD,
                    )
                    client.create_payload_index(
                        collection_name=self.collection_name,
                        field_name="document_id",
                        field_schema=PayloadSchemaType.KEYWORD,
                    )
                except Exception:
                    pass

    def _delete_document_vectors_sync(self, document_id: str, user_id: str) -> None:
        client = self._get_client()
        existing = [c.name for c in client.get_collections().collections]
        if self.collection_name not in existing:
            return

        doc_filter = Filter(
            must=[
                FieldCondition(key="document_id", match=MatchValue(value=str(document_id))),
                FieldCondition(key="user_id", match=MatchValue(value=str(user_id))),
            ]
        )
        client.delete(collection_name=self.collection_name, points_selector=doc_filter, wait=True)

    def _upsert_chunks_sync(
        self,
        document_id: str,
        user_id: str,
        chunks: List[DocumentChunk],
        vectors: List[List[float]],
    ) -> int:
        if len(chunks) != len(vectors):
            raise QdrantStoreError("Chunk count does not match vector count.")
        if not chunks:
            return 0

        vector_size = len(vectors[0])
        self._ensure_collection_sync(vector_size)

        # Remove stale vectors for this (document_id, user_id) before re-inserting
        self._delete_document_vectors_sync(document_id=document_id, user_id=user_id)

        client = self._get_client()
        points = [
            PointStruct(
                id=chunk.chunk_id,
                vector=vec,
                payload={
                    "document_id": str(chunk.document_id),
                    "user_id": str(chunk.user_id),
                    "original_filename": chunk.original_filename,
                    "file_format": chunk.file_format,
                    "chunk_index": chunk.chunk_index,
                    "section_index": chunk.section_index,
                    "page_number": chunk.page_number,
                    "slide_number": chunk.slide_number,
                    "sheet_name": chunk.sheet_name,
                    "heading": chunk.heading,
                    "text": chunk.text,
                    "char_count": chunk.char_count,
                },
            )
            for chunk, vec in zip(chunks, vectors)
        ]

        client.upsert(collection_name=self.collection_name, points=points, wait=True)
        return len(points)

    def _search_sync(
        self,
        query_vector: List[float],
        user_id: str,
        top_k: int = 5,
        document_id: Optional[str] = None,
        document_ids: Optional[List[str]] = None,
        min_score: Optional[float] = None,
        with_vectors: bool = False,
    ) -> List[Dict[str, Any]]:
        client = self._get_client()
        existing = [c.name for c in client.get_collections().collections]
        if self.collection_name not in existing:
            return []

        from qdrant_client.models import MatchAny

        must_conditions = [
            FieldCondition(key="user_id", match=MatchValue(value=str(user_id)))
        ]
        if document_id:
            must_conditions.append(
                FieldCondition(key="document_id", match=MatchValue(value=str(document_id)))
            )
        elif document_ids:
            must_conditions.append(
                FieldCondition(
                    key="document_id",
                    match=MatchAny(any=[str(d) for d in document_ids]),
                )
            )

        response = client.query_points(
            collection_name=self.collection_name,
            query=query_vector,
            query_filter=Filter(must=must_conditions),
            limit=top_k,
            score_threshold=min_score,
            with_payload=True,
            with_vectors=with_vectors,
        )

        allowed_docs = {str(d) for d in document_ids} if document_ids else None
        results: List[Dict[str, Any]] = []
        for pt in response.points:
            payload = pt.payload or {}
            # Defense-in-depth user & document ownership check
            if str(payload.get("user_id")) != str(user_id):
                continue
            if allowed_docs is not None and str(payload.get("document_id")) not in allowed_docs:
                continue
            item: Dict[str, Any] = {
                "chunk_id": str(pt.id),
                "score": float(pt.score),
                "document_id": payload.get("document_id"),
                "user_id": payload.get("user_id"),
                "original_filename": payload.get("original_filename"),
                "file_format": payload.get("file_format"),
                "chunk_index": payload.get("chunk_index"),
                "section_index": payload.get("section_index"),
                "page_number": payload.get("page_number"),
                "slide_number": payload.get("slide_number"),
                "sheet_name": payload.get("sheet_name"),
                "heading": payload.get("heading"),
                "text": payload.get("text", ""),
            }
            if with_vectors and pt.vector is not None:
                item["vector"] = list(pt.vector)
            results.append(item)
        return results

    def _scroll_user_chunks_sync(
        self,
        user_id: str,
        document_ids: Optional[List[str]] = None,
        limit: int = 500,
    ) -> List[Dict[str, Any]]:
        client = self._get_client()
        existing = [c.name for c in client.get_collections().collections]
        if self.collection_name not in existing:
            return []

        from qdrant_client.models import MatchAny

        must_conditions = [
            FieldCondition(key="user_id", match=MatchValue(value=str(user_id)))
        ]
        if document_ids:
            must_conditions.append(
                FieldCondition(
                    key="document_id",
                    match=MatchAny(any=[str(d) for d in document_ids]),
                )
            )

        points, _ = client.scroll(
            collection_name=self.collection_name,
            scroll_filter=Filter(must=must_conditions),
            limit=limit,
            with_payload=True,
            with_vectors=True,
        )

        allowed_docs = {str(d) for d in document_ids} if document_ids else None
        results: List[Dict[str, Any]] = []
        for pt in points:
            payload = pt.payload or {}
            if str(payload.get("user_id")) != str(user_id):
                continue
            if allowed_docs is not None and str(payload.get("document_id")) not in allowed_docs:
                continue
            results.append(
                {
                    "chunk_id": str(pt.id),
                    "document_id": payload.get("document_id"),
                    "user_id": payload.get("user_id"),
                    "original_filename": payload.get("original_filename"),
                    "file_format": payload.get("file_format"),
                    "chunk_index": payload.get("chunk_index"),
                    "section_index": payload.get("section_index"),
                    "page_number": payload.get("page_number"),
                    "slide_number": payload.get("slide_number"),
                    "sheet_name": payload.get("sheet_name"),
                    "heading": payload.get("heading"),
                    "text": payload.get("text", ""),
                    "vector": list(pt.vector) if pt.vector is not None else None,
                }
            )
        return results

    def _health_check_sync(self) -> Dict[str, Any]:
        client = self._get_client()
        collections = [c.name for c in client.get_collections().collections]
        mode = "local" if settings.QDRANT_LOCAL_PATH else "remote"
        return {
            "connected": True,
            "mode": mode,
            "collection_name": self.collection_name,
            "collection_exists": self.collection_name in collections,
        }

    async def upsert_document_chunks(
        self,
        *,
        document_id: str,
        user_id: str,
        chunks: List[DocumentChunk],
        vectors: List[List[float]],
    ) -> int:
        try:
            return await asyncio.to_thread(
                self._upsert_chunks_sync, document_id, user_id, chunks, vectors
            )
        except Exception as exc:
            raise QdrantStoreError(f"Qdrant upsert failed: {type(exc).__name__}: {str(exc)[:250]}") from exc

    async def search(
        self,
        *,
        query_vector: List[float],
        user_id: str,
        top_k: int = 5,
        document_id: Optional[str] = None,
        document_ids: Optional[List[str]] = None,
        min_score: Optional[float] = None,
        with_vectors: bool = False,
    ) -> List[Dict[str, Any]]:
        try:
            return await asyncio.to_thread(
                self._search_sync,
                query_vector,
                user_id,
                top_k,
                document_id,
                document_ids,
                min_score,
                with_vectors,
            )
        except Exception as exc:
            raise QdrantStoreError(f"Qdrant search failed: {type(exc).__name__}: {str(exc)[:250]}") from exc

    async def scroll_user_chunks(
        self,
        *,
        user_id: str,
        document_ids: Optional[List[str]] = None,
        limit: int = 500,
    ) -> List[Dict[str, Any]]:
        try:
            return await asyncio.to_thread(
                self._scroll_user_chunks_sync, user_id, document_ids, limit
            )
        except Exception as exc:
            raise QdrantStoreError(f"Qdrant scroll failed: {type(exc).__name__}: {str(exc)[:250]}") from exc

    async def delete_document_vectors(self, *, document_id: str, user_id: str) -> None:
        try:
            await asyncio.to_thread(self._delete_document_vectors_sync, document_id, user_id)
        except Exception as exc:
            raise QdrantStoreError(f"Qdrant delete failed: {type(exc).__name__}: {str(exc)[:250]}") from exc

    async def health_check(self) -> Dict[str, Any]:
        try:
            return await asyncio.to_thread(self._health_check_sync)
        except Exception as exc:
            return {
                "connected": False,
                "mode": "local" if settings.QDRANT_LOCAL_PATH else "remote",
                "collection_name": self.collection_name,
                "collection_exists": False,
                "error": f"{type(exc).__name__}: {str(exc)[:200]}",
            }


qdrant_store = QdrantVectorStore()
