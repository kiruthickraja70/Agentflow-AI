import asyncio
import json
import random
import re
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional

from app.config.settings import settings
from app.document_processing.embeddings import embedding_service
from app.rag.retriever import hybrid_rank_and_mmr
from app.schemas.document import ChatTurn, RagCitation, RagQueryRequest, RagQueryResponse
from app.vector_store.qdrant_service import qdrant_store


class RagQaService:
    """
    Retrieval-Augmented Generation service combining Hybrid (Vector + BM25) + MMR
    retrieval with grounded Gemini generation and deterministic fallback.
    """

    def __init__(
        self,
        sleep_fn: Optional[Callable[[float], Awaitable[None]]] = None,
        model_name: Optional[str] = None,
        max_retries: Optional[int] = None,
        request_timeout_ms: Optional[int] = None,
        total_deadline_seconds: Optional[float] = None,
    ):
        self.model_name = model_name or settings.GEMINI_MODEL
        configured_retries = settings.GEMINI_MAX_RETRIES if max_retries is None else max_retries
        self.max_retries = max(0, min(int(configured_retries), 2))
        self.request_timeout_ms = int(
            settings.GEMINI_REQUEST_TIMEOUT_MS if request_timeout_ms is None else request_timeout_ms
        )
        self.total_deadline_seconds = float(
            settings.GEMINI_TOTAL_DEADLINE_SECONDS if total_deadline_seconds is None else total_deadline_seconds
        )
        self.sleep_fn = sleep_fn or asyncio.sleep

    def _is_api_key_configured(self) -> bool:
        key = settings.GEMINI_API_KEY
        return bool(key and key != "your_gemini_api_key_here" and len(key) > 10)

    @staticmethod
    def _sanitize_error(exc: Exception) -> str:
        msg = str(exc)
        if settings.GEMINI_API_KEY and settings.GEMINI_API_KEY in msg:
            msg = msg.replace(settings.GEMINI_API_KEY, "[REDACTED]")
        return f"{type(exc).__name__}: {msg[:260]}"

    @staticmethod
    def _is_transient_error(exc: Exception) -> bool:
        if isinstance(exc, asyncio.TimeoutError):
            return True
        msg = str(exc).lower()
        permanent_markers = (
            "api_key_invalid",
            "api key not valid",
            "unauthenticated",
            "permission_denied",
            "invalid_argument",
            "is not found",
            "401",
            "403",
            "400",
            "404",
        )
        if any(m in msg for m in permanent_markers):
            return False
        transient_markers = (
            "429",
            "503",
            "504",
            "500",
            "unavailable",
            "deadline",
            "timeout",
            "timed out",
            "resource_exhausted",
            "rate limit",
            "high demand",
            "overloaded",
            "connection",
        )
        return any(m in msg for m in transient_markers)

    @staticmethod
    def _build_retrieval_query(question: str, history: List[ChatTurn]) -> str:
        if not history:
            return question.strip()
        recent_user_turns = [t.content.strip() for t in history[-4:] if t.role == "user"]
        if not recent_user_turns:
            return question.strip()
        # Append recent question context so follow-up pronouns resolve in retrieval
        return f"{recent_user_turns[-1]} {question.strip()}"

    @staticmethod
    def _build_citation(idx: int, chunk: Dict[str, Any]) -> RagCitation:
        text = (chunk.get("text") or "").strip()
        snippet = text[:320] + ("..." if len(text) > 320 else "")
        return RagCitation(
            citation_index=idx,
            document_id=str(chunk.get("document_id") or ""),
            original_filename=chunk.get("original_filename") or "Unknown Document",
            file_format=chunk.get("file_format"),
            page_number=chunk.get("page_number"),
            slide_number=chunk.get("slide_number"),
            sheet_name=chunk.get("sheet_name"),
            heading=chunk.get("heading"),
            section_index=chunk.get("section_index"),
            chunk_index=chunk.get("chunk_index"),
            snippet=snippet,
            score=round(float(chunk.get("hybrid_score", 0.0)), 4),
            vector_score=round(float(chunk.get("vector_score", 0.0)), 4),
            bm25_score=round(float(chunk.get("bm25_score", 0.0)), 4),
        )

    @staticmethod
    def _format_source_header(idx: int, chunk: Dict[str, Any]) -> str:
        parts = [f"Source {idx}", f"File: {chunk.get('original_filename') or 'Unknown'}"]
        if chunk.get("page_number"):
            parts.append(f"Page: {chunk['page_number']}")
        if chunk.get("slide_number"):
            parts.append(f"Slide: {chunk['slide_number']}")
        if chunk.get("sheet_name"):
            parts.append(f"Sheet: {chunk['sheet_name']}")
        if chunk.get("heading"):
            parts.append(f"Heading: {chunk['heading']}")
        return " | ".join(parts)

    async def answer_question(self, req: RagQueryRequest) -> RagQueryResponse:
        retrieval_query = self._build_retrieval_query(req.question, req.conversation_history)

        query_vector = await embedding_service.embed_query(retrieval_query)
        pool_k = max(req.top_k * 4, 20)

        vector_candidates = await qdrant_store.search(
            query_vector=query_vector,
            user_id=req.user_id,
            top_k=pool_k,
            document_ids=req.document_ids,
            with_vectors=True,
        )
        all_user_chunks = await qdrant_store.scroll_user_chunks(
            user_id=req.user_id,
            document_ids=req.document_ids,
            limit=500,
        )

        ranked_chunks = hybrid_rank_and_mmr(
            query=retrieval_query,
            vector_candidates=vector_candidates,
            all_user_chunks=all_user_chunks,
            top_k=req.top_k,
            alpha=req.alpha,
            mmr_lambda=req.mmr_lambda,
        )

        max_vec = max((c.get("vector_score", 0.0) for c in ranked_chunks), default=0.0)
        max_bm25 = max((c.get("bm25_score", 0.0) for c in ranked_chunks), default=0.0)
        retrieval_stats = {
            "vector_candidates": len(vector_candidates),
            "bm25_corpus_size": len(all_user_chunks),
            "selected_chunks": len(ranked_chunks),
            "max_vector_score": round(float(max_vec), 4),
            "max_bm25_score": round(float(max_bm25), 4),
            "retrieval_mode": "hybrid_bm25_vector_mmr",
        }

        if not ranked_chunks or (max_vec < 0.68 and max_bm25 == 0.0):
            return RagQueryResponse(
                question=req.question,
                answer=(
                    "I could not find sufficient evidence in your selected documents to answer this question. "
                    "Please upload a relevant document or rephrase your question."
                ),
                insufficient_evidence=True,
                citations=[],
                retrieval_stats=retrieval_stats,
                source="insufficient_evidence",
                gemini_model=self.model_name,
                llm_status="No sufficiently relevant chunks retrieved",
            )

        context_blocks = []
        for idx, chunk in enumerate(ranked_chunks, start=1):
            header = self._format_source_header(idx, chunk)
            context_blocks.append(f"[{header}]\n{chunk.get('text', '')}")
        context_text = "\n\n---\n\n".join(context_blocks)

        history_text = ""
        if req.conversation_history:
            turns = [f"{t.role.upper()}: {t.content}" for t in req.conversation_history[-6:]]
            history_text = "Recent Conversation History:\n" + "\n".join(turns) + "\n\n"

        fallback_reason = "GEMINI_API_KEY not configured"
        if self._is_api_key_configured():
            from google import genai
            from google.genai import types

            client = genai.Client(
                api_key=settings.GEMINI_API_KEY,
                http_options=types.HttpOptions(timeout=self.request_timeout_ms),
            )

            prompt = (
                "You are the Agentflow AI Document Q&A Assistant.\n"
                "Answer the user's question strictly using ONLY the retrieved document sources below.\n"
                "Rules:\n"
                "1. Do NOT invent facts, numbers, or details not explicitly present in the retrieved sources.\n"
                "2. If the retrieved sources do not contain enough information to answer, set insufficient_evidence=true and clearly state what is missing.\n"
                "3. Cite the exact source numbers (1-indexed) you used in cited_source_indices.\n"
                "4. Return strictly valid JSON with keys: answer (string), cited_source_indices (array of integers), insufficient_evidence (boolean).\n\n"
                f"{history_text}"
                f"Retrieved Sources:\n{context_text}\n\n"
                f"User Question: {req.question}\n"
            )

            deadline = time.monotonic() + self.total_deadline_seconds
            max_attempts = max(1, min(self.max_retries + 1, 3))
            per_attempt_timeout_s = max(1.0, self.request_timeout_ms / 1000.0)
            for attempt in range(max_attempts):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    fallback_reason = "Gemini execution deadline exceeded"
                    break

                attempt_timeout = min(remaining, per_attempt_timeout_s)
                try:
                    response = await asyncio.wait_for(
                        asyncio.to_thread(
                            client.models.generate_content,
                            model=self.model_name,
                            contents=prompt,
                            config=types.GenerateContentConfig(
                                response_mime_type="application/json",
                                temperature=0.1,
                            ),
                        ),
                        timeout=attempt_timeout,
                    )

                    if not response or not getattr(response, "text", None):
                        raise ValueError("Empty response received from Gemini model")

                    clean_json = response.text.strip()
                    if clean_json.startswith("```"):
                        clean_json = re.sub(r"^```(?:json)?\s*", "", clean_json)
                        clean_json = re.sub(r"\s*```$", "", clean_json)

                    data = json.loads(clean_json)
                    insufficient = bool(data.get("insufficient_evidence", False))
                    cited_indices = [
                        int(i)
                        for i in (data.get("cited_source_indices") or [])
                        if isinstance(i, int) or (isinstance(i, str) and i.isdigit())
                    ]
                    valid_indices = [i for i in cited_indices if 1 <= i <= len(ranked_chunks)]
                    if not valid_indices and not insufficient:
                        valid_indices = list(range(1, min(3, len(ranked_chunks)) + 1))

                    citations = (
                        []
                        if insufficient and not valid_indices
                        else [
                            self._build_citation(pos, ranked_chunks[pos - 1])
                            for pos in dict.fromkeys(valid_indices)
                        ]
                    )

                    return RagQueryResponse(
                        question=req.question,
                        answer=str(data.get("answer") or "").strip(),
                        insufficient_evidence=insufficient,
                        citations=citations,
                        retrieval_stats=retrieval_stats,
                        source="gemini",
                        gemini_model=self.model_name,
                        llm_status="Live Gemini grounded answer generated",
                    )
                except json.JSONDecodeError as jde:
                    fallback_reason = f"Malformed JSON from Gemini: {str(jde)}"
                    break
                except asyncio.TimeoutError:
                    fallback_reason = f"504 DEADLINE_EXCEEDED: Gemini attempt timed out after {attempt_timeout:.1f}s"
                    if attempt >= max_attempts - 1:
                        break
                    backoff = min(6.0, (2 ** attempt) * 0.75) + random.uniform(0.05, 0.3)
                    if time.monotonic() + backoff >= deadline:
                        break
                    await self.sleep_fn(backoff)
                except Exception as exc:
                    fallback_reason = self._sanitize_error(exc)
                    if not self._is_transient_error(exc) or attempt >= max_attempts - 1:
                        break
                    backoff = min(6.0, (2 ** attempt) * 0.75) + random.uniform(0.05, 0.3)
                    if time.monotonic() + backoff >= deadline:
                        break
                    await self.sleep_fn(backoff)

        # Deterministic extractive fallback (strictly grounded in retrieved chunks)
        top_citations = [
            self._build_citation(idx, chunk)
            for idx, chunk in enumerate(ranked_chunks[: min(3, len(ranked_chunks))], start=1)
        ]
        summary_lines = []
        for c in top_citations:
            loc_parts = [c.original_filename]
            if c.page_number:
                loc_parts.append(f"Page {c.page_number}")
            if c.slide_number:
                loc_parts.append(f"Slide {c.slide_number}")
            if c.sheet_name:
                loc_parts.append(f"Sheet {c.sheet_name}")
            clean_excerpt = re.sub(r"\s+", " ", c.snippet or "").strip()
            summary_lines.append(
                f"{c.citation_index}. Source [{c.citation_index}] — {', '.join(loc_parts)}\n"
                f"   Excerpt: {clean_excerpt}"
            )
        fallback_answer = (
            f"[Grounded Fallback — Live Gemini synthesis unavailable: {fallback_reason}]\n"
            "Most relevant grounded excerpts from your documents:\n\n"
            + "\n\n".join(summary_lines)
        )

        return RagQueryResponse(
            question=req.question,
            answer=fallback_answer,
            insufficient_evidence=False,
            citations=top_citations,
            retrieval_stats=retrieval_stats,
            source="deterministic_fallback",
            gemini_model=self.model_name,
            llm_status=f"Deterministic fallback used ({fallback_reason})",
        )


rag_qa_service = RagQaService()
