import unittest
from unittest.mock import MagicMock, patch, ANY
from app.schemas.problem import ProblemAnalyzeRequest
from app.agents.core.understanding_agent import UnderstandingAgent


class TestGeminiUnitIntegration(unittest.IsolatedAsyncioTestCase):
    async def test_successful_gemini_json_response(self):
        """Verify successful google-genai structured JSON response handling"""
        sleep_calls = []

        async def mock_sleep(s):
            sleep_calls.append(s)

        agent = UnderstandingAgent(sleep_fn=mock_sleep)
        agent.api_key = "fake-test-key-for-unit-test-only"

        mock_gemini_output = """```json
        {
          "category": "it_support",
          "detected_intent": "Resolve production database connection refused error on port 27017",
          "requirements": ["Verify port 27017 socket", "Inspect MongoDB configuration"],
          "missing_information": ["Target host IP"],
          "clarification_questions": ["Is this a replica set or standalone node?"],
          "recommended_specialists": ["IT Support Agent", "Validation Agent"],
          "confidence_score": 0.98
        }
        ```"""

        mock_response = MagicMock()
        mock_response.text = mock_gemini_output

        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = mock_response

        with patch("google.genai.Client", return_value=mock_client) as mock_client_cls:
            req = ProblemAnalyzeRequest(
                problem_id="prob_gemini_test",
                title="MongoDB down",
                description="Database down on 27017",
                category="general",
            )
            result = await agent.analyze(req)

            mock_client_cls.assert_called_with(
                api_key="fake-test-key-for-unit-test-only",
                http_options=ANY,
            )
            call_kwargs = mock_client.models.generate_content.call_args.kwargs
            self.assertEqual(call_kwargs["model"], "gemini-3.8-flash")
            self.assertEqual(result.source, "gemini")
            self.assertEqual(result.category, "it_support")
            self.assertEqual(result.gemini_model, "gemini-3.8-flash")
            self.assertEqual(result.llm_status, "Live Gemini analysis successful")
            self.assertEqual(sleep_calls, [])
            print("✓ PASS: Successful google-genai response handling verified")

    async def test_transient_503_504_retry_with_backoff_and_jitter(self):
        """Verify bounded exponential backoff with jitter retries 503/504 and recovers"""
        sleep_calls = []

        async def mock_sleep(s):
            sleep_calls.append(s)

        agent = UnderstandingAgent(sleep_fn=mock_sleep)
        agent.api_key = "fake-test-key-for-unit-test-only"

        mock_ok = MagicMock()
        mock_ok.text = '{"category":"it_support","detected_intent":"Fix DB","requirements":["Probe"],"missing_information":[],"clarification_questions":[],"recommended_specialists":["IT Support Agent"],"confidence_score":0.95}'

        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = [
            Exception("503 UNAVAILABLE: high demand"),
            Exception("504 DEADLINE_EXCEEDED: timeout"),
            mock_ok,
        ]

        with patch("google.genai.Client", return_value=mock_client):
            req = ProblemAnalyzeRequest(
                problem_id="prob_retry_recover",
                title="MongoDB timeout",
                description="Database timeout on 27017",
                category="general",
            )
            result = await agent.analyze(req)

            self.assertEqual(result.source, "gemini")
            self.assertEqual(mock_client.models.generate_content.call_count, 3)
            self.assertEqual(len(sleep_calls), 2)
            self.assertTrue(1.1 <= sleep_calls[0] <= 1.5, f"Expected jittered ~1s backoff, got {sleep_calls[0]}")
            self.assertTrue(2.1 <= sleep_calls[1] <= 2.5, f"Expected jittered ~2s backoff, got {sleep_calls[1]}")
            print(f"✓ PASS: Transient 503/504 retried with backoff+jitter {sleep_calls} and recovered")

    async def test_transient_retry_exhaustion_falls_back_cleanly(self):
        """Verify max retries exhaustion engages fallback without claiming Gemini success"""
        sleep_calls = []

        async def mock_sleep(s):
            sleep_calls.append(s)

        agent = UnderstandingAgent(sleep_fn=mock_sleep)
        agent.api_key = "fake-secret-key-12345"

        mock_client = MagicMock()
        mock_client.models.generate_content.side_effect = Exception(
            "503 UNAVAILABLE: high demand for key fake-secret-key-12345"
        )

        with patch("google.genai.Client", return_value=mock_client):
            req = ProblemAnalyzeRequest(
                problem_id="prob_exhaust",
                title="MongoDB timeout",
                description="Database timeout on 27017",
                category="general",
            )
            result = await agent.analyze(req)

            self.assertEqual(result.source, "deterministic_fallback")
            self.assertIsNone(result.gemini_model)
            self.assertEqual(mock_client.models.generate_content.call_count, 3)
            self.assertEqual(len(sleep_calls), 2)
            self.assertIn("503 UNAVAILABLE", result.llm_status)
            self.assertNotIn("fake-secret-key-12345", result.llm_status)
            print("✓ PASS: Retry exhaustion fell back cleanly with sanitized error")

    async def test_permanent_errors_never_retry(self):
        """Verify invalid API key and 404 invalid model fail immediately with 0 retries"""
        for permanent_err in [
            "400 API_KEY_INVALID: API key not valid for fake-secret-key-999",
            "404 NOT_FOUND: models/bad-model is not found",
        ]:
            sleep_calls = []

            async def mock_sleep(s):
                sleep_calls.append(s)

            agent = UnderstandingAgent(sleep_fn=mock_sleep)
            agent.api_key = "fake-secret-key-999"

            mock_client = MagicMock()
            mock_client.models.generate_content.side_effect = Exception(permanent_err)

            with patch("google.genai.Client", return_value=mock_client):
                req = ProblemAnalyzeRequest(
                    problem_id="prob_perm_err",
                    title="Email triage",
                    description="Draft email responses",
                    category="general",
                )
                result = await agent.analyze(req)

                self.assertEqual(result.source, "deterministic_fallback")
                self.assertEqual(mock_client.models.generate_content.call_count, 1)
                self.assertEqual(sleep_calls, [])
                self.assertNotIn("fake-secret-key-999", result.llm_status)
        print("✓ PASS: Permanent errors (invalid key, 404 model) failed with 0 retries")

    async def test_malformed_json_fallback_no_retry(self):
        """Verify malformed JSON falls back immediately without wasting retries"""
        sleep_calls = []

        async def mock_sleep(s):
            sleep_calls.append(s)

        agent = UnderstandingAgent(sleep_fn=mock_sleep)
        agent.api_key = "fake-test-key-for-unit-test-only"

        mock_response = MagicMock()
        mock_response.text = "Not valid JSON!"

        mock_client = MagicMock()
        mock_client.models.generate_content.return_value = mock_response

        with patch("google.genai.Client", return_value=mock_client):
            req = ProblemAnalyzeRequest(
                problem_id="prob_malformed",
                title="MongoDB connection timeout",
                description="Database is timing out on port 27017",
                category="general",
            )
            result = await agent.analyze(req)

            self.assertEqual(result.source, "deterministic_fallback")
            self.assertEqual(mock_client.models.generate_content.call_count, 1)
            self.assertEqual(sleep_calls, [])
            self.assertIn("Malformed JSON from Gemini", result.llm_status)
            print("✓ PASS: Malformed JSON fell back immediately with 0 retries")


if __name__ == "__main__":
    unittest.main()
