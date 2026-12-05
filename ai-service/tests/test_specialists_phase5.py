import asyncio
import json
import time
import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.agents.specialists import (
    BusinessAgent,
    CareerAgent,
    DocumentAgent,
    EmailAgent,
    ITSupportAgent,
    list_specialists,
    route_task_to_specialist,
)
from app.api.hmac_auth import compute_hmac_signature
from app.agents.core.planner_agent import PlannerAgent
from app.config.settings import settings
from app.main import app
from app.schemas.document import RagCitation, RagQueryResponse
from app.schemas.problem import ProblemPlanRequest
from app.tools.base import SecurityViolation
from app.tools.registry import tool_registry


async def test_individual_specialists_and_tools():
    # 1. IT Support Agent (database diagnostics + app error debugging)
    it_agent = ITSupportAgent()
    db_call = it_agent.prepare_tool_call("Check mongodb database health", {"port": 27017})
    assert db_call["tool_name"] == "diagnose_database_connection"
    db_out = await tool_registry.execute_tool(db_call["tool_name"], db_call["tool_params"])
    assert db_out["db_type"] == "mongodb"
    assert isinstance(db_out["recommendations"], list) and len(db_out["recommendations"]) >= 1

    err_call = it_agent.prepare_tool_call(
        "Debug application exception",
        {"error_text": "ECONNREFUSED 127.0.0.1:6333 connection refused"},
    )
    assert err_call["tool_name"] == "analyze_application_error"
    err_out = await tool_registry.execute_tool(err_call["tool_name"], err_call["tool_params"])
    assert err_out["error_category"] == "network_connection_refused"

    # 1b. IT Support Agent system performance troubleshooting (read-only, no commands/modifications)
    for perf_prompt in (
        "My Windows laptop is running slowly. Analyze the possible causes and create a step-by-step troubleshooting plan. Do not execute any commands, delete files, change settings, or modify my system.",
        "My computer is overheating.",
        "My laptop battery drains quickly.",
        "My computer is using too much RAM.",
        "My laptop disk space is low.",
    ):
        routed_it = route_task_to_specialist(perf_prompt)
        assert routed_it.name == "IT Support Agent", f"Expected IT Support Agent for '{perf_prompt}', got {routed_it.name}"
        perf_call = it_agent.prepare_tool_call(perf_prompt, {"description": perf_prompt})
        assert perf_call["tool_name"] == "diagnose_system_performance", f"Expected diagnose_system_performance for '{perf_prompt}', got {perf_call['tool_name']}"
        assert tool_registry.get_tool("diagnose_system_performance").requires_approval is False
        assert tool_registry.get_tool("diagnose_system_performance").is_state_mutating is False
        perf_out = await tool_registry.execute_tool(perf_call["tool_name"], perf_call["tool_params"])
        assert perf_out["read_only"] is True
        assert perf_out["commands_executed"] is False
        assert perf_out["system_modified"] is False
        assert "user-reported symptoms" in perf_out["assessment_basis"].lower()
        assert len(perf_out["possible_causes"]) >= 2
        assert len(perf_out["diagnostic_checks"]) >= 2
        assert len(perf_out["troubleshooting_plan"]) >= 3
        assert perf_out["risk_level"] in ("low", "medium")
        assert len(perf_out["expected_outcomes"]) >= 1

    # 1c. IT Support Agent network troubleshooting workflow planning (takes priority over probe_network_socket & Windows/laptop/troubleshooting)
    for net_prompt in (
        "I have a simulated Wi-Fi connectivity problem on my Windows laptop. Create a network troubleshooting workflow. Identify possible DNS, router, network adapter and connectivity issues. Assign suitable specialist agents, provide validation criteria and generate a final report. This is a simulation only. Do not execute commands or modify my network.",
        "Create a network troubleshooting plan for my Windows laptop.",
        "Simulate network troubleshooting for DNS resolution failure.",
        "Provide network recommendations for intermittent Wi-Fi.",
        "Create a Wi-Fi diagnostic checklist. Planning only. Do not execute commands.",
        "Router connectivity issues are blocking internet access on LAN.",
        "Packet loss and network timeout on Ethernet adapter.",
    ):
        routed_net = route_task_to_specialist(net_prompt)
        assert routed_net.name == "IT Support Agent", f"Expected IT Support Agent for '{net_prompt}', got {routed_net.name}"
        net_call = it_agent.prepare_tool_call(net_prompt, {"description": net_prompt})
        assert net_call["tool_name"] == "plan_network_troubleshooting", f"Expected plan_network_troubleshooting for '{net_prompt}', got {net_call['tool_name']}"
        assert tool_registry.get_tool("plan_network_troubleshooting").requires_approval is False
        assert tool_registry.get_tool("plan_network_troubleshooting").is_state_mutating is False
        net_out = await tool_registry.execute_tool(net_call["tool_name"], net_call["tool_params"])
        assert net_out["read_only"] is True
        assert net_out["commands_executed"] is False
        assert net_out["network_modified"] is False
        assert net_out["problem_summary"]
        assert len(net_out["possible_causes"]) >= 2
        assert len(net_out["diagnostic_checklist"]) >= 2
        assert len(net_out["troubleshooting_stages"]) >= 3
        assert len(net_out["specialist_assignments"]) >= 2
        assert len(net_out["validation_criteria"]) >= 2
        assert len(net_out["expected_outcomes"]) >= 1
        assert net_out["final_report"]

    # 1d. Explicit socket probe requires explicit host & port, never invents targets, and respects no-execution guards
    probe_call = it_agent.prepare_tool_call("Probe 127.0.0.1 port 27017 for socket reachability", {})
    assert probe_call["tool_name"] == "probe_network_socket"
    assert probe_call["tool_params"]["host"] == "127.0.0.1"
    assert probe_call["tool_params"]["port"] == 27017

    try:
        it_agent.prepare_tool_call("Probe network socket reachability", {})
        assert False, "Expected ValueError when target host/port are missing"
    except ValueError:
        pass

    no_exec_call = it_agent.prepare_tool_call("Probe 127.0.0.1 port 27017. Do not execute commands.", {})
    assert no_exec_call["tool_name"] != "probe_network_socket"

    # 2. Email Agent (list_gmail_messages, read-only guard, draft, send approval gate)
    email_agent = EmailAgent()
    exact_user_prompt = (
        "Retrieve my latest 5 Gmail messages. Display sender, subject, received date and snippet. "
        "Do not send, delete, or modify."
    )
    list_call = email_agent.prepare_tool_call(exact_user_prompt, {"description": exact_user_prompt})
    assert list_call["tool_name"] == "list_gmail_messages", f"Unsafe routing: {list_call}"
    assert list_call["tool_params"]["max_results"] == 5
    list_out = await tool_registry.execute_tool(list_call["tool_name"], list_call["tool_params"])
    assert list_out["read_only"] is True

    for read_prompt in (
        "List my inbox emails",
        "Read recent Gmail messages",
        "Fetch latest 3 emails from inbox",
    ):
        rc = email_agent.prepare_tool_call(read_prompt, {})
        assert rc["tool_name"] == "list_gmail_messages", f"Expected list_gmail_messages for {read_prompt}"

    # PlannerAgent must NOT insert a send step for read-only Gmail request
    planner = PlannerAgent()
    ro_plan = planner.create_plan(
        ProblemPlanRequest(
            problem_id="p_ro_gmail",
            title="Retrieve Gmail",
            description=exact_user_prompt,
            category="email_task",
        )
    )
    assert ro_plan.requires_human_approval is False
    assert all("send" not in s.action.lower() or "do not send" in s.action.lower() for s in ro_plan.steps)

    # Send without recipient must be rejected (never invent client@company.com)
    try:
        email_agent.prepare_tool_call("Send email to client", {})
        assert False, "Expected ValueError when recipient is missing"
    except ValueError:
        pass

    cls_call = email_agent.prepare_tool_call(
        "Classify and summarize email",
        {"subject": "Urgent: Production 500 error", "body": "Users cannot log in since 9am."},
    )
    assert cls_call["tool_name"] == "classify_and_summarize_email"
    cls_out = await tool_registry.execute_tool(cls_call["tool_name"], cls_call["tool_params"])
    assert cls_out["urgency"] == "high"

    draft_call = email_agent.prepare_tool_call(
        "Draft response email",
        {"recipient": "ops@acme.com", "subject": "Status Update"},
    )
    draft_out = await tool_registry.execute_tool(draft_call["tool_name"], draft_call["tool_params"])
    assert draft_out["status"] == "draft_created"

    send_call = email_agent.prepare_tool_call(
        "Send email to client",
        {"recipient": "ops@acme.com", "subject": "Status Update"},
    )
    assert send_call["tool_name"] == "send_email_message"
    assert tool_registry.get_tool("send_email_message").requires_approval is True

    # Unauthorized live send must raise SecurityViolation when SMTP is configured
    old_host = settings.SMTP_HOST
    old_user = settings.SMTP_USER
    settings.SMTP_HOST = "smtp.example.com"
    settings.SMTP_USER = "noreply@example.com"
    try:
        await tool_registry.execute_tool("send_email_message", send_call["tool_params"])
        assert False, "Expected SecurityViolation when authorized=False with live SMTP"
    except SecurityViolation:
        pass
    finally:
        settings.SMTP_HOST = old_host
        settings.SMTP_USER = old_user

    # Authorized send without SMTP config must NOT fabricate live send
    settings.SMTP_HOST = ""
    try:
        unconf_out = await tool_registry.execute_tool(
            "send_email_message", {**send_call["tool_params"], "authorized": True}
        )
        assert unconf_out["status"] == "provider_not_configured"
        assert unconf_out["dry_run"] is True
    finally:
        settings.SMTP_HOST = old_host

    # 2b. Google Calendar read-only upcoming events routing & tool properties
    for cal_prompt in (
        "List my next 5 upcoming Google Calendar events",
        "List my upcoming calendar events.",
        "Show my next 5 events.",
        "View my Google Calendar.",
        "Read my calendar.",
    ):
        routed_spec = route_task_to_specialist(cal_prompt)
        assert routed_spec.name == "Email Agent", f"Expected Email Agent for '{cal_prompt}', got {routed_spec.name}"
        cal_call = routed_spec.prepare_tool_call(cal_prompt, {"description": cal_prompt})
        assert cal_call["tool_name"] == "list_google_calendar_events", f"Expected list_google_calendar_events for '{cal_prompt}', got {cal_call['tool_name']}"
        assert tool_registry.get_tool("list_google_calendar_events").requires_approval is False
        assert tool_registry.get_tool("list_google_calendar_events").is_state_mutating is False
    cal_out = await tool_registry.execute_tool("list_google_calendar_events", {"query": "", "max_results": 5})
    assert cal_out["read_only"] is True

    # 3. Document Agent (wired to Phase 4.3 RAG pipeline)
    doc_agent = DocumentAgent()
    rag_call = doc_agent.prepare_tool_call(
        "Summarize enterprise SLA document",
        {"user_id": "u_doc_1", "document_ids": ["d1"]},
    )
    assert rag_call["tool_name"] == "analyze_and_answer_documents"
    mocked_rag = RagQueryResponse(
        question="Summarize",
        answer="Uptime SLA is 99.95%.",
        insufficient_evidence=False,
        citations=[
            RagCitation(
                citation_index=1,
                document_id="d1",
                original_filename="sla.pdf",
                page_number=1,
                heading="SLA",
                snippet="99.95% uptime",
                score=0.92,
            )
        ],
        retrieval_stats={"selected_chunks": 1},
        source="gemini",
        gemini_model="gemini-3.8-flash",
        llm_status="Mocked RAG",
    )
    with patch("app.tools.document_rag_tool.rag_qa_service.answer_question", return_value=mocked_rag):
        doc_out = await tool_registry.execute_tool(rag_call["tool_name"], rag_call["tool_params"])
        assert doc_out["citations"][0]["original_filename"] == "sla.pdf"

    # 3b. Document Agent Google Drive listing must NEVER call Qdrant or Gemini embeddings
    drive_call = doc_agent.prepare_tool_call("list my latest 5 Google Drive files", {})
    assert drive_call["tool_name"] == "list_google_drive_files"
    assert drive_call["tool_params"]["max_results"] == 5
    with (
        patch("app.document_processing.embeddings.embedding_service.embed_query", side_effect=AssertionError("Must not embed")),
        patch("app.vector_store.qdrant_service.qdrant_store.search", side_effect=AssertionError("Must not query Qdrant")),
    ):
        drive_out = await tool_registry.execute_tool(drive_call["tool_name"], drive_call["tool_params"])
        assert drive_out["read_only"] is True

    # 4. Business Agent (CSV metrics + chart-ready data)
    biz_agent = BusinessAgent()
    biz_call = biz_agent.prepare_tool_call(
        "Analyze monthly revenue CSV",
        {"csv_content": "month,revenue,cost\nJan,10000,4000\nFeb,15000,5000"},
    )
    assert biz_call["tool_name"] == "analyze_business_data"
    biz_out = await tool_registry.execute_tool(biz_call["tool_name"], biz_call["tool_params"])
    assert biz_out["row_count"] == 2
    assert biz_out["numeric_metrics"]["revenue"]["sum"] == 25000.0
    assert biz_out["chart_data"]["labels"] == ["Jan", "Feb"]
    assert biz_out["chart_data"]["datasets"][0]["data"] == [10000.0, 15000.0]

    # 4b. Business Agent Google Sheets listing (read-only, no approval)
    sheets_call = biz_agent.prepare_tool_call("list my latest 5 Google Sheets spreadsheets", {})
    assert sheets_call["tool_name"] == "list_google_sheets"
    assert sheets_call["tool_params"]["max_results"] == 5
    assert tool_registry.get_tool("list_google_sheets").requires_approval is False
    sheets_out = await tool_registry.execute_tool(sheets_call["tool_name"], sheets_call["tool_params"])
    assert sheets_out["read_only"] is True

    # 4c. Regression tests: read-only spreadsheet requests always select list_google_sheets (even with csv_content or negated write)
    for read_prompt in (
        "Use list_google_sheets to list my latest 5 spreadsheets.",
        "List latest 5 Google Sheets",
        "Show my spreadsheets",
        "Read my spreadsheet",
        "View my ledger spreadsheets without appending",
    ):
        call = biz_agent.prepare_tool_call(
            read_prompt,
            {"csv_content": "month,revenue\nJan,1000", "description": read_prompt},
        )
        assert call["tool_name"] == "list_google_sheets", f"Expected list_google_sheets for '{read_prompt}', got {call['tool_name']}"

    # 4d. Explicit append/add row selects append_spreadsheet_row (requires approval)
    append_call = biz_agent.prepare_tool_call("Append a row to my spreadsheet", {})
    assert append_call["tool_name"] == "append_spreadsheet_row"
    assert tool_registry.get_tool("append_spreadsheet_row").requires_approval is True

    # 5. Career Agent (resume + skill gaps + interview questions)
    career_agent = CareerAgent()
    car_call = career_agent.prepare_tool_call(
        "Evaluate candidate resume",
        {
            "target_role": "AI Engineer",
            "resume_text": "Built Python FastAPI microservices and RAG pipelines with Docker.",
        },
    )
    assert car_call["tool_name"] == "analyze_career_profile"
    car_out = await tool_registry.execute_tool(car_call["tool_name"], car_call["tool_params"])
    assert "python" in car_out["detected_skills"]
    assert "qdrant" in car_out["skill_gaps"]
    assert len(car_out["interview_questions"]) >= 2

    # 5b. Career-planning request generates 4-step Planner -> Research -> Career -> Reporting workflow
    career_plan = planner.create_plan(
        ProblemPlanRequest(
            problem_id="p_career_roadmap",
            title="peter1",
            description="Full Stack Developer career-planning request and learning roadmap",
            category="career",
        )
    )
    assert [s.agent for s in career_plan.steps] == [
        "Planner Agent",
        "Research Agent",
        "Career Agent",
        "Reporting Agent",
    ]


