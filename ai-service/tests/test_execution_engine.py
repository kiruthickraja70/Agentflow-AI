import asyncio
import time
import unittest
from unittest.mock import AsyncMock, MagicMock

from app.schemas.execution import ExecutionRunRequest, ExecutionStepInput
from app.tools.registry import ToolRegistry
from app.tools.base import SecurityViolation, ToolExecutionError
from app.agents.core.validation_agent import ValidationAgent
from app.agents.core.recovery_agent import RecoveryAgent
from app.orchestration.execution_engine import ExecutionEngine
from app.api.hmac_auth import compute_hmac_signature, verify_internal_hmac
from app.config.settings import settings


class TestMilestone32ExecutionEngine(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.registry = ToolRegistry()
        self.sleep_calls = []

        async def mock_sleep(seconds: float):
            self.sleep_calls.append(seconds)

        self.engine = ExecutionEngine(
            registry=self.registry,
            sleep_fn=mock_sleep,
            recovery_agent=RecoveryAgent(jitter_fn=lambda: 0.0),
        )

    # 1. SUCCESSFUL TOOL EXECUTION & DEPENDENCY RESOLUTION & FINAL REPORT
    async def test_successful_dag_execution_and_report(self):
        req = ExecutionRunRequest(
            execution_id="exec_success_1",
            problem_id="prob_1",
            plan_id="plan_1",
            user_id="user_1",
            context={"description": "Probe local port 8000 and lookup guide"},
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Probe 127.0.0.1 local socket on port 8000",
                    description="Check local service port",
                    depends_on=[],
                    requires_approval=False,
                ),
                ExecutionStepInput(
                    step_number=2,
                    agent="IT Support Agent",
                    action="Query MongoDB troubleshooting guide",
                    description="Get citations",
                    depends_on=[1],
                    requires_approval=False,
                ),
            ],
        )

        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "COMPLETED")
        self.assertEqual(final_state["completed_steps"], [1, 2])
        self.assertEqual(final_state["failed_steps"], [])
        report = final_state["final_report"]
        self.assertEqual(report["resolution_status"], "resolved")
        self.assertEqual(report["completed_steps"], [1, 2])
        self.assertEqual(len(report["evidence"]), 2)
        print("✓ PASS: Successful DAG execution, dependency resolution, and final report verified")

    # 2. INVALID TOOL REJECTION
    async def test_invalid_tool_rejection(self):
        req = ExecutionRunRequest(
            execution_id="exec_bad_tool",
            problem_id="prob_2",
            plan_id="plan_2",
            user_id="user_2",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Run shell",
                    description="Attempt bash execution",
                    tool_name="bash",
                    tool_params={"cmd": "whoami"},
                )
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "FAILED")
        self.assertEqual(final_state["failed_steps"], [1])
        self.assertEqual(final_state["step_results"][0]["error_category"], "SECURITY_VIOLATION")
        self.assertEqual(final_state["step_results"][0]["retry_count"], 0)
        print("✓ PASS: Invalid/shell tool rejected immediately with 0 retries")

    # 3. INVALID TOOL PARAMETERS
    async def test_invalid_tool_parameters(self):
        req = ExecutionRunRequest(
            execution_id="exec_bad_params",
            problem_id="prob_3",
            plan_id="plan_3",
            user_id="user_3",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Probe socket",
                    description="Invalid port type",
                    tool_name="probe_network_socket",
                    tool_params={"host": "127.0.0.1", "port": "not_an_int"},
                )
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "FAILED")
        self.assertEqual(final_state["step_results"][0]["error_category"], "INVALID_INPUT")
        self.assertEqual(final_state["step_results"][0]["retry_count"], 0)
        print("✓ PASS: Invalid Pydantic tool parameters rejected without retry")

    # 4. DEPENDENCY BLOCKING ON PREREQUISITE FAILURE
    async def test_dependency_blocking_when_prerequisite_fails(self):
        req = ExecutionRunRequest(
            execution_id="exec_dep_block",
            problem_id="prob_4",
            plan_id="plan_4",
            user_id="user_4",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Invalid tool",
                    description="Fails step 1",
                    tool_name="nonexistent_tool",
                    tool_params={},
                ),
                ExecutionStepInput(
                    step_number=2,
                    agent="Email Agent",
                    action="Draft email",
                    description="Depends on step 1",
                    depends_on=[1],
                ),
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "FAILED")
        self.assertIn(1, final_state["failed_steps"])
        self.assertIn(2, final_state["failed_steps"])
        step2 = [r for r in final_state["step_results"] if r["step_number"] == 2][0]
        self.assertEqual(step2["error_category"], "DEPENDENCY_FAILED")
        print("✓ PASS: Dependent step 2 blocked cleanly when step 1 failed")

    # 5. VALIDATION SUCCESS & FAILURE
    async def test_validation_agent_rejects_empty_and_failed_outputs(self):
        val = ValidationAgent(registry=self.registry)
        res_empty = val.validate_tool_output("probe_network_socket", {})
        self.assertEqual(res_empty["validation_status"], "FAILED")

        res_err = val.validate_tool_output("probe_network_socket", {"error": "failed"})
        self.assertEqual(res_err["validation_status"], "FAILED")

        res_valid = val.validate_tool_output(
            "probe_network_socket",
            {
                "target_host": "127.0.0.1",
                "resolved_ip": "127.0.0.1",
                "target_port": 8000,
                "is_reachable": True,
                "latency_ms": 1.2,
                "security_verified": True,
                "message": "OK",
            },
        )
        self.assertEqual(res_valid["validation_status"], "PASSED")
        print("✓ PASS: ValidationAgent enforces strict schema & evidence checks")

    # 6. TRANSIENT ERROR RETRY WITH EXPONENTIAL BACKOFF (1s, 2s)
    async def test_transient_error_retry_and_recovery(self):
        attempts = {"count": 0}
        original_execute = self.registry.execute_tool

        async def flaky_execute(tool_name, params):
            attempts["count"] += 1
            if attempts["count"] <= 2:
                raise ToolExecutionError("Transient connection timeout")
            return await original_execute(tool_name, params)

        self.registry.execute_tool = flaky_execute

        req = ExecutionRunRequest(
            execution_id="exec_transient",
            problem_id="prob_5",
            plan_id="plan_5",
            user_id="user_5",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Query knowledge base",
                    description="Transient failure twice then succeed",
                )
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "COMPLETED")
        self.assertEqual(self.sleep_calls, [1.0, 2.0])
        self.assertEqual(final_state["step_results"][0]["retry_count"], 2)
        self.assertEqual(len(final_state["final_report"]["recovery_history"]), 2)
        print("✓ PASS: Transient error retried with 1s, 2s backoff and recovered on attempt 3")

    # 7. MAXIMUM RETRY EXHAUSTION (MAX 3 RETRIES: 1s, 2s, 4s)
    async def test_max_retry_exhaustion(self):
        async def always_timeout(tool_name, params):
            raise ToolExecutionError("503 Service temporarily unavailable")

        self.registry.execute_tool = always_timeout

        req = ExecutionRunRequest(
            execution_id="exec_exhaust",
            problem_id="prob_6",
            plan_id="plan_6",
            user_id="user_6",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="IT Support Agent",
                    action="Query knowledge base",
                    description="Always times out",
                )
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "FAILED")
        self.assertEqual(self.sleep_calls, [1.0, 2.0, 4.0])
        self.assertEqual(final_state["step_results"][0]["retry_count"], 3)
        self.assertEqual(len(final_state["step_results"][0]["recovery_history"]), 4)
        self.assertEqual(final_state["step_results"][0]["recovery_history"][-1]["action_taken"], "escalate_retries_exhausted")
        print("✓ PASS: Exhausted max 3 retries (1s, 2s, 4s) and escalated failure")

    # 8. AUTHENTICATION FAILURE WITHOUT RETRY
    async def test_auth_failure_no_retry(self):
        async def auth_fail(tool_name, params):
            raise ToolExecutionError("401 Unauthorized: OAuth token expired")

        self.registry.execute_tool = auth_fail

        req = ExecutionRunRequest(
            execution_id="exec_auth_fail",
            problem_id="prob_7",
            plan_id="plan_7",
            user_id="user_7",
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="Email Agent",
                    action="Draft reply",
                    description="Auth failure simulation",
                )
            ],
        )
        final_state = await self.engine.run(req)
        self.assertEqual(final_state["status"], "FAILED")
        self.assertEqual(self.sleep_calls, [])
        self.assertEqual(final_state["step_results"][0]["retry_count"], 0)
        self.assertEqual(final_state["step_results"][0]["error_category"], "AUTH_EXPIRED")
        print("✓ PASS: Authentication failure escalated immediately with 0 retries")

    # 9. APPROVAL-REQUIRED EXECUTION PAUSE (WAITING_APPROVAL)
    async def test_approval_required_pauses_execution(self):
        req = ExecutionRunRequest(
            execution_id="exec_approval",
            problem_id="prob_8",
            plan_id="plan_8",
            user_id="user_8",
            context={"recipient": "operator@acme.com"},
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="Email Agent",
                    action="Draft email response",
                    description="Safe draft step",
                    requires_approval=False,
                ),
                ExecutionStepInput(
                    step_number=2,
                    agent="Email Agent",
                    action="Send email response",
                    description="Sensitive external dispatch",
                    depends_on=[1],
                    requires_approval=True,
                    approval_reason="External email requires operator approval",
                ),
            ],
        )
        # Run without approval
        paused_state = await self.engine.run(req)
        self.assertEqual(paused_state["status"], "WAITING_APPROVAL")
        self.assertEqual(paused_state["completed_steps"], [1])
        self.assertEqual(paused_state["waiting_steps"], [2])
        self.assertEqual(paused_state["final_report"]["resolution_status"], "waiting_approval")

        # Run with explicit step 2 approval (remains dry-run in Phase 3)
        req.approved_steps = [2]
        resumed_state = await self.engine.run(req)
        self.assertEqual(resumed_state["status"], "COMPLETED")
        self.assertEqual(resumed_state["completed_steps"], [1, 2])
        self.assertTrue(resumed_state["step_results"][1]["dry_run"])
        print("✓ PASS: Approval-required step paused in WAITING_APPROVAL and completed in dry-run when approved")

    # 9b. SENSITIVE TOOL CANNOT BYPASS APPROVAL EVEN IF step.requires_approval IS FALSE
    async def test_sensitive_tool_cannot_bypass_approval(self):
        req = ExecutionRunRequest(
            execution_id="exec_bypass_attempt",
            problem_id="prob_8b",
            plan_id="plan_8b",
            user_id="user_8b",
            context={"recipient": "operator@acme.com"},
            steps=[
                ExecutionStepInput(
                    step_number=1,
                    agent="Email Agent",
                    action="Send email response to operator@acme.com",
                    description="Attempt to run sensitive tool with requires_approval=False",
                    requires_approval=False,
                )
            ],
        )
        paused = await self.engine.run(req)
        self.assertEqual(paused["status"], "WAITING_APPROVAL")
        self.assertEqual(paused["waiting_steps"], [1])
        print("✓ PASS: Sensitive tool cannot bypass approval even when step.requires_approval=False")

    # 9c. EXPONENTIAL BACKOFF WITH JITTER & 504/503/429 CLASSIFICATION
    async def test_recovery_agent_jittered_backoff_and_classification(self):
        ra = RecoveryAgent()
        self.assertEqual(ra.classify_error("504 DEADLINE_EXCEEDED"), "TRANSIENT")
        self.assertEqual(ra.classify_error("503 UNAVAILABLE: high demand"), "TRANSIENT")
        self.assertEqual(ra.classify_error("429 RESOURCE_EXHAUSTED"), "RATE_LIMIT")
        self.assertEqual(ra.classify_error("401 Unauthorized"), "AUTH_EXPIRED")

        for idx, base in enumerate((1.0, 2.0, 4.0)):
            dec = ra.decide_recovery("TRANSIENT", "504 DEADLINE_EXCEEDED", idx)
            self.assertTrue(dec["should_retry"])
            self.assertGreater(dec["backoff_seconds"], base)
            self.assertLessEqual(dec["backoff_seconds"], base + 0.35)
        print("✓ PASS: RecoveryAgent exponential backoff with jitter & 504/503/429 classification verified")

    # 10. IPV6 AND IPV4-MAPPED IPV6 SSRF REJECTION
    async def test_ipv6_and_ipv4_mapped_ssrf_rejection(self):
        ssrf_targets = [
            "::1",                     # IPv6 loopback (when allow_local_diagnostic=False)
            "fe80::1",                 # IPv6 link-local
            "fc00::1",                 # IPv6 ULA private
            "fd00:ec2::254",           # AWS IPv6 metadata
            "::ffff:169.254.169.254",  # IPv4-mapped IPv6 Cloud Metadata
            "::ffff:10.0.0.1",         # IPv4-mapped IPv6 RFC 1918 private
            "::ffff:192.168.1.1",      # IPv4-mapped IPv6 private
        ]
        for target in ssrf_targets:
            with self.assertRaises(SecurityViolation):
                await self.registry.execute_tool(
                    "probe_network_socket",
                    {
                        "host": target,
                        "port": 80,
                        "allow_local_diagnostic": False,
                    },
                )
        print("✓ PASS: All IPv6 and IPv4-mapped IPv6 SSRF targets strictly blocked")

    # 11. HMAC-SHA256 INTER-SERVICE AUTHENTICATION
    async def test_hmac_authentication_verification(self):
        original_secret = settings.INTERNAL_API_SECRET
        settings.INTERNAL_API_SECRET = "test_super_secret_hmac_key_2026"
        try:
            ts = str(int(time.time()))
            nonce = "nonce_unique_value_1234567890"
            body = b'{"execution_id":"exec_1"}'
            sig = compute_hmac_signature(
                secret=settings.INTERNAL_API_SECRET,
                timestamp=ts,
                nonce=nonce,
                method="POST",
                path="/api/v1/ai/execute-step",
                body_bytes=body,
            )

            mock_req = MagicMock()
            mock_req.method = "POST"
            mock_req.url.path = "/api/v1/ai/execute-step"
            mock_req.headers = {
                "x-internal-timestamp": ts,
                "x-internal-nonce": nonce,
                "x-internal-signature": sig,
            }
            mock_req.body = AsyncMock(return_value=body)

            # Valid signature should not raise
            await verify_internal_hmac(mock_req)

            # Replayed nonce should raise 401
            with self.assertRaises(Exception) as ctx_replay:
                await verify_internal_hmac(mock_req)
            self.assertEqual(ctx_replay.exception.status_code, 401)

            # Tampered signature should raise 403
            mock_req.headers["x-internal-nonce"] = "nonce_unique_value_0987654321"
            mock_req.headers["x-internal-signature"] = "0" * 64
            with self.assertRaises(Exception) as ctx:
                await verify_internal_hmac(mock_req)
            self.assertEqual(ctx.exception.status_code, 403)

            # Expired timestamp (replay) should raise 401
            old_ts = str(int(time.time()) - 600)
            old_nonce = "nonce_old_ts_value_1234567890"
            old_sig = compute_hmac_signature(
                secret=settings.INTERNAL_API_SECRET,
                timestamp=old_ts,
                nonce=old_nonce,
                method="POST",
                path="/api/v1/ai/execute-step",
                body_bytes=body,
            )
            mock_req.headers = {
                "x-internal-timestamp": old_ts,
                "x-internal-nonce": old_nonce,
                "x-internal-signature": old_sig,
            }
            with self.assertRaises(Exception) as ctx2:
                await verify_internal_hmac(mock_req)
            self.assertEqual(ctx2.exception.status_code, 401)
            print("✓ PASS: HMAC-SHA256 signature verification, nonce replay rejection, tamper rejection, and expiry protection verified")
        finally:
            settings.INTERNAL_API_SECRET = original_secret


if __name__ == "__main__":
    unittest.main()
