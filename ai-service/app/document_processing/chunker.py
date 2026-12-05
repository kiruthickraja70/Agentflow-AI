import re
import uuid
from typing import List, Optional
from pydantic import BaseModel
from app.schemas.document import ExtractedSection
from app.config.settings import settings


class DocumentChunk(BaseModel):
    chunk_id: str
    chunk_index: int
    document_id: str
    user_id: str
    original_filename: str
    file_format: str
    section_index: int
    page_number: Optional[int] = None
    slide_number: Optional[int] = None
    sheet_name: Optional[str] = None
    heading: Optional[str] = None
    text: str
    char_count: int


class TextChunker:
    """
    Section-aware text chunker that preserves document, user, and structural
    source metadata (page, slide, sheet, heading, section index) across chunks.
    """

    def __init__(
        self,
        default_chunk_size: int = settings.CHUNK_SIZE_CHARS,
        default_chunk_overlap: int = settings.CHUNK_OVERLAP_CHARS,
    ):
        self.default_chunk_size = default_chunk_size
        self.default_chunk_overlap = default_chunk_overlap

    @staticmethod
    def deterministic_chunk_id(document_id: str, chunk_index: int) -> str:
        return str(uuid.uuid5(uuid.NAMESPACE_URL, f"agentflow:{document_id}:{chunk_index}"))

    def _split_text_with_overlap(
        self, text: str, chunk_size: int, chunk_overlap: int
    ) -> List[str]:
        cleaned = re.sub(r"\n{3,}", "\n\n", text.strip())
        if not cleaned:
            return []
        if len(cleaned) <= chunk_size:
            return [cleaned]

        chunks: List[str] = []
        start = 0
        text_len = len(cleaned)
        safe_overlap = min(chunk_overlap, max(0, chunk_size // 3))

        while start < text_len:
            end = min(start + chunk_size, text_len)
            if end < text_len:
                # Prefer natural boundary near end of window
                window = cleaned[start:end]
                split_at = -1
                for sep in ("\n\n", "\n", ". ", "; ", " "):
                    pos = window.rfind(sep)
                    if pos > chunk_size // 2:
                        split_at = start + pos + len(sep)
                        break
                if split_at > start:
                    end = split_at

            segment = cleaned[start:end].strip()
            if segment:
                chunks.append(segment)

            if end >= text_len:
                break

            next_start = max(start + 1, end - safe_overlap)
            start = next_start

        return chunks

    def chunk_document(
        self,
        *,
        document_id: str,
        user_id: str,
        original_filename: str,
        file_format: str,
        sections: List[ExtractedSection],
        full_text: str = "",
        chunk_size: Optional[int] = None,
        chunk_overlap: Optional[int] = None,
    ) -> List[DocumentChunk]:
        size = chunk_size or self.default_chunk_size
        overlap = chunk_overlap if chunk_overlap is not None else self.default_chunk_overlap

        if size < 100:
            raise ValueError("chunk_size must be at least 100 characters.")
        if overlap < 0 or overlap >= size:
            raise ValueError("chunk_overlap must be >= 0 and less than chunk_size.")

        effective_sections = list(sections)
        if not effective_sections and full_text.strip():
            effective_sections = [
                ExtractedSection(section_index=1, text=full_text.strip())
            ]

        result: List[DocumentChunk] = []
        chunk_idx = 0

        for sec in effective_sections:
            sec_text = (sec.text or "").strip()
            if not sec_text:
                continue

            pieces = self._split_text_with_overlap(sec_text, size, overlap)
            for piece in pieces:
                chunk_idx += 1
                result.append(
                    DocumentChunk(
                        chunk_id=self.deterministic_chunk_id(document_id, chunk_idx),
                        chunk_index=chunk_idx,
                        document_id=document_id,
                        user_id=user_id,
                        original_filename=original_filename,
                        file_format=file_format,
                        section_index=sec.section_index,
                        page_number=sec.page_number,
                        slide_number=sec.slide_number,
                        sheet_name=sec.sheet_name,
                        heading=sec.heading,
                        text=piece,
                        char_count=len(piece),
                    )
                )

        return result


text_chunker = TextChunker()
