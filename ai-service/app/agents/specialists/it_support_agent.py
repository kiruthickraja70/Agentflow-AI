import re
from typing import Any, Dict, Optional


NETWORK_TROUBLESHOOT_REGEX = re.compile(
    r"\b(wi-?fi|wifi|wireless|internet(\s+connectivity)?|dns|router|modem|gateway|"
    r"network\s+adapter|packet\s+loss|network\s+connect(?:ion|ivity)|"
    r"network\s+troubleshooting|lan|ethernet|network\s+timeout|plan_network_troubleshooting)\b"
)
NO_EXECUTION_REGEX = re.compile(
    r"\b(do\s+not\s+execute|don't\s+execute|never\s+execute|no\s+execution|without\s+executing|"
    r"simulation\s+only|simulated|recommendations\s+only|planning\s+only|plan\s+only)\b"
)
PLANNING_ONLY_REGEX = re.compile(
    r"\b(create\s+(?:a\s+)?(?:network\s+|wi-?fi\s+)?(?:troubleshooting|diagnostic)?\s*(?:workflow|plan|checklist)|"
    r"simulate\s+(?:a\s+)?network\s+troubleshooting|"
    r"provide\s+(?:network\s+)?recommendations|"
    r"diagnostic\s+checklist|troubleshooting\s+workflow|planning\s+only|simulation\s+only)\b"
)
EXPLICIT_SOCKET_PROBE_REGEX = re.compile(
    r"\b(probe_network_socket|probe|socket|reachability|test\s+port|check\s+port)\b"
)
SYSTEM_PERF_REGEX = re.compile(
    r"\b(slow|slowly|sluggish|lag|lagging|freeze|freezing|overheat|overheating|hot|thermal|fan|"
    r"battery|drain|draining|ram|memory|disk\s+space|storage|cpu|performance|diagnose_system_performance)\b"
)
APP_ERROR_REGEX = re.compile(
    r"\b(exception|stack\s*trace|traceback|crash|econnrefused|winerror|401|403|404|429|500|502|503|504|"
    r"error\s+log|syntaxerror|typeerror|valueerror|runtimeerror|nullpointer)\b"
)

IPV4_OR_LOCAL_REGEX = re.compile(r"\b(\d{1,3}(?:\.\d{1,3}){3}|localhost)\b")
HOSTNAME_PORT_REGEX = re.compile(r"\b([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}):(\d{1,5})\b")
PORT_EXPLICIT_REGEX = re.compile(r"(?:\bport\s+|:)(\d{1,5})\b")


def _extract_host_and_port(text: str, context: Dict[str, Any]) -> tuple[Optional[str], Optional[int]]:
    host = context.get("host")
    port = context.get("port")

    if not host:
        hp_match = HOSTNAME_PORT_REGEX.search(text or "")
        if hp_match:
            host = hp_match.group(1)
            if not port:
                port = int(hp_match.group(2))
        else:
            ip_match = IPV4_OR_LOCAL_REGEX.search(text or "")
            if ip_match:
                host = ip_match.group(1)

    if port is None:
        port_match = PORT_EXPLICIT_REGEX.search(text or "")
        if port_match:
            port = int(port_match.group(1))
    else:
        port = int(port)

    return (str(host).strip() if host else None, port)


