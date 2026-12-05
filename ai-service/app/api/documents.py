from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from app.api.hmac_auth import verify_internal_hmac
from app.schemas.document import (
    DocumentDeleteVectorsRequest,
    DocumentExtractRequest,
    DocumentExtractResponse,
    DocumentIndexRequest,
    DocumentIndexResponse,
    DocumentSearchRequest,
    DocumentSearchResponse,
    RagQueryRequest,
    RagQueryResponse,
)
from app.document_processing.extractor import document_extractor
from app.document_processing.chunker import text_chunker
from app.document_processing.embeddings import EmbeddingError, embedding_service
from app.vector_store.qdrant_service import QdrantStoreError, qdrant_store
from app.rag.qa_service import rag_qa_service

router = APIRouter(
    prefix="/ai/documents",
    tags=["Document Processing"],
    dependencies=[Depends(verify_internal_hmac)],
)


@router.post("/extract", response_model=DocumentExtractResponse)
async def extract_document_text(req: DocumentExtractRequest):
    try:
        return document_extractor.extract_from_base64(
            filename=req.filename,
            content_base64=req.content_base64,
            mime_type=req.mime_type or "",
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Document text extraction failed: {str(e)}")


@router.post("/index", response_model=DocumentIndexResponse)
async def index_document(req: DocumentIndexRequest):
    try:
        chunks = text_chunker.chunk_document(
            document_id=req.document_id,
            user_id=req.user_id,
            original_filename=req.original_filename,
            file_format=req.file_format,
            sections=req.sections,
            full_text=req.full_text,
            chunk_size=req.chunk_size,
            chunk_overlap=req.chunk_overlap,
        )
        if not chunks:
            raise HTTPException(status_code=400, detail="No extractable text chunks found to index.")

        vectors = await embedding_service.embed_documents([c.text for c in chunks])
        upserted = await qdrant_store.upsert_document_chunks(
            document_id=req.document_id,
            user_id=req.user_id,
            chunks=chunks,
            vectors=vectors,
        )

        return DocumentIndexResponse(
            document_id=req.document_id,
            collection_name=qdrant_store.collection_name,
            chunk_count=upserted,
            vector_dimensions=len(vectors[0]),
            embedding_model=embedding_service.model,
            indexed_at=datetime.now(timezone.utc).isoformat(),
        )
    except HTTPException:
        raise
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except (EmbeddingError, QdrantStoreError) as svc_err:
        raise HTTPException(status_code=502, detail=str(svc_err))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Document indexing failed: {type(e).__name__}: {str(e)}")


@router.post("/search", response_model=DocumentSearchResponse)
async def search_documents(req: DocumentSearchRequest):
    try:
        query_vec = await embedding_service.embed_query(req.query)
        results = await qdrant_store.search(
            query_vector=query_vec,
            user_id=req.user_id,
            top_k=req.top_k,
            document_id=req.document_id,
            min_score=req.min_score,
        )
        return DocumentSearchResponse(
            query=req.query,
            count=len(results),
            results=results,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except (EmbeddingError, QdrantStoreError) as svc_err:
        raise HTTPException(status_code=502, detail=str(svc_err))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Document search failed: {type(e).__name__}: {str(e)}")


@router.post("/delete-vectors")
async def delete_document_vectors(req: DocumentDeleteVectorsRequest):
    try:
        await qdrant_store.delete_document_vectors(
            document_id=req.document_id,
            user_id=req.user_id,
        )
        return {"success": True, "document_id": req.document_id}
    except QdrantStoreError as q_err:
        raise HTTPException(status_code=502, detail=str(q_err))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Vector deletion failed: {type(e).__name__}: {str(e)}")


@router.get("/vector-health")
async def vector_health():
    return await qdrant_store.health_check()


@router.post("/rag-query", response_model=RagQueryResponse)
async def rag_query(req: RagQueryRequest):
    try:
        return await rag_qa_service.answer_question(req)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except (EmbeddingError, QdrantStoreError) as svc_err:
        raise HTTPException(status_code=502, detail=str(svc_err))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"RAG query failed: {type(e).__name__}: {str(e)}")
