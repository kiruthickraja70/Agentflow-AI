from typing import List, Dict, Any
from pydantic import BaseModel, Field
from app.tools.base import BaseTool

KNOWLEDGE_DOCS = [
    {
        "topic": "mongodb_connection_refused",
        "category": "it_support",
        "summary": "MongoDB connection timeout or ECONNREFUSED typically occurs when the mongod service is not running on port 27017, or the bindIp is restricted to 127.0.0.1 while a remote client is connecting.",
        "citations": ["MongoDB Ops Guide - Section 4: Socket Connectivity", "Agentflow IT Troubleshooting Protocol #12"],
        "recommended_steps": [
            "Verify mongod daemon status on host",
            "Probe TCP socket on 127.0.0.1:27017",
            "Inspect /var/log/mongodb/mongod.log for panic or shutdown messages",
            "Verify net.bindIp in mongod.conf"
        ]
    },
    {
        "topic": "email_triage_best_practices",
        "category": "email_task",
        "summary": "Customer triage requires extracting sender priority, identifying deadline entities, and formulating draft responses without external dispatch.",
        "citations": ["Standard Operating Procedure: Support Inbox SLA"],
        "recommended_steps": [
            "Classify email priority based on keyword semantics",
            "Extract required completion date",
            "Draft response into approval queue"
        ]
    },
    {
        "topic": "career_full_stack_developer_roadmap",
        "category": "career",
        "summary": "Full Stack Developer career planning covers HTML/CSS/JavaScript/TypeScript, React frontend architecture, Node.js/Express or Python/FastAPI APIs, SQL/NoSQL databases, testing, and Docker deployment.",
        "citations": ["Agentflow Career Engineering Competency Matrix", "Full Stack Learning Roadmap Guide"],
        "recommended_steps": [
            "Define target Full Stack Developer role scope and baseline skills",
            "Research core frontend, backend, database, and DevOps competencies",
            "Structure a phased learning roadmap with portfolio projects",
            "Compile final career readiness report and interview preparation plan"
        ]
    }
]

class KnowledgeQueryInput(BaseModel):
    query: str = Field(..., description="Technical error or topic query")
    category: str = Field(default="it_support")

class KnowledgeQueryOutput(BaseModel):
    matched_topic: str
    summary: str
    citations: List[str]
    recommended_steps: List[str]

class KnowledgeBaseTool(BaseTool):
    name = "query_knowledge_base"
    description = "Read-only access to grounded troubleshooting guides and operating documentation."
    input_schema = KnowledgeQueryInput
    output_schema = KnowledgeQueryOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: KnowledgeQueryInput) -> KnowledgeQueryOutput:
        query_words = set(validated_input.query.lower().split())
        best_doc = KNOWLEDGE_DOCS[0]
        max_overlap = -1

        for doc in KNOWLEDGE_DOCS:
            doc_words = set((doc["topic"] + " " + doc["summary"]).lower().split())
            overlap = len(query_words.intersection(doc_words))
            if overlap > max_overlap:
                max_overlap = overlap
                best_doc = doc

        return KnowledgeQueryOutput(
            matched_topic=best_doc["topic"],
            summary=best_doc["summary"],
            citations=best_doc["citations"],
            recommended_steps=best_doc["recommended_steps"]
        )