async def test_routing_and_security_guards():
    assert route_task_to_specialist("Analyze Q1 revenue CSV chart").name == "Business Agent"
    assert route_task_to_specialist("list my latest 5 Google Sheets").name == "Business Agent"
    assert route_task_to_specialist("Evaluate my resume for AI role").name == "Career Agent"
    assert route_task_to_specialist("Create a 30-day Full Stack Developer learning plan covering JavaScript, React, Node.js, MongoDB, projects and interview preparation.").name == "Career Agent"
    assert route_task_to_specialist("Send email update to client").name == "Email Agent"
    assert route_task_to_specialist("Summarize PDF contract").name == "Document Agent"
    assert route_task_to_specialist("list my latest 5 Google Drive files").name == "Document Agent"
    assert route_task_to_specialist("Debug MongoDB timeout error").name == "IT Support Agent"

    # Security: shell/code execution blocked
    for bad in ("bash", "powershell", "eval", "python_script"):
        try:
            tool_registry.get_tool(bad)
            assert False, f"Expected SecurityViolation for {bad}"
        except SecurityViolation:
            pass

    # Security: non-localhost DB diagnostic blocked
    try:
        await tool_registry.execute_tool(
            "diagnose_database_connection",
            {"db_type": "mongodb", "host": "10.0.0.5", "port": 27017},
        )
        assert False, "Expected SecurityViolation for private IP"
    except SecurityViolation:
        pass