class ITSupportAgent:
    id = "it_support"
    name = "IT Support Agent"
    description = (
        "Specialist in network diagnostics, network troubleshooting planning, server troubleshooting, "
        "database diagnostics, symptom-based system performance analysis, application debugging, and safe remediation."
    )
    capabilities = [
        "Read-only network troubleshooting workflow planning",
        "Read-only symptom-based system performance troubleshooting",
        "Network socket & port diagnostics",
        "Server & service status troubleshooting",
        "Database reachability & latency diagnostics",
        "Application error & stack-trace debugging",
        "Safe non-destructive remediation recommendations",
    ]
    supported_tools = [
        "plan_network_troubleshooting",
        "diagnose_system_performance",
        "probe_network_socket",
        "diagnose_database_connection",
        "analyze_application_error",
        "read_system_log",
        "restart_local_service",
        "query_knowledge_base",
    ]
    requires_approval_tools = ["restart_local_service"]

    def prepare_tool_call(self, action: str, context: Dict[str, Any]) -> Dict[str, Any]:
        """
        Formulates typed allowlisted tool parameters based on action requirements.
        Planning-only and no-execution requests take strict priority over active probes.
        """
        action_lower = (action or "").lower()
        text = f"{action} {context.get('description', '')} {context.get('error_text', '')}"
        text_lower = text.lower()

        os_hint = (
            "windows"
            if "windows" in text_lower
            else "macos"
            if "mac" in text_lower
            else "linux"
            if "linux" in text_lower
            else "unknown"
        )

        is_no_exec = bool(NO_EXECUTION_REGEX.search(text_lower))
        is_planning_only = bool(PLANNING_ONLY_REGEX.search(text_lower))
        has_network_intent = bool(NETWORK_TROUBLESHOOT_REGEX.search(text_lower)) or "network" in text_lower
        has_explicit_probe = bool(EXPLICIT_SOCKET_PROBE_REGEX.search(action_lower))

        # 1. Planning-only / no-execution network troubleshooting takes strict priority over probe_network_socket
        if "plan_network_troubleshooting" in action_lower or (
            has_network_intent and (is_planning_only or is_no_exec or NETWORK_TROUBLESHOOT_REGEX.search(text_lower))
        ):
            if is_planning_only or is_no_exec or not has_explicit_probe:
                return {
                    "tool_name": "plan_network_troubleshooting",
                    "tool_params": {
                        "problem_description": context.get("description") or action,
                        "os_hint": context.get("os_hint", os_hint),
                    },
                }

        # 2. Respect explicit no-execution / simulation-only instructions for non-network requests too
        if is_no_exec:
            if SYSTEM_PERF_REGEX.search(text_lower) and not APP_ERROR_REGEX.search(text_lower):
                return {
                    "tool_name": "diagnose_system_performance",
                    "tool_params": {
                        "symptoms": context.get("description") or action,
                        "os_hint": context.get("os_hint", os_hint),
                    },
                }
            if APP_ERROR_REGEX.search(text_lower) or context.get("error_text"):
                return {
                    "tool_name": "analyze_application_error",
                    "tool_params": {
                        "error_text": context.get("error_text") or context.get("description") or action,
                        "service_name": context.get("service_name", "agentflow-service"),
                    },
                }
            return {
                "tool_name": "query_knowledge_base",
                "tool_params": {"query": action, "category": "it_support"},
            }

        # 3. Explicit socket reachability probe ONLY when target host and port are supplied (never invent targets)
        if has_explicit_probe:
            host, port = _extract_host_and_port(text, context)
            if not host or not port:
                raise ValueError(
                    "Explicit target host and port are required for probe_network_socket; refusing to invent a host or port."
                )
            return {
                "tool_name": "probe_network_socket",
                "tool_params": {
                    "host": host,
                    "port": port,
                    "timeout_seconds": 2.0,
                    "allow_local_diagnostic": True,
                },
            }

        # 4. System performance symptoms (when not an application exception/stack trace)
        if "diagnose_system_performance" in action_lower or (
            SYSTEM_PERF_REGEX.search(text_lower)
            and not APP_ERROR_REGEX.search(text_lower)
            and not context.get("error_text")
        ):
            return {
                "tool_name": "diagnose_system_performance",
                "tool_params": {
                    "symptoms": context.get("description") or action,
                    "os_hint": context.get("os_hint", os_hint),
                },
            }

        # 5. Database diagnostics
        if any(k in action_lower for k in ("database", "mongo", "postgres", "redis", "qdrant", "db")):
            db_type = "mongodb"
            port = 27017
            for name, p in (("qdrant", 6333), ("redis", 6379), ("postgres", 5432), ("mongodb", 27017)):
                if name in text_lower:
                    db_type, port = name, p
                    break
            return {
                "tool_name": "diagnose_database_connection",
                "tool_params": {
                    "db_type": db_type,
                    "host": context.get("host", "127.0.0.1"),
                    "port": int(context.get("port", port)),
                    "timeout_seconds": 2.0,
                },
            }

        # 6. Application errors & stack traces
        if any(k in action_lower for k in ("debug", "exception", "trace", "troubleshoot")) or context.get("error_text"):
            return {
                "tool_name": "analyze_application_error",
                "tool_params": {
                    "error_text": context.get("error_text") or context.get("description") or action,
                    "service_name": context.get("service_name", "agentflow-service"),
                },
            }

        # 7. Sandboxed log reader
        if any(k in action_lower for k in ("log", "stack trace", "error")):
            return {
                "tool_name": "read_system_log",
                "tool_params": {
                    "filename": context.get("filename", "mongod.log"),
                    "max_lines": 50,
                    "error_keyword": "error",
                },
            }

        # 8. Approval-gated service restart
        if any(k in action_lower for k in ("restart", "remediat")):
            return {
                "tool_name": "restart_local_service",
                "tool_params": {
                    "service_name": context.get("service_name", "mongodb"),
                    "restart_mode": "status_probe",
                    "authorized": False,
                },
            }

        return {
            "tool_name": "query_knowledge_base",
            "tool_params": {"query": action, "category": "it_support"},
        }
