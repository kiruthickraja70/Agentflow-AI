import asyncio
import httpx
from app.main import app

async def run_ai_agent_tests():
    print("\n=== RUNNING UNDERSTANDING & PLANNER AGENT TESTS ===\n")
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        # TEST 1: Understanding Agent - IT Support Problem Classification
        print("Test 1: IT Support Problem Analysis (POST /api/v1/ai/analyze)")
        it_req = {
            "problem_id": "prob_test_it_1",
            "title": "MongoDB Connection Failed",
            "description": "My MongoDB database is not connecting with connection timeout on port 27017. Analyze the error and help me fix it.",
            "category": "general" # Will be auto-classified
        }
        res1 = await client.post("/api/v1/ai/analyze", json=it_req)
        assert res1.status_code == 200, f"Expected 200, got {res1.status_code}: {res1.text}"
        data1 = res1.json()
        assert data1["category"] == "it_support", f"Expected category it_support, got {data1['category']}"
        assert len(data1["requirements"]) > 0, "Expected requirements to be populated"
        assert "IT Support Agent" in data1["recommended_specialists"], "Expected IT Support Agent to be recommended"
        print(f"PASS: Auto-classified as '{data1['category']}' with specialists: {data1['recommended_specialists']}")
        print(f"      Requirements: {data1['requirements']}")
        print(f"      Clarification Questions: {data1['clarification_questions']}")

        # TEST 2: Understanding Agent - Missing Information Detection
        print("\nTest 2: Missing Information Detection on Vague Email Problem")
        email_req = {
            "problem_id": "prob_test_email_2",
            "title": "Check urgent emails",
            "description": "I need to check my inbox and draft responses for urgent emails.",
            "category": "email_task"
        }
        res2 = await client.post("/api/v1/ai/analyze", json=email_req)
        assert res2.status_code == 200
        data2 = res2.json()
        assert data2["category"] == "email_task"
        assert len(data2["missing_information"]) > 0, "Should detect missing information"
        assert len(data2["clarification_questions"]) > 0, "Should generate clarification questions"
        print(f"PASS: Detected missing info: {data2['missing_information']}")
        print(f"      Generated question: {data2['clarification_questions'][0]}")

        # TEST 3: Planner Agent - Structured Execution Plan formulation
        print("\nTest 3: Planner Agent Formulate Plan (POST /api/v1/ai/plan)")
        plan_req = {
            "problem_id": "prob_test_it_1",
            "title": "MongoDB Connection Failed",
            "description": "My MongoDB database is not connecting with connection timeout on port 27017.",
            "category": "it_support",
            "requirements": data1["requirements"]
        }
        res3 = await client.post("/api/v1/ai/plan", json=plan_req)
        assert res3.status_code == 200
        plan_data = res3.json()
        assert plan_data["plan_id"].startswith("plan_")
        assert len(plan_data["steps"]) >= 4, f"Expected at least 4 steps, got {len(plan_data['steps'])}"
        assert plan_data["requires_human_approval"] == True, "Destructive / remediation steps should require approval"
        # Check DAG step ordering
        for step in plan_data["steps"]:
            assert "step_number" in step
            assert "agent" in step
            assert "action" in step
        print(f"PASS: Formulated {len(plan_data['steps'])} steps, approval required: {plan_data['requires_human_approval']}")
        print(f"      Approval summary: {plan_data['approval_summary']}")

        # TEST 4: LangGraph Orchestration Pipeline
        print("\nTest 4: LangGraph Orchestration Pipeline (POST /api/v1/ai/orchestrate)")
        res4 = await client.post("/api/v1/ai/orchestrate", json=it_req)
        assert res4.status_code == 200
        graph_data = res4.json()
        assert graph_data["success"] == True
        assert graph_data["analysis"] is not None
        assert graph_data["plan"] is not None
        print(f"PASS: LangGraph completed end-to-end orchestration from Understanding to Planning")

    print("\n=======================================================")
    print("ALL AI UNDERSTANDING & PLANNER TESTS PASSED!")
    print("=======================================================\n")

if __name__ == "__main__":
    asyncio.run(run_ai_agent_tests())
