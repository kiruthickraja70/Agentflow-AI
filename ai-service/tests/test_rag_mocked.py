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
from app.main import app
from app.rag.qa_service import RagQaService
from app.rag.retriever import BM25Scorer, hybrid_rank_and_mmr
from app.schemas.document import ChatTurn, ExtractedSection, RagQueryRequest
from app.vector_store.qdrant_service import QdrantVectorStore


def det_vec(text: str, dim: int = 16) -> list[float]:
    low = text.lower()
    if "martian" in low:
        vec = [0.0] * dim
        vec[-1] = 1.0
        return vec
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(dim - 1)] + [0.0]
    if "latency" in low or "gateway" in low or "timeout" in low:
        raw[0] += 4.0
    if "revenue" in low or "quarter" in low or "q1" in low:
        raw[1] += 4.0
    if "security" in low or "hmac" in low:
        raw[2] += 4.0
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]


def test_bm25_and_mmr_diversity():
    chunks = [
        {
            "chunk_id": "c1",
            "document_id": "d1",
            "user_id": "u1",
            "heading": "Gateway Latency",
            "text": "API gateway latency spiked to 450ms during peak load.",
            "vector": det_vec("API gateway latency spiked to 450ms during peak load."),
        },
        {
            "chunk_id": "c2",
            "document_id": "d1",
            "user_id": "u1",
            "heading": "Gateway Latency Duplicate",
            "text": "API gateway latency spiked to 450ms during peak load!",
            "vector": det_vec("API gateway latency spiked to 450ms during peak load!"),
        },
        {
            "chunk_id": "c3",
            "document_id": "d2",
            "user_id": "u1",
            "heading": "HMAC Security",
            "text": "HMAC signature validation protects gateway endpoints.",
            "vector": det_vec("HMAC signature validation protects gateway endpoints."),
        },
    ]

    bm25 = BM25Scorer(chunks)
    scores = bm25.score_query("gateway latency 450ms")
    assert scores[0] > scores[2], "BM25 must rank exact keyword match higher"

    # With lambda=0.5, MMR should prefer diverse c3 over near-duplicate c2 for 2nd slot
    vec_cands = [{**c, "score": 0.9 if idx < 2 else 0.75} for idx, c in enumerate(chunks)]
    ranked = hybrid_rank_and_mmr(
        query="gateway latency hmac",
        vector_candidates=vec_cands,
        all_user_chunks=chunks,
        top_k=2,
        alpha=0.65,
        mmr_lambda=0.5,
    )
    assert len(ranked) == 2
    assert {r["chunk_id"] for r in ranked} == {"c1", "c3"}, f"MMR should diversify, got {ranked}"


