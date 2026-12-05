import asyncio
import sys
from app.schemas.problem import ProblemAnalyzeRequest
from app.agents.core.understanding_agent import UnderstandingAgent


async def run_live_connectivity_check():
    print("\n=== LIVE GEMINI 3.8 FLASH CONNECTIVITY TEST ===\n")
    agent = UnderstandingAgent()
    if not agent.is_api_key_configured():
        print("SKIPPED: GEMINI_API_KEY is not configured in ai-service/.env")
        return 0

    print(f"Configured model: {agent.model_name}")
    print(f"Max retries: {agent.max_retries}, Request timeout: {agent.request_timeout_ms}ms, Total deadline: {agent.total_deadline_seconds}s")

    req = ProblemAnalyzeRequest(
        problem_id="prob_live_gemini_check",
        title="MongoDB connection timeout on port 27017",
        description="Node.js backend fails to connect to MongoDB Atlas due to DNS SRV lookup error.",
        category="general",
    )

    result = await agent.analyze(req)
    print(f"Result source: {result.source}")
    print(f"Result category: {result.category}")
    print(f"Result gemini_model: {result.gemini_model}")
    print(f"Result llm_status: {result.llm_status}")
    print(f"Result requirements count: {len(result.requirements)}")

    if result.source == "gemini":
        print("\nLIVE TEST RESULT: PASSED (Live Gemini 3.8 Flash inference succeeded)")
        return 0
    else:
        print("\nLIVE TEST RESULT: FALLBACK ENGAGED (Live Gemini returned transient/provider error; fallback did NOT claim Gemini success)")
        return 1


if __name__ == "__main__":
    exit_code = asyncio.run(run_live_connectivity_check())
    sys.exit(exit_code)