def test_fastapi_agents_endpoints():
    if not settings.INTERNAL_API_SECRET:
        settings.INTERNAL_API_SECRET = "test-internal-secret-phase5"

    client = TestClient(app)

    # GET /api/v1/ai/agents
    ts = str(int(time.time()))
    nonce = uuid.uuid4().hex
    sig = compute_hmac_signature(
        secret=settings.INTERNAL_API_SECRET,
        timestamp=ts,
        nonce=nonce,
        method="GET",
        path="/api/v1/ai/agents",
        body_bytes=b"",
    )
    res = client.get(
        "/api/v1/ai/agents",
        headers={
            "x-internal-timestamp": ts,
            "x-internal-nonce": nonce,
            "x-internal-signature": sig,
        },
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["count"] == 5
    assert all(a["tools_ready"] for a in data["agents"])

    # POST /api/v1/ai/agents/route
    payload = {"task": "Analyze monthly CSV revenue", "context": {"csv_content": "m,rev\nJan,100"}}
    body = json.dumps(payload).encode("utf-8")
    ts2 = str(int(time.time()))
    nonce2 = uuid.uuid4().hex
    sig2 = compute_hmac_signature(
        secret=settings.INTERNAL_API_SECRET,
        timestamp=ts2,
        nonce=nonce2,
        method="POST",
        path="/api/v1/ai/agents/route",
        body_bytes=body,
    )
    r2 = client.post(
        "/api/v1/ai/agents/route",
        content=body,
        headers={
            "Content-Type": "application/json",
            "x-internal-timestamp": ts2,
            "x-internal-nonce": nonce2,
            "x-internal-signature": sig2,
        },
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["agent_name"] == "Business Agent"
    assert r2.json()["requires_approval"] is False


if __name__ == "__main__":
    asyncio.run(test_individual_specialists_and_tools())
    asyncio.run(test_routing_and_security_guards())
    test_fastapi_agents_endpoints()
    assert len(list_specialists()) == 5
    print("ALL_PHASE5_SPECIALIST_TESTS_PASSED")
