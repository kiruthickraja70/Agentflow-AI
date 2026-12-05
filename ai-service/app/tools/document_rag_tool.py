from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field
from app.rag.qa_service import rag_qa_service
from app.schemas.document import RagQueryRequest
from app.tools.base import BaseTool, SecurityViolation


class DriveListInput(BaseModel):
    query: str = Field(default="", description="Optional Drive filename filter")
    max_results: int = Field(default=5, ge=1, le=50, description="Maximum number of Drive files to return")


class DriveListOutput(BaseModel):
    status: str
    read_only: bool = True
    count: int = 0
    files: List[Dict[str, Any]] = []
    note: str = ""


class DriveListTool(BaseTool):
    name = "list_google_drive_files"
    description = "Read-only Google Drive file listing fulfilled securely via Express OAuth integration."
    input_schema = DriveListInput
    output_schema = DriveListOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: DriveListInput) -> DriveListOutput:
        # Express fulfills the live Google Drive REST call using the user's encrypted OAuth tokens.
        # FastAPI never receives Google OAuth secrets or tokens, and never invokes Qdrant/RAG here.
        return DriveListOutput(
            status="delegated_to_express_oauth",
            read_only=True,
            count=0,
            files=[],
            note=f"Read-only request for latest {validated_input.max_results} Google Drive files.",
        )


class DocumentRagToolInput(BaseModel):
    user_id: str = Field(..., min_length=1)
    query: str = Field(..., min_length=1, max_length=2000)
    mode: str = Field(default="qa", description="qa, summarize, or analyze")
    document_ids: Optional[List[str]] = None
    top_k: int = Field(default=5, ge=1, le=15)


class DocumentRagToolOutput(BaseModel):
    mode: str
    answer: str
    insufficient_evidence: bool
    citations: List[Dict[str, Any]]
    source: str
    retrieval_stats: Dict[str, Any]


class DocumentRagTool(BaseTool):
    name = "analyze_and_answer_documents"
    description = "Summarizes, analyzes, and answers multi-document questions using the Phase 4.3 Hybrid RAG pipeline."
    input_schema = DocumentRagToolInput
    output_schema = DocumentRagToolOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: DocumentRagToolInput) -> DocumentRagToolOutput:
        if not validated_input.user_id.strip():
            raise SecurityViolation("user_id is required for document RAG access.")

        prefix = ""
        if validated_input.mode == "summarize":
            prefix = "Summarize the key points from the selected documents: "
        elif validated_input.mode == "analyze":
            prefix = "Analyze key findings, metrics, and risks from the selected documents: "

        req = RagQueryRequest(
            user_id=validated_input.user_id,
            question=f"{prefix}{validated_input.query}".strip(),
            document_ids=validated_input.document_ids,
            top_k=validated_input.top_k,
        )
        res = await rag_qa_service.answer_question(req)
        return DocumentRagToolOutput(
            mode=validated_input.mode,
            answer=res.answer,
            insufficient_evidence=res.insufficient_evidence,
            citations=[c.model_dump() for c in res.citations],
            source=res.source,
            retrieval_stats=res.retrieval_stats,
        )
