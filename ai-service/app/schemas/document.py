from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any

class DocumentExtractRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: Optional[str] = None
    content_base64: str = Field(..., min_length=1)

class ExtractedSection(BaseModel):
    section_index: int
    page_number: Optional[int] = None
    slide_number: Optional[int] = None
    sheet_name: Optional[str] = None
    heading: Optional[str] = None
    text: str

class DocumentExtractResponse(BaseModel):
    filename: str
    file_format: str
    page_count: Optional[int] = None
    section_count: int
    total_characters: int
    word_count: int
    sections: List[ExtractedSection]
    full_text: str
    metadata: Dict[str, Any] = {}


class DocumentIndexRequest(BaseModel):
    document_id: str = Field(..., min_length=1)
    user_id: str = Field(..., min_length=1)
    original_filename: str = Field(..., min_length=1)
    file_format: str = Field(..., min_length=1)
    sections: List[ExtractedSection] = []
    full_text: str = ""
    chunk_size: Optional[int] = Field(default=None, ge=100, le=8000)
    chunk_overlap: Optional[int] = Field(default=None, ge=0, le=2000)


class DocumentIndexResponse(BaseModel):
    document_id: str
    collection_name: str
    chunk_count: int
    vector_dimensions: int
    embedding_model: str
    indexed_at: str


class DocumentSearchRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    query: str = Field(..., min_length=1, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=20)
    document_id: Optional[str] = None
    min_score: Optional[float] = Field(default=None, ge=-1.0, le=1.0)


class DocumentSearchResult(BaseModel):
    chunk_id: str
    score: float
    document_id: Optional[str] = None
    original_filename: Optional[str] = None
    file_format: Optional[str] = None
    chunk_index: Optional[int] = None
    section_index: Optional[int] = None
    page_number: Optional[int] = None
    slide_number: Optional[int] = None
    sheet_name: Optional[str] = None
    heading: Optional[str] = None
    text: str


class DocumentSearchResponse(BaseModel):
    query: str
    count: int
    results: List[DocumentSearchResult]


class DocumentDeleteVectorsRequest(BaseModel):
    document_id: str = Field(..., min_length=1)
    user_id: str = Field(..., min_length=1)


class ChatTurn(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., min_length=1, max_length=4000)


class RagQueryRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    question: str = Field(..., min_length=1, max_length=2000)
    document_ids: Optional[List[str]] = None
    conversation_history: List[ChatTurn] = []
    top_k: int = Field(default=5, ge=1, le=15)
    alpha: float = Field(default=0.65, ge=0.0, le=1.0)
    mmr_lambda: float = Field(default=0.7, ge=0.0, le=1.0)


class RagCitation(BaseModel):
    citation_index: int
    document_id: str
    original_filename: str
    file_format: Optional[str] = None
    page_number: Optional[int] = None
    slide_number: Optional[int] = None
    sheet_name: Optional[str] = None
    heading: Optional[str] = None
    section_index: Optional[int] = None
    chunk_index: Optional[int] = None
    snippet: str
    score: float
    vector_score: float = 0.0
    bm25_score: float = 0.0


class RagQueryResponse(BaseModel):
    question: str
    answer: str
    insufficient_evidence: bool = False
    citations: List[RagCitation] = []
    retrieval_stats: Dict[str, Any] = {}
    source: str
    gemini_model: str
    llm_status: str