async def test_rag_qa_citations_isolation_followup_and_fallback():
    store = QdrantVectorStore(
        client=QdrantClient(":memory:"),
        collection_name="rag_unit_docs",
        vector_size=16,
    )
    chunker = TextChunker(default_chunk_size=400, default_chunk_overlap=40)

    chunks_a = chunker.chunk_document(
        document_id="doc_a1",
        user_id="user_a",
        original_filename="ops_report.pdf",
        file_format="pdf",
        sections=[
            ExtractedSection(
                section_index=1,
                page_number=2,
                heading="Gateway Metrics",
                text="API gateway latency reached 450ms on Tuesday due to upstream timeout.",
            ),
            ExtractedSection(
                section_index=2,
                page_number=5,
                heading="Mitigation",
                text="Enabling connection pooling reduced latency to 95ms.",
            ),
        ],
    )
    chunks_b = chunker.chunk_document(
        document_id="doc_b1",
        user_id="user_b",
        original_filename="secret_b.pptx",
        file_format="pptx",
        sections=[
            ExtractedSection(
                section_index=1,
                slide_number=3,
                heading="Private Slide",
                text="User B confidential gateway latency target is 10ms.",
            )
        ],
    )

    await store.upsert_document_chunks(
        document_id="doc_a1",
        user_id="user_a",
        chunks=chunks_a,
        vectors=[det_vec(c.text) for c in chunks_a],
    )
    await store.upsert_document_chunks(
        document_id="doc_b1",
        user_id="user_b",
        chunks=chunks_b,
        vectors=[det_vec(c.text) for c in chunks_b],
    )

    qa = RagQaService()

    async def fake_embed_query(q):
        return det_vec(q)

    class FakeGenModels:
        def generate_content(self, model, contents, config=None):
            return SimpleNamespace(
                text=json.dumps(
                    {
                        "answer": "API gateway latency reached 450ms on Tuesday due to an upstream timeout, and connection pooling reduced it to 95ms.",
                        "cited_source_indices": [1, 2],
                        "insufficient_evidence": False,
                    }
                )
            )

    with (
        patch("app.rag.qa_service.qdrant_store", store),
        patch("app.rag.qa_service.embedding_service.embed_query", side_effect=fake_embed_query),
        patch.object(qa, "_is_api_key_configured", return_value=True),
        patch("google.genai.Client", return_value=SimpleNamespace(models=FakeGenModels())),
    ):
        # 1. Grounded Gemini answer + page-level citations + user isolation
        res = await qa.answer_question(
            RagQueryRequest(
                user_id="user_a",
                question="What happened to gateway latency?",
                document_ids=["doc_a1"],
                top_k=5,
            )
        )
        assert res.source == "gemini"
        assert res.insufficient_evidence is False
        assert "450ms" in res.answer
        assert len(res.citations) == 2
        assert res.citations[0].original_filename == "ops_report.pdf"
        assert res.citations[0].page_number in (2, 5)
        assert all(c.document_id == "doc_a1" for c in res.citations)

        # 2. Follow-up question using conversation_history
        followup_res = await qa.answer_question(
            RagQueryRequest(
                user_id="user_a",
                question="How was it reduced?",
                conversation_history=[
                    ChatTurn(role="user", content="What happened to gateway latency?"),
                    ChatTurn(role="assistant", content=res.answer),
                ],
                top_k=5,
            )
        )
        assert followup_res.source == "gemini"
        assert len(followup_res.citations) >= 1

        # 3. Insufficient evidence when query has no semantic/lexical match
        insuff = await qa.answer_question(
            RagQueryRequest(
                user_id="user_a",
                question="What is the Martian rover battery voltage?",
                top_k=5,
            )
        )
        assert insuff.insufficient_evidence is True
        assert insuff.source == "insufficient_evidence"
        assert insuff.citations == []

    # 4. Deterministic fallback when Gemini raises error
    class FailingModels:
        def generate_content(self, model, contents, config=None):
            raise RuntimeError("503 UNAVAILABLE")

    with (
        patch("app.rag.qa_service.qdrant_store", store),
        patch("app.rag.qa_service.embedding_service.embed_query", side_effect=fake_embed_query),
        patch.object(qa, "_is_api_key_configured", return_value=True),
        patch("google.genai.Client", return_value=SimpleNamespace(models=FailingModels())),
    ):
        fb = await qa.answer_question(
            RagQueryRequest(
                user_id="user_a",
                question="What happened to gateway latency?",
                top_k=5,
            )
        )
        assert fb.source == "deterministic_fallback"
        assert len(fb.citations) >= 1
        assert "Deterministic fallback" in fb.llm_status


