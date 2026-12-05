import asyncio
import hashlib
import json
import math
import time
import uuid
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from qdrant_client import QdrantClient

from app.api.hmac_auth import compute_hmac_signature
from app.config.settings import settings
from app.document_processing.chunker import TextChunker
from app.document_processing.embeddings import EmbeddingError, EmbeddingService
from app.main import app
from app.schemas.document import ExtractedSection
from app.vector_store.qdrant_service import QdrantVectorStore


def deterministic_vector(text: str, dim: int = 16) -> list[float]:
    """Create a deterministic normalized vector from text for unit tests."""
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(dim)]
    # Boost specific semantic keywords so similarity search is predictable
    lower = text.lower()
    if "qdrant" in lower or "vector" in lower:
        raw[0] += 3.0
    if "invoice" in lower or "revenue" in lower:
        raw[1] += 3.0
    if "secret" in lower or "confidential" in lower:
        raw[2] += 3.0
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]


def test_chunker_preserves_metadata_and_splits_with_overlap():
    chunker = TextChunker(default_chunk_size=120, default_chunk_overlap=25)
    long_text = (
        "Agentflow AI processes enterprise PDF documents safely. "
        "Each section preserves its page number and heading metadata. "
        "Chunking splits long sections at natural sentence boundaries with overlap."
    )
    sections = [
        ExtractedSection(
            section_index=1,
            page_number=2,
            slide_number=None,
            sheet_name=None,
            heading="Architecture",
            text=long_text,
        ),
        ExtractedSection(
            section_index=2,
            page_number=None,
            slide_number=4,
            sheet_name="Q1_Metrics",
            heading="Revenue",
            text="Quarterly revenue reached 1500 USD.",
        ),
    ]

    chunks = chunker.chunk_document(
        document_id="doc_123",
        user_id="user_abc",
        original_filename="arch.pdf",
        file_format="pdf",
        sections=sections,
    )

    assert len(chunks) >= 3, f"Expected >=3 chunks, got {len(chunks)}"
    assert chunks[0].document_id == "doc_123"
    assert chunks[0].user_id == "user_abc"
    assert chunks[0].original_filename == "arch.pdf"
    assert chunks[0].page_number == 2
    assert chunks[0].heading == "Architecture"
    assert chunks[-1].slide_number == 4
    assert chunks[-1].sheet_name == "Q1_Metrics"
    assert chunks[0].chunk_id == TextChunker.deterministic_chunk_id("doc_123", 1)

    try:
        chunker.chunk_document(
            document_id="doc_123",
            user_id="user_abc",
            original_filename="arch.pdf",
            file_format="pdf",
            sections=sections,
            chunk_size=50,
        )
        assert False, "Expected ValueError for chunk_size < 100"
    except ValueError:
        pass


async def test_mocked_embedding_service_retries_and_sanitization():
    svc = EmbeddingService(model="gemini-embedding-001", expected_dimensions=8, max_retries=2)
    calls = {"count": 0}

    class FakeModels:
        def embed_content(self, model, contents, config=None):
            calls["count"] += 1
            if calls["count"] == 1:
                raise RuntimeError("503 UNAVAILABLE temporary overload")
            return SimpleNamespace(
                embeddings=[SimpleNamespace(values=[0.1] * 8) for _ in contents]
            )

    fake_client = SimpleNamespace(models=FakeModels())
    with patch.object(svc, "_get_client", return_value=fake_client):
        vecs = await svc.embed_documents(["hello", "world"])
        assert len(vecs) == 2
        assert len(vecs[0]) == 8
        assert calls["count"] == 2, "Should retry transient 503 once and succeed"

    # Permanent 401 error must NOT retry and must redact API key
    perm_calls = {"count": 0}
    old_key = settings.GEMINI_API_KEY
    settings.GEMINI_API_KEY = "test-fake-secret-key-12345"

    class FailingModels:
        def embed_content(self, model, contents, config=None):
            perm_calls["count"] += 1
            raise RuntimeError(f"401 INVALID_ARGUMENT for key {settings.GEMINI_API_KEY}")

    try:
        with patch.object(svc, "_get_client", return_value=SimpleNamespace(models=FailingModels())):
            try:
                await svc.embed_query("test query")
                assert False, "Expected EmbeddingError"
            except EmbeddingError as err:
                assert perm_calls["count"] == 1, "Permanent 401 must not retry"
                assert "test-fake-secret-key-12345" not in str(err), "API key must be redacted"
    finally:
        settings.GEMINI_API_KEY = old_key

    # Legacy model normalization & 404 / dimension mismatch error handling
    legacy_svc = EmbeddingService(model="models/embedding-001", expected_dimensions=3072, max_retries=2)
    assert legacy_svc.model == "gemini-embedding-001"

    class NotFoundModels:
        def embed_content(self, model, contents, config=None):
            raise RuntimeError("404 NOT_FOUND: model not found")

    with patch.object(legacy_svc, "_get_client", return_value=SimpleNamespace(models=NotFoundModels())):
        try:
            await legacy_svc.embed_query("hello")
            assert False, "Expected EmbeddingError on 404"
        except EmbeddingError as err:
            assert "404" in str(err)

    class WrongDimModels:
        def embed_content(self, model, contents, config=None):
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[0.2] * 768)])

    with patch.object(legacy_svc, "_get_client", return_value=SimpleNamespace(models=WrongDimModels())):
        try:
            await legacy_svc.embed_query("hello")
            assert False, "Expected EmbeddingError on dimension mismatch"
        except EmbeddingError as err:
            assert "dimension mismatch" in str(err).lower()


