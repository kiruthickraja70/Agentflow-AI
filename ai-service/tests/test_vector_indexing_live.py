import asyncio
import os
import shutil
import tempfile

from qdrant_client import QdrantClient

from app.config.settings import settings
from app.document_processing.chunker import TextChunker
from app.document_processing.embeddings import EmbeddingService
from app.schemas.document import ExtractedSection
from app.vector_store.qdrant_service import QdrantVectorStore


async def run_live_tests():
    print("\n=== RUNNING LIVE GEMINI EMBEDDING & QDRANT VERIFICATION ===\n")
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured; cannot run live embedding test.")

    # Use verified live model gemini-embedding-001 (3072 dims)
    embedder = EmbeddingService(model="gemini-embedding-001", expected_dimensions=3072)
    chunker = TextChunker(default_chunk_size=500, default_chunk_overlap=50)

    chunks = chunker.chunk_document(
        document_id="live_doc_1",
        user_id="live_user_1",
        original_filename="live_notes.txt",
        file_format="txt",
        sections=[
            ExtractedSection(
                section_index=1,
                heading="Vector Indexing",
                text="Agentflow AI uses Qdrant vector database and Gemini embeddings for semantic retrieval.",
            )
        ],
    )

    doc_vectors = await embedder.embed_documents([c.text for c in chunks])
    query_vector = await embedder.embed_query("How does Agentflow AI perform semantic retrieval?")

    assert len(doc_vectors) == 1
    assert len(doc_vectors[0]) == 3072
    assert len(query_vector) == 3072
    print(f"PASS: Live Gemini embedding generated ({embedder.model}, dim={len(query_vector)})")

    # Check configured remote Qdrant first
    remote_store = QdrantVectorStore(collection_name="agentflow_live_verify", vector_size=3072)
    remote_health = await remote_store.health_check()
    print(f"Remote Qdrant ({settings.QDRANT_URL}) health:", remote_health)

    if remote_health.get("connected"):
        await remote_store.upsert_document_chunks(
            document_id="live_doc_1",
            user_id="live_user_1",
            chunks=chunks,
            vectors=doc_vectors,
        )
        hits = await remote_store.search(query_vector=query_vector, user_id="live_user_1", top_k=3)
        assert len(hits) == 1 and hits[0]["score"] > 0.5
        await remote_store.delete_document_vectors(document_id="live_doc_1", user_id="live_user_1")
        print(f"PASS: Live Remote Qdrant upsert/search/delete verified (score={hits[0]['score']:.4f})")
    else:
        print("INFO: Remote Qdrant server not reachable; verifying persistent local Qdrant engine.")
        tmp_dir = tempfile.mkdtemp(prefix="agentflow_qdrant_live_")
        try:
            local_client = QdrantClient(path=tmp_dir)
            local_store = QdrantVectorStore(
                client=local_client,
                collection_name="agentflow_live_local",
                vector_size=3072,
            )
            await local_store.upsert_document_chunks(
                document_id="live_doc_1",
                user_id="live_user_1",
                chunks=chunks,
                vectors=doc_vectors,
            )
            hits = await local_store.search(
                query_vector=query_vector, user_id="live_user_1", top_k=3
            )
            assert len(hits) == 1 and hits[0]["score"] > 0.5
            await local_store.delete_document_vectors(
                document_id="live_doc_1", user_id="live_user_1"
            )
            local_client.close()
            print(
                f"PASS: Live Gemini embeddings + persistent local Qdrant verified (score={hits[0]['score']:.4f})"
            )
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    print("\n=== LIVE EMBEDDING & QDRANT TESTS COMPLETED ===\n")


if __name__ == "__main__":
    asyncio.run(run_live_tests())