def test_fastapi_rag_endpoint_hmac():
    if not settings.INTERNAL_API_SECRET:
        settings.INTERNAL_API_SECRET = "test-internal-secret-phase43"

    client = TestClient(app)
    path = "/api/v1/ai/documents/rag-query"
    payload = {"user_id": "u1", "question": "What is latency?"}
    body_bytes = json.dumps(payload).encode("utf-8")

    # Missing HMAC rejected
    unauth = client.post(path, content=body_bytes, headers={"Content-Type": "application/json"})
    assert unauth.status_code in (401, 403)

    # Valid HMAC succeeds with mocked service
    fake_resp = {
        "question": "What is latency?",
        "answer": "Latency is 95ms.",
        "insufficient_evidence": False,
        "citations": [],
        "retrieval_stats": {"selected_chunks": 1},
        "source": "gemini",
        "gemini_model": "gemini-3.8-flash",
        "llm_status": "Live Gemini grounded answer generated",
    }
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
    with patch("app.api.documents.rag_qa_service.answer_question", return_value=fake_resp):
        ok = client.post(
            path,
            content=body_bytes,
            headers={
                "Content-Type": "application/json",
                "x-internal-timestamp": ts,
                "x-internal-nonce": nonce,
                "x-internal-signature": sig,
            },
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["answer"] == "Latency is 95ms."


async def test_rag_resilient_retries_and_fallback():
    store = QdrantVectorStore(
        client=QdrantClient(":memory:"),
        collection_name="rag_retry_docs",
        vector_size=16,
    )
    chunker = TextChunker(default_chunk_size=400, default_chunk_overlap=40)
    chunks = chunker.chunk_document(
        document_id="doc_r1",
        user_id="user_r",
        original_filename="reliability_spec.pdf",
        file_format="pdf",
        sections=[
            ExtractedSection(
                section_index=1,
                page_number=3,
                heading="Resilience",
                text="Gateway timeout is mitigated by connection pooling and 3 retry attempts.",
            )
        ],
    )
    await store.upsert_document_chunks(
        document_id="doc_r1",
        user_id="user_r",
        chunks=chunks,
        vectors=[det_vec(c.text) for c in chunks],
    )

    async def fake_embed_query(q: str):
        return det_vec(q)

    sleep_calls: list[float] = []

    async def fake_sleep(delay: float):
        sleep_calls.append(delay)

    class FakeGenaiClient:
        def __init__(self, *args, **kwargs):
            self.models = SimpleNamespace(generate_content=self._generate)

        @staticmethod
        def _generate(*args, **kwargs):
            raise NotImplementedError

    # Helper to run answer_question with mocked store, embedder, and generate_content sequence
    async def run_with_effects(effects):
        sleep_calls.clear()
        calls = {"count": 0}

        def fake_gen(*args, **kwargs):
            idx = calls["count"]
            calls["count"] += 1
            eff = effects[idx]
            if isinstance(eff, Exception):
                raise eff
            return SimpleNamespace(text=eff)

        class SeqClient:
            def __init__(self, *args, **kwargs):
                self.models = SimpleNamespace(generate_content=fake_gen)

        qa = RagQaService(sleep_fn=fake_sleep, max_retries=2, request_timeout_ms=5000, total_deadline_seconds=30.0)
        with (
            patch("app.rag.qa_service.qdrant_store", store),
            patch("app.rag.qa_service.embedding_service.embed_query", side_effect=fake_embed_query),
            patch.object(settings, "GEMINI_API_KEY", "test-gemini-key-for-unit-tests-only"),
            patch("google.genai.Client", SeqClient),
        ):
            res = await qa.answer_question(
                RagQueryRequest(user_id="user_r", question="How is gateway timeout mitigated?", top_k=3)
            )
        return res, calls["count"], list(sleep_calls)

    ok_json = json.dumps({"answer": "Connection pooling and 3 retry attempts mitigate gateway timeout.", "cited_source_indices": [1], "insufficient_evidence": False})

    # 1. Successful Gemini generation on first attempt
    res1, c1, s1 = await run_with_effects([ok_json])
    assert res1.source == "gemini" and c1 == 1 and len(s1) == 0
    assert res1.citations[0].page_number == 3

    # 2. 503 UNAVAILABLE followed by successful retry
    res2, c2, s2 = await run_with_effects([RuntimeError("503 UNAVAILABLE: high demand"), ok_json])
    assert res2.source == "gemini" and c2 == 2 and len(s2) == 1

    # 3. 504 DEADLINE_EXCEEDED / TimeoutError followed by successful retry
    res3, c3, s3 = await run_with_effects([asyncio.TimeoutError("504 DEADLINE_EXCEEDED"), ok_json])
    assert res3.source == "gemini" and c3 == 2 and len(s3) == 1

    # 4. 429 RESOURCE_EXHAUSTED rate limiting followed by successful retry
    res4, c4, s4 = await run_with_effects([RuntimeError("429 RESOURCE_EXHAUSTED: rate limit"), ok_json])
    assert res4.source == "gemini" and c4 == 2 and len(s4) == 1

    # 5. All retries exhausted (max 3 attempts) -> Grounded fallback with citations
    res5, c5, s5 = await run_with_effects([
        RuntimeError("503 UNAVAILABLE"),
        RuntimeError("504 DEADLINE_EXCEEDED"),
        RuntimeError("503 UNAVAILABLE"),
    ])
    assert c5 == 3 and len(s5) == 2
    assert res5.source == "deterministic_fallback"
    assert "[Grounded Fallback" in res5.answer
    assert "reliability_spec.pdf" in res5.answer
    assert "Page 3" in res5.answer
    assert len(res5.citations) == 1

    # 6. Invalid API key -> NO retries (1 attempt only) -> Grounded fallback
    res6, c6, s6 = await run_with_effects([RuntimeError("400 API_KEY_INVALID: API key not valid")])
    assert c6 == 1 and len(s6) == 0
    assert res6.source == "deterministic_fallback"
    assert "[Grounded Fallback" in res6.answer
    assert len(res6.citations) == 1


if __name__ == "__main__":
    test_bm25_and_mmr_diversity()
    asyncio.run(test_rag_qa_citations_isolation_followup_and_fallback())
    test_fastapi_rag_endpoint_hmac()
    asyncio.run(test_rag_resilient_retries_and_fallback())
    print("ALL_MOCKED_RAG_TESTS_PASSED")