async def test_qdrant_upsert_search_isolation_reindex_and_delete():
    store = QdrantVectorStore(
        client=QdrantClient(":memory:"),
        collection_name="test_docs",
        vector_size=16,
    )
    chunker = TextChunker(default_chunk_size=300, default_chunk_overlap=30)

    # User A indexes doc_a1
    chunks_a = chunker.chunk_document(
        document_id="doc_a1",
        user_id="user_a",
        original_filename="vector_guide.pdf",
        file_format="pdf",
        sections=[
            ExtractedSection(
                section_index=1,
                page_number=1,
                heading="Qdrant Vector DB",
                text="Qdrant stores vector embeddings with strict user metadata filtering.",
            ),
            ExtractedSection(
                section_index=2,
                page_number=2,
                heading="Invoices",
                text="Monthly invoice processing report.",
            ),
        ],
    )
    vecs_a = [deterministic_vector(c.text, 16) for c in chunks_a]
    count_a = await store.upsert_document_chunks(
        document_id="doc_a1", user_id="user_a", chunks=chunks_a, vectors=vecs_a
    )
    assert count_a == 2

    # User B indexes doc_b1 with exact match for "secret"
    chunks_b = chunker.chunk_document(
        document_id="doc_b1",
        user_id="user_b",
        original_filename="b_secrets.txt",
        file_format="txt",
        sections=[
            ExtractedSection(
                section_index=1,
                heading="Confidential",
                text="Top secret confidential Qdrant vector roadmap for User B.",
            )
        ],
    )
    vecs_b = [deterministic_vector(c.text, 16) for c in chunks_b]
    await store.upsert_document_chunks(
        document_id="doc_b1", user_id="user_b", chunks=chunks_b, vectors=vecs_b
    )

    # User A searches for "secret confidential Qdrant vector" -> must NEVER see User B's doc_b1
    q_vec = deterministic_vector("secret confidential Qdrant vector", 16)
    res_a = await store.search(query_vector=q_vec, user_id="user_a", top_k=10)
    assert len(res_a) == 2
    assert all(r["document_id"] == "doc_a1" for r in res_a)
    assert all(r["user_id"] == "user_a" for r in res_a)

    # Re-index doc_a1 with only 1 updated chunk (duplicate/re-index must remove old chunk 2)
    new_chunks_a = chunker.chunk_document(
        document_id="doc_a1",
        user_id="user_a",
        original_filename="vector_guide.pdf",
        file_format="pdf",
        sections=[
            ExtractedSection(
                section_index=1,
                page_number=1,
                heading="Updated Qdrant Guide",
                text="Updated Qdrant vector storage architecture.",
            )
        ],
    )
    new_vecs_a = [deterministic_vector(c.text, 16) for c in new_chunks_a]
    await store.upsert_document_chunks(
        document_id="doc_a1", user_id="user_a", chunks=new_chunks_a, vectors=new_vecs_a
    )
    res_a_after = await store.search(query_vector=q_vec, user_id="user_a", top_k=10)
    assert len(res_a_after) == 1
    assert res_a_after[0]["heading"] == "Updated Qdrant Guide"

    # Cross-user delete attempt must NOT delete User A's vectors
    await store.delete_document_vectors(document_id="doc_a1", user_id="user_b")
    res_a_still = await store.search(query_vector=q_vec, user_id="user_a", top_k=10)
    assert len(res_a_still) == 1

    # Owner delete removes User A's vectors while preserving User B's
    await store.delete_document_vectors(document_id="doc_a1", user_id="user_a")
    res_a_deleted = await store.search(query_vector=q_vec, user_id="user_a", top_k=10)
    assert len(res_a_deleted) == 0

    res_b_intact = await store.search(query_vector=q_vec, user_id="user_b", top_k=10)
    assert len(res_b_intact) == 1
    assert res_b_intact[0]["document_id"] == "doc_b1"


