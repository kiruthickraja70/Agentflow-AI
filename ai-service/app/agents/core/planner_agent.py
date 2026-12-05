import uuid
from typing import List, Dict, Any
from app.schemas.problem import ProblemPlanRequest, ProblemPlanResponse, ExecutionStep
from app.agents.core.understanding_agent import SPECIALISTS_MAP

class PlannerAgent:
    def __init__(self):
        pass

    def create_plan(self, req: ProblemPlanRequest) -> ProblemPlanResponse:
        category = req.category
        plan_id = f"plan_{uuid.uuid4().hex[:10]}"
        selected_agents = SPECIALISTS_MAP.get(category, ["Planner Agent", "Validation Agent", "Reporting Agent"])

        steps: List[ExecutionStep] = []
        requires_approval = False
        approval_summary = None

        if category == "it_support":
            steps.append(ExecutionStep(
                step_number=1,
                agent="Understanding Agent",
                action="Extract Configuration & Error Signatures",
                description="Analyze stack trace, connection parameters and environment variables.",
                depends_on=[],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=2,
                agent="IT Support Agent",
                action="Technical Diagnostic & Root Cause Analysis",
                description="Probe database port, verify connection string formatting and check service health.",
                depends_on=[1],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=3,
                agent="Execution Agent",
                action="Apply Remediation / Service Restart",
                description="Execute non-destructive configuration update or database connection restart.",
                depends_on=[2],
                requires_approval=True,
                approval_reason="Service restart or configuration file update requires operator approval."
            ))
            steps.append(ExecutionStep(
                step_number=4,
                agent="Validation Agent",
                action="Verify Health & Re-test Connection",
                description="Send probe request to ensure port is listening and connections succeed.",
                depends_on=[3],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=5,
                agent="Reporting Agent",
                action="Generate Troubleshooting Report",
                description="Document root cause, remediation steps performed and preventative recommendations.",
                depends_on=[4],
                requires_approval=False
            ))
            requires_approval = True
            approval_summary = "Remediation step involves executing service restart or configuration patch."

        elif category == "email_task":
            combined = f"{req.title} {req.description}".lower()
            is_calendar_read_only = (
                any(k in combined for k in ("calendar", "google calendar", "events", "event", "upcoming", "list_google_calendar_events"))
                and any(k in combined for k in ("list", "show", "fetch", "retrieve", "read", "view", "upcoming", "next", "my"))
                and not any(k in combined for k in ("send email", "send a reply", "dispatch email", "create event", "schedule meeting"))
            )
            is_read_only_req = (
                any(k in combined for k in ("do not send", "don't send", "not send", "read-only", "read only", "retrieve", "list", "latest", "fetch"))
                and not any(k in combined for k in ("send email", "send a reply", "dispatch email"))
            )
            if is_calendar_read_only:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Email Agent",
                    action=req.description or "List my next 5 upcoming Google Calendar events",
                    description="Read-only retrieval of upcoming Google Calendar events via Express OAuth integration.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Reporting Agent",
                    action="Compile Read-Only Google Calendar Summary",
                    description="Format retrieved upcoming calendar events without creating or modifying events.",
                    depends_on=[1],
                    requires_approval=False
                ))
                requires_approval = False
                approval_summary = None
            elif is_read_only_req:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Email Agent",
                    action=req.description or "Retrieve latest 5 Gmail messages",
                    description="Read-only retrieval of latest Gmail messages (sender, subject, date, snippet).",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Reporting Agent",
                    action="Compile Read-Only Gmail Summary",
                    description="Format retrieved Gmail metadata without sending, deleting, or modifying messages.",
                    depends_on=[1],
                    requires_approval=False
                ))
                requires_approval = False
                approval_summary = None
            else:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Email Agent",
                    action="Scan & Classify Inbox Messages",
                    description="Filter emails matching criteria, summarize threads and extract deadlines.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Email Agent",
                    action="Draft Contextual Response",
                    description="Formulate structured reply draft based on extracted context.",
                    depends_on=[1],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=3,
                    agent="Execution Agent",
                    action="Send External Email Communication",
                    description="Dispatch approved email draft to external recipients via Gmail OAuth.",
                    depends_on=[2],
                    requires_approval=True,
                    approval_reason="Sending external communications requires explicit user authorization."
                ))
                steps.append(ExecutionStep(
                    step_number=4,
                    agent="Validation Agent",
                    action="Verify Dispatch & Create Task Record",
                    description="Confirm message delivery and log follow-up task with deadline in Task Manager.",
                    depends_on=[3],
                    requires_approval=False
                ))
                requires_approval = True
                approval_summary = "External email dispatch requires explicit user confirmation."

        elif category == "document_intelligence":
            steps.append(ExecutionStep(
                step_number=1,
                agent="Document Agent",
                action="Extract Text & Structure Document",
                description="Parse PDF, DOCX or spreadsheet into clean chunked tokens with metadata.",
                depends_on=[],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=2,
                agent="Research Agent",
                action="Vector Indexing & Semantic Search",
                description="Generate vector embeddings and store in Qdrant collection for grounded RAG.",
                depends_on=[1],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=3,
                agent="Validation Agent",
                action="Validate Grounded Answers & Citations",
                description="Cross-reference answers against source document chunks with page citations.",
                depends_on=[2],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=4,
                agent="Reporting Agent",
                action="Compile Document Intelligence Summary",
                description="Generate comprehensive synthesis with citations and extracted entities.",
                depends_on=[3],
                requires_approval=False
            ))

        elif category == "business_ops":
            combined = f"{req.title} {req.description}".lower()
            is_sheets_read_only = (
                any(k in combined for k in ("google sheet", "google sheets", "spreadsheet", "spreadsheets", "gsheet", "list_google_sheets"))
                and any(k in combined for k in ("list", "show", "fetch", "retrieve", "read", "view", "latest", "recent", "get", "my"))
                and not any(k in combined for k in ("append", "add row", "insert row", "write row"))
            )
            if is_sheets_read_only:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Business Agent",
                    action=req.description or "List latest 5 Google Sheets spreadsheets",
                    description="Read-only listing of Google Sheets spreadsheets via Express OAuth integration.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Reporting Agent",
                    action="Compile Read-Only Google Sheets Summary",
                    description="Format retrieved spreadsheet metadata without modifying or appending rows.",
                    depends_on=[1],
                    requires_approval=False
                ))
                requires_approval = False
                approval_summary = None
            else:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Business Agent",
                    action="Extract Business Transactions & Order Data",
                    description="Parse invoice/order data and categorize line items.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Validation Agent",
                    action="Validate Totals & Tax Compliance",
                    description="Verify mathematical accuracy of line items and reconcile balances.",
                    depends_on=[1],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=3,
                    agent="Execution Agent",
                    action="Update Ledger / Google Sheet Record",
                    description="Append reconciled records to corporate operations sheet.",
                    depends_on=[2],
                    requires_approval=True,
                    approval_reason="Writing updates to live business ledger records requires operator sign-off."
                ))
                requires_approval = True
                approval_summary = "Modifying business database or spreadsheet ledger requires operator sign-off."

        elif category == "career":
            combined = f"{req.title} {req.description}".lower()
            is_resume_review = any(k in combined for k in ("resume", "cv", "uploaded document", "pdf"))
            if is_resume_review:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Document Agent",
                    action="Parse Resume & Experience Highlights",
                    description="Extract skills, education, job tenure and achievements.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Career Agent",
                    action="Skill Gap Analysis & Match Scoring",
                    description="Benchmark qualifications against target job description.",
                    depends_on=[1],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=3,
                    agent="Reporting Agent",
                    action="Generate Actionable Career Recommendations",
                    description="Produce tailored resume improvements, bullet suggestions and interview prep plan.",
                    depends_on=[2],
                    requires_approval=False
                ))
            else:
                steps.append(ExecutionStep(
                    step_number=1,
                    agent="Planner Agent",
                    action=f"Understand and plan career task: {req.title or 'Career Planning'}",
                    description="Break down the career planning request, target role, and milestone objectives.",
                    depends_on=[],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=2,
                    agent="Research Agent",
                    action=f"Research relevant skills for {req.description or req.title or 'target role'}",
                    description="Identify core technical competencies, frameworks, tools, and industry expectations.",
                    depends_on=[1],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=3,
                    agent="Career Agent",
                    action=f"Create learning roadmap for {req.description or req.title or 'target role'}",
                    description="Build a structured learning roadmap, skill gap analysis, and interview prep guidance.",
                    depends_on=[2],
                    requires_approval=False
                ))
                steps.append(ExecutionStep(
                    step_number=4,
                    agent="Reporting Agent",
                    action="Generate final career planning report",
                    description="Compile the researched skills, learning roadmap, and actionable next steps.",
                    depends_on=[3],
                    requires_approval=False
                ))
                selected_agents = ["Planner Agent", "Research Agent", "Career Agent", "Reporting Agent"]

        else: # general
            steps.append(ExecutionStep(
                step_number=1,
                agent="Understanding Agent",
                action="Problem Clarification & Scope Framing",
                description="Breakdown unstructured intent into measurable sub-goals.",
                depends_on=[],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=2,
                agent="Research Agent",
                action="Knowledge Retrieval & Fact Verification",
                description="Retrieve background context and technical documentation.",
                depends_on=[1],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=3,
                agent="Validation Agent",
                action="Review Findings & Quality Scoring",
                description="Verify logical coherence and practical viability of recommendations.",
                depends_on=[2],
                requires_approval=False
            ))
            steps.append(ExecutionStep(
                step_number=4,
                agent="Reporting Agent",
                action="Compile Resolution Report",
                description="Assemble transparent solution documentation with next steps.",
                depends_on=[3],
                requires_approval=False
            ))

        estimated_duration = len(steps) * 8

        return ProblemPlanResponse(
            problem_id=req.problem_id,
            plan_id=plan_id,
            selected_agents=selected_agents,
            steps=steps,
            estimated_duration_seconds=estimated_duration,
            requires_human_approval=requires_approval,
            approval_summary=approval_summary
        )
