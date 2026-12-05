import asyncio
import os
import shutil
import tempfile
import unittest
from app.tools.registry import ToolRegistry, tool_registry
from app.tools.base import SecurityViolation, ToolExecutionError
from app.agents.specialists import get_specialist

class TestSecureToolRegistry(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix="agentflow_test_logs_")
        self.registry = ToolRegistry(log_dir=self.temp_dir)

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    # 1. ALLOWLIST & ARBITRARY CODE EXECUTION TESTS
    async def test_reject_arbitrary_shell_and_eval(self):
        """Verify strict rejection of any shell, bash, eval or code execution attempt"""
        dangerous_attempts = ["bash", "sh", "eval", "exec", "python_script", "cmd.exe", "powershell"]
        for attempt in dangerous_attempts:
            with self.assertRaises(SecurityViolation) as ctx:
                self.registry.get_tool(attempt)
            self.assertIn("strictly prohibited", str(ctx.exception))
        print("✓ PASS: All arbitrary code and shell execution attempts strictly rejected")

    async def test_reject_unknown_unallowlisted_tool(self):
        """Verify that any unapproved tool name is rejected"""
        with self.assertRaises(SecurityViolation) as ctx:
            self.registry.get_tool("unregistered_random_tool")
        self.assertIn("not in the allowlisted tool registry", str(ctx.exception))
        print("✓ PASS: Unregistered tool rejected with SecurityViolation")

    # 2. NETWORK PROBE & ANTI-SSRF TESTS
    async def test_reject_disallowed_ports(self):
        """Verify that ports outside the authorized list are blocked"""
        with self.assertRaises(SecurityViolation) as ctx:
            await self.registry.execute_tool("probe_network_socket", {
                "host": "127.0.0.1",
                "port": 22  # SSH not in allowlist
            })
        self.assertIn("not in the authorized port allowlist", str(ctx.exception))
        print("✓ PASS: Unauthorized port 22 blocked by network probe")

    async def test_reject_cloud_metadata_ip_ssrf(self):
        """Verify that AWS/GCP cloud metadata IP 169.254.169.254 is blocked (Anti-SSRF)"""
        with self.assertRaises(SecurityViolation) as ctx:
            await self.registry.execute_tool("probe_network_socket", {
                "host": "169.254.169.254",
                "port": 80
            })
        self.assertIn("Anti-SSRF", str(ctx.exception))
        print("✓ PASS: Cloud metadata 169.254.169.254 blocked by Anti-SSRF check")

    async def test_reject_private_network_ip_ssrf(self):
        """Verify that RFC 1918 private IP ranges are blocked"""
        with self.assertRaises(SecurityViolation) as ctx:
            await self.registry.execute_tool("probe_network_socket", {
                "host": "10.0.0.1",
                "port": 80
            })
        self.assertIn("Anti-SSRF", str(ctx.exception))
        print("✓ PASS: Private network IP 10.0.0.1 blocked by Anti-SSRF check")

    async def test_authorized_local_diagnostic_probe(self):
        """Verify that authorized local diagnostic probe on 127.0.0.1 succeeds with structured metrics"""
        result = await self.registry.execute_tool("probe_network_socket", {
            "host": "127.0.0.1",
            "port": 8000,
            "timeout_seconds": 1.0,
            "allow_local_diagnostic": True
        })
        self.assertEqual(result["target_host"], "127.0.0.1")
        self.assertEqual(result["resolved_ip"], "127.0.0.1")
        self.assertEqual(result["target_port"], 8000)
        self.assertTrue(result["security_verified"])
        self.assertIsInstance(result["latency_ms"], float)
        print(f"✓ PASS: Authorized local diagnostic probe succeeded (is_reachable: {result['is_reachable']})")

    # 3. SANDBOXED LOG READER & ANTI-PATH TRAVERSAL TESTS
    async def test_reject_path_traversal(self):
        """Verify that path traversal attempts using .. or slashes are blocked"""
        traversal_attempts = [
            "../../etc/passwd",
            "..\\..\\Windows\\win.ini",
            "/etc/shadow",
            "C:\\Windows\\system32\\config"
        ]
        for path_attempt in traversal_attempts:
            with self.assertRaises(SecurityViolation) as ctx:
                await self.registry.execute_tool("read_system_log", {
                    "filename": path_attempt
                })
            err_msg = str(ctx.exception).lower()
            self.assertTrue("traversal detected" in err_msg or "escapes designated log sandbox" in err_msg)
        print("✓ PASS: Path traversal attempts blocked by sandboxed log reader")

    async def test_sandboxed_log_read_and_size_capping(self):
        """Verify reading valid log file inside sandbox and capping output size"""
        test_log_path = os.path.join(self.temp_dir, "test_app.log")
        # Create a log file with 100 lines
        with open(test_log_path, "w", encoding="utf-8") as f:
            for i in range(100):
                f.write(f"Line {i}: Connection error detected on socket\n")

        result = await self.registry.execute_tool("read_system_log", {
            "filename": "test_app.log",
            "max_lines": 50,
            "error_keyword": "error"
        })
        self.assertEqual(result["filename"], "test_app.log")
        self.assertEqual(len(result["lines"]), 50)
        self.assertEqual(result["total_matched"], 50)
        self.assertLessEqual(result["byte_count"], 50 * 1024)
        print(f"✓ PASS: Sandboxed log read verified ({result['total_matched']} lines, {result['byte_count']} bytes)")

    # 4. SPECIALIST AGENT TOOL PARAMETER TESTS
    async def test_specialist_agents_formulate_valid_tools(self):
        """Verify all 5 specialist agents formulate valid, allowlisted tool parameters"""
        specialists = [
            ("IT Support Agent", "Probe 127.0.0.1 port 27017 for database connectivity", "probe_network_socket"),
            ("Email Agent", "Draft reply to customer inquiry", "draft_email_message"),
            ("Document Agent", "Summarize and analyze uploaded document", "analyze_and_answer_documents"),
            ("Business Agent", "Append invoice reconciliation to spreadsheet", "append_spreadsheet_row"),
            ("Career Agent", "Evaluate candidate resume for software role", "analyze_career_profile"),
        ]

        # Also verify Google Calendar & System Performance read-only tool registration and schemas
        cal_tool = self.registry.get_tool("list_google_calendar_events")
        self.assertFalse(cal_tool.requires_approval)
        self.assertFalse(cal_tool.is_state_mutating)
        self.assertIsNotNone(cal_tool.input_schema(query="", max_results=5))

        perf_tool = self.registry.get_tool("diagnose_system_performance")
        self.assertFalse(perf_tool.requires_approval)
        self.assertFalse(perf_tool.is_state_mutating)
        self.assertIsNotNone(perf_tool.input_schema(symptoms="My Windows laptop is running slowly", os_hint="windows"))

        net_plan_tool = self.registry.get_tool("plan_network_troubleshooting")
        self.assertFalse(net_plan_tool.requires_approval)
        self.assertFalse(net_plan_tool.is_state_mutating)
        self.assertIsNotNone(net_plan_tool.input_schema(problem_description="Wi-Fi connectivity problem", os_hint="windows"))

        for agent_name, action, expected_tool in specialists:
            agent = get_specialist(agent_name)
            self.assertIsNotNone(agent, f"Specialist '{agent_name}' should be registered")
            tool_call = agent.prepare_tool_call(action, {"description": action, "user_id": "test_user_1"})
            self.assertEqual(tool_call["tool_name"], expected_tool)
            self.assertTrue(self.registry.is_allowlisted(tool_call["tool_name"]))
            # Verify tool params validate against tool input schema
            tool = self.registry.get_tool(tool_call["tool_name"])
            validated = tool.input_schema(**tool_call["tool_params"])
            self.assertIsNotNone(validated)

        print("✓ PASS: All 5 specialist agents formulate valid, typed allowlisted tool calls")

if __name__ == "__main__":
    unittest.main()
