import asyncio
import httpx
from app.main import app

async def test_health():
    print("\n=== RUNNING FASTAPI AI SERVICE HEALTH TESTS ===\n")
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        # Test 1: Root endpoint
        print("Test 1: GET /")
        response = await client.get("/")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "online"
        print(f"PASS: Root returned {data}")

        # Test 2: Top-level /health
        print("\nTest 2: GET /health")
        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "healthy"
        assert data["service"] == "agentflow-ai-engine"
        print(f"PASS: Health endpoint returned {data}")

        # Test 3: API prefix /api/v1/health
        print("\nTest 3: GET /api/v1/health")
        response = await client.get("/api/v1/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "healthy"
        print(f"PASS: /api/v1/health returned {data}")

    print("\n==========================================")
    print("ALL FASTAPI AI SERVICE TESTS PASSED!")
    print("==========================================\n")

if __name__ == "__main__":
    asyncio.run(test_health())