def _signed_post(client: TestClient, path: str, payload: dict):
    body_bytes = json.dumps(payload).encode("utf-8")
    ts = str(int(time.time()))
    nonce = uuid.uuid4().hex
    sig = compute_hmac_signature(
        secret=settings.INTERNAL_API_SECRET,
        timestamp=ts,
        nonce=nonce,
        method="POST",
        path=path,
        body_bytes=body_bytes,
    )
    return client.post(
        path,
        content=body_bytes,
        headers={
            "Content-Type": "application/json",
            "x-internal-timestamp": ts,
            "x-internal-nonce": nonce,
            "x-internal-signature": sig,
        },
    )


def test_fastapi_vector_endpoints_with_mocked_embeddings():
    if not settings.INTERNAL_API_SECRET:
        settings.INTERNAL_API_SECRET = "test-internal-secret-phase42"

    test_store = QdrantVectorStore(
        client=QdrantClient(":memory:"),
        collection_name="test_api_docs",
        vector_size=16,
    )

    async def fake_embed_docs(texts):
        return [deterministic_vector(t, 16) for t in texts]

    async def fake_embed_query(q):
        return deterministic_vector(q, 16)

    client = TestClient(app)

    with (
        patch("app.api.documents.qdrant_store", test_store),
        patch("app.api.documents.embedding_service.embed_documents", side_effect=fake_embed_docs),
        patch("app.api.documents.embedding_service.embed_query", side_effect=fake_embed_query),
    ):
        idx_resp = _signed_post(
            client,
            "/api/v1/ai/documents/index",
            {
                "document_id": "doc_api_1",
                "user_id": "user_api_1",
                "original_filename": "guide.pdf",
                "file_format": "pdf",
                "sections": [
                    {
                        "section_index": 1,
                        "page_number": 3,
                        "heading": "Vector Search",
                        "text": "Qdrant vector similarity search with metadata.",
                    }
                ],
            },
        )
        assert idx_resp.status_code == 200, idx_resp.text
        idx_data = idx_resp.json()
        assert idx_data["chunk_count"] == 1
        assert idx_data["vector_dimensions"] == 16

        search_resp = _signed_post(
            client,
            "/api/v1/ai/documents/search",
            {
                "user_id": "user_api_1",
                "query": "Qdrant vector",
                "top_k": 5,
            },
        )
        assert search_resp.status_code == 200, search_resp.text
        s_data = search_resp.json()
        assert s_data["count"] == 1
        assert s_data["results"][0]["page_number"] == 3
        assert s_data["results"][0]["heading"] == "Vector Search"

        del_resp = _signed_post(
            client,
            "/api/v1/ai/documents/delete-vectors",
            {"document_id": "doc_api_1", "user_id": "user_api_1"},
        )
        assert del_resp.status_code == 200, del_resp.text

        search_after = _signed_post(
            client,
            "/api/v1/ai/documents/search",
            {"user_id": "user_api_1", "query": "Qdrant vector", "top_k": 5},
        )
        assert search_after.json()["count"] == 0


if __name__ == "__main__":
    test_chunker_preserves_metadata_and_splits_with_overlap()
    asyncio.run(test_mocked_embedding_service_retries_and_sanitization())
    asyncio.run(test_qdrant_upsert_search_isolation_reindex_and_delete())
    test_fastapi_vector_endpoints_with_mocked_embeddings()
    print("ALL_MOCKED_VECTOR_INDEXING_TESTS_PASSED")
