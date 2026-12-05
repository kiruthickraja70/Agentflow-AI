import asyncio
import shutil
import tempfile
from unittest.mock import patch

from qdrant_client import QdrantClient

from app.config.settings import settings
from app.document_processing.chunker import TextChunker
from app.document_processing.embeddings import EmbeddingService
from app.rag.qa_service import RagQaService
from app.schemas.document import ChatTurn, ExtractedSection, RagQueryRequest
from app.vector_store.qdrant_service import QdrantVectorStore


async def run_live_rag_tests():
    print("\n=== RUNNING LIVE GEMINI RAG & QDRANT VERIFICATION ===\n")
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured; cannot run live RAG test.")

    embedder = EmbeddingService(model="gemini-embedding-001", expected_dimensions=3072)
    chunker = TextChunker(default_chunk_size=600, default_chunk_overlap=50)
    qa = RagQaService()

    sections = [
        ExtractedSection(
            section_index=1,
            page_number=1,
            heading="Deployment SLA",
            text="Agentflow AI guarantees a 99.95% uptime SLA for enterprise deployments with automatic failover.",
        ),
        ExtractedSection(
            section_index=2,
            page_number=2,
            heading="Support Hours",
            text="Priority incident support operates 24/7 with a 15-minute initial response target.",
        ),
    ]
    chunks = chunker.chunk_document(
        document_id="live_rag_doc_1",
        user_id="live_rag_user",
        original_filename="enterprise_sla.pdf",
        file_format="pdf",
        sections=sections,
    )
    vectors = await embedder.embed_documents([c.text for c in chunks])
    assert len(vectors) == 2 and len(vectors[0]) == 3072

    tmp_dir = tempfile.mkdtemp(prefix="agentflow_qdrant_rag_live_")
    local_client = QdrantClient(path=tmp_dir)
    live_store = QdrantVectorStore(
        client=local_client,
        collection_name="agentflow_live_rag",
        vector_size=3072,
    )

    try:
        await live_store.upsert_document_chunks(
            document_id="live_rag_doc_1",
            user_id="live_rag_user",
            chunks=chunks,
            vectors=vectors,
        )

        with (
            patch("app.rag.qa_service.qdrant_store", live_store),
            patch("app.rag.qa_service.embedding_service", embedder),
        ):
            res = await qa.answer_question(
                RagQueryRequest(
                    user_id="live_rag_user",
                    question="What is the enterprise uptime SLA and incident response target?",
                    document_ids=["live_rag_doc_1"],
                    top_k=4,
                )
            )
            print("Live RAG source:", res.source, "| llm_status:", res.llm_status)
            print("Live RAG answer:", res.answer[:250])
            assert res.insufficient_evidence is False
            assert len(res.citations) >= 1
            assert res.citations[0].original_filename == "enterprise_sla.pdf"
            assert res.citations[0].page_number in (1, 2)

            # Follow-up question
            followup = await qa.answer_question(
                RagQueryRequest(
                    user_id="live_rag_user",
                    question="Does it include automatic failover?",
                    conversation_history=[
                        ChatTurn(role="user", content="What is the enterprise uptime SLA?"),
                        ChatTurn(role="assistant", content=res.answer),
                    ],
                    document_ids=["live_rag_doc_1"],
                    top_k=4,
                )
            )
            print("Live follow-up source:", followup.source, "| answer:", followup.answer[:200])
            assert len(followup.citations) >= 1

            # Out-of-scope question must return insufficient evidence
            ungrounded = await qa.answer_question(
                RagQueryRequest(
                    user_id="live_rag_user",
                    question="What is the recipe for chocolate cake?",
                    document_ids=["live_rag_doc_1"],
                    top_k=4,
                )
            )
            print("Ungrounded check:", ungrounded.source, "insufficient=", ungrounded.insufficient_evidence, "stats=", ungrounded.retrieval_stats)
            assert ungrounded.insufficient_evidence is True or "not" in ungrounded.answer.lower()

        print("\n=== LIVE GEMINI RAG TESTS COMPLETED ===\n")
    finally:
        local_client.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    asyncio.run(run_live_rag_tests())
