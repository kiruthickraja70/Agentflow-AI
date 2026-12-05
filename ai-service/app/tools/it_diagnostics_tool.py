import re
import socket
import time
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field
from app.tools.base import BaseTool, SecurityViolation


class DatabaseDiagnosticInput(BaseModel):
    db_type: str = Field(default="mongodb", description="mongodb, postgres, redis, or qdrant")
    host: str = Field(default="127.0.0.1")
    port: int = Field(default=27017, ge=1, le=65535)
    timeout_seconds: float = Field(default=2.0, ge=0.2, le=10.0)


class DatabaseDiagnosticOutput(BaseModel):
    db_type: str
    host: str
    port: int
    reachable: bool
    latency_ms: Optional[float] = None
    status: str
    recommendations: List[str]


class AppErrorAnalysisInput(BaseModel):
    error_text: str = Field(..., min_length=3, max_length=8000)
    service_name: str = Field(default="application")


class AppErrorAnalysisOutput(BaseModel):
    service_name: str
    error_category: str
    severity: str
    root_causes: List[str]
    safe_remediations: List[str]


class SystemPerformanceInput(BaseModel):
    symptoms: str = Field(..., min_length=3, max_length=8000)
    os_hint: str = Field(default="unknown")


class SystemPerformanceOutput(BaseModel):
    read_only: bool = True
    commands_executed: bool = False
    system_modified: bool = False
    assessment_basis: str
    os_hint: str
    symptom_category: str
    possible_causes: List[str]
    diagnostic_checks: List[str]
    troubleshooting_plan: List[str]
    risk_level: str
    expected_outcomes: List[str]


class NetworkTroubleshootingInput(BaseModel):
    problem_description: str = Field(..., min_length=3, max_length=8000)
    os_hint: str = Field(default="unknown")


class NetworkTroubleshootingOutput(BaseModel):
    read_only: bool = True
    commands_executed: bool = False
    network_modified: bool = False
    assessment_basis: str
    os_hint: str
    network_category: str
    problem_summary: str
    possible_causes: List[str]
    diagnostic_checklist: List[str]
    troubleshooting_stages: List[Dict[str, Any]]
    specialist_assignments: List[Dict[str, str]]
    validation_criteria: List[str]
    expected_outcomes: List[str]
    final_report: str


ALLOWED_DB_PORTS = {
    "mongodb": 27017,
    "postgres": 5432,
    "redis": 6379,
    "qdrant": 6333,
}


class DatabaseDiagnosticTool(BaseTool):
    name = "diagnose_database_connection"
    description = "Performs safe local TCP reachability and latency diagnostics for configured databases."
    input_schema = DatabaseDiagnosticInput
    output_schema = DatabaseDiagnosticOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: DatabaseDiagnosticInput) -> DatabaseDiagnosticOutput:
        if validated_input.host not in ("127.0.0.1", "localhost"):
            raise SecurityViolation("Database diagnostic probe is restricted to localhost/127.0.0.1.")
        if validated_input.port not in ALLOWED_DB_PORTS.values():
            raise SecurityViolation(
                f"Port {validated_input.port} is not an allowlisted database port ({list(ALLOWED_DB_PORTS.values())})."
            )

        start = time.monotonic()
        reachable = False
        latency_ms = None
        try:
            with socket.create_connection(
                (validated_input.host, validated_input.port),
                timeout=validated_input.timeout_seconds,
            ):
                reachable = True
                latency_ms = round((time.monotonic() - start) * 1000, 2)
        except OSError:
            reachable = False

        recs = (
            [f"{validated_input.db_type} responded on {validated_input.host}:{validated_input.port} ({latency_ms} ms). Verify connection pool and auth credentials if queries fail."]
            if reachable
            else [
                f"Verify {validated_input.db_type} service is running and listening on {validated_input.host}:{validated_input.port}.",
                "Check firewall rules, SRV DNS resolution, and MONGO_URI / QDRANT_URL settings.",
            ]
        )

        return DatabaseDiagnosticOutput(
            db_type=validated_input.db_type,
            host=validated_input.host,
            port=validated_input.port,
            reachable=reachable,
            latency_ms=latency_ms,
            status="healthy" if reachable else "unreachable",
            recommendations=recs,
        )


class AppErrorAnalysisTool(BaseTool):
    name = "analyze_application_error"
    description = "Analyzes application errors/stack traces and returns safe non-destructive remediation steps."
    input_schema = AppErrorAnalysisInput
    output_schema = AppErrorAnalysisOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: AppErrorAnalysisInput) -> AppErrorAnalysisOutput:
        low = validated_input.error_text.lower()
        if "econnrefused" in low or "10061" in low or "connection refused" in low:
            cat, sev = "network_connection_refused", "high"
            causes = ["Target downstream service is not listening on the configured host/port.", "DNS or local firewall blocked the socket."]
            rems = ["Confirm target service health endpoint.", "Verify port configuration and DNS resolver settings."]
        elif "429" in low or "quota" in low or "rate limit" in low:
            cat, sev = "rate_limit_or_quota", "medium"
            causes = ["Upstream API rate limit or token quota exhausted."]
            rems = ["Enable bounded exponential backoff with jitter.", "Inspect API billing/quota dashboard."]
        elif "timeout" in low or "504" in low or "deadline" in low:
            cat, sev = "timeout_or_latency", "medium"
            causes = ["Downstream dependency exceeded configured request timeout."]
            rems = ["Check downstream latency and connection pool saturation.", "Verify timeout budgets and retry thresholds."]
        elif "401" in low or "403" in low or "unauthorized" in low or "hmac" in low:
            cat, sev = "authentication_or_authorization", "high"
            causes = ["Missing, expired, or mismatched JWT/HMAC/API credentials."]
            rems = ["Verify INTERNAL_API_SECRET / JWT_SECRET alignment across services.", "Confirm token expiry and clock skew."]
        else:
            cat, sev = "application_exception", "medium"
            causes = ["Unhandled runtime or validation exception detected in error payload."]
            rems = ["Inspect structured logs around the failing request ID.", "Validate input schema and null-safety guards."]

        return AppErrorAnalysisOutput(
            service_name=validated_input.service_name,
            error_category=cat,
            severity=sev,
            root_causes=causes,
            safe_remediations=rems,
        )


class SystemPerformanceDiagnosticTool(BaseTool):
    name = "diagnose_system_performance"
    description = (
        "Read-only symptom-based system performance analyzer returning possible causes, "
        "non-destructive diagnostic checks, step-by-step troubleshooting plan, risk level, "
        "and expected outcomes without executing commands or modifying the OS."
    )
    input_schema = SystemPerformanceInput
    output_schema = SystemPerformanceOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: SystemPerformanceInput) -> SystemPerformanceOutput:
        low = validated_input.symptoms.lower()
        basis = (
            "Based solely on user-reported symptoms; no OS commands were executed, "
            "no files or settings were modified, and no live system telemetry was collected."
        )

        if any(k in low for k in ("overheat", "overheating", "hot", "thermal", "fan")):
            cat = "thermal_throttling_or_overheating"
            risk = "medium"
            causes = [
                "Dust buildup obstructing cooling vents or heatsink fins.",
                "Sustained high CPU/GPU workload causing thermal throttling.",
                "Blocked airflow from soft surfaces (bed, lap, carpet) or degraded thermal paste.",
            ]
            checks = [
                "Inspect Task Manager (Processes tab) to identify apps sustaining high CPU/GPU usage.",
                "Physically check whether intake/exhaust vents feel blocked or unusually hot.",
                "Observe fan noise and whether performance drops after 5-15 minutes of load.",
            ]
            plan = [
                "Step 1: Place the laptop on a hard, flat surface with unobstructed vents.",
                "Step 2: Open Task Manager and close non-essential background apps using high CPU/GPU.",
                "Step 3: Check Power Mode settings and switch from Best Performance to Balanced while testing.",
                "Step 4: Gently clear visible dust from external vents using compressed air (powered off).",
                "Step 5: If temperatures remain high under light load, schedule hardware thermal inspection.",
            ]
            outcomes = [
                "Reduced fan noise and lower surface temperatures.",
                "Elimination of sudden thermal throttling slowdowns.",
            ]
        elif any(k in low for k in ("battery", "drain", "draining")):
            cat = "excessive_battery_drain"
            risk = "low"
            causes = [
                "High screen brightness or high refresh rate keeping display power draw elevated.",
                "Background apps, browser tabs, or startup services preventing CPU sleep states.",
                "Natural lithium-ion battery wear/capacity degradation over charge cycles.",
            ]
            checks = [
                "Open Settings -> System -> Power & battery to inspect per-app battery usage over 24 hours.",
                "Check screen brightness level and active wireless radios (Bluetooth/Wi-Fi).",
                "Review startup apps in Task Manager -> Startup apps.",
            ]
            plan = [
                "Step 1: Review Power & battery usage breakdown to identify the top power-consuming apps.",
                "Step 2: Lower display brightness to a comfortable level and enable Battery Saver when unplugged.",
                "Step 3: Disable unnecessary background/startup apps via Task Manager -> Startup apps.",
                "Step 4: Close idle browser tabs or enable sleeping tabs in your browser settings.",
                "Step 5: Check battery health/wear level; consider battery replacement if full-charge capacity is severely degraded.",
            ]
            outcomes = [
                "Longer unplugged runtime per charge.",
                "Lower idle power consumption and reduced heat.",
            ]
        elif any(k in low for k in ("ram", "memory")):
            cat = "high_memory_utilization"
            risk = "low"
            causes = [
                "Multiple memory-heavy applications or browser tabs running concurrently.",
                "Too many background services or startup programs resident in RAM.",
                "Memory leak in a long-running application causing pagefile/swap thrashing.",
            ]
            checks = [
                "Open Task Manager -> Processes and sort by Memory to find top consumers.",
                "Open Task Manager -> Performance -> Memory to compare In use vs Committed memory.",
                "Check uptime to see if a reboot has not occurred for many days.",
            ]
            plan = [
                "Step 1: Sort Task Manager by Memory and close unused high-memory apps or browser tabs.",
                "Step 2: Disable non-essential startup programs in Task Manager -> Startup apps.",
                "Step 3: Save work and perform a clean restart to clear leaked/cached process memory.",
                "Step 4: If workloads consistently exceed physical RAM, evaluate upgrading system memory.",
            ]
            outcomes = [
                "Reduced disk paging/swap activity and faster app switching.",
                "More available physical RAM for active tasks.",
            ]
        elif any(k in low for k in ("disk space", "storage", "full drive", "low disk")):
            cat = "low_disk_space"
            risk = "low"
            causes = [
                "Accumulated temporary files, installer caches, and Recycle Bin items.",
                "Large media files, Downloads folder contents, or old system update backups.",
                "Near-full SSD reducing write performance and virtual memory headroom.",
            ]
            checks = [
                "Open Settings -> System -> Storage (or File Explorer -> This PC) to view free space per drive.",
                "Inspect Storage recommendations for Temporary files, Downloads, and Recycle Bin size.",
                "Check large folders (Videos, Downloads, app caches) without deleting anything automatically.",
            ]
            plan = [
                "Step 1: Review Settings -> System -> Storage to see which categories consume the most space.",
                "Step 2: Manually review Downloads and Recycle Bin and back up or remove unneeded files.",
                "Step 3: Use Windows Storage Sense / Disk Cleanup (user-initiated) to review safe temporary caches.",
                "Step 4: Move large archives or media files to external or cloud storage to keep at least 15-20% free space.",
            ]
            outcomes = [
                "Restored free disk headroom for OS virtual memory and updates.",
                "Improved file I/O responsiveness on SSD/HDD.",
            ]
        else:
            cat = "general_system_slowness"
            risk = "low"
            causes = [
                "High CPU, RAM, or Disk utilization from background apps, browser tabs, or startup programs.",
                "Pending OS/driver updates or long uptime without a clean restart.",
                "Low free disk space, thermal throttling, or power-saving mode limiting clock speeds.",
            ]
            checks = [
                "Open Task Manager (Ctrl+Shift+Esc) -> Processes to check CPU, Memory, and Disk percentages.",
                "Check Task Manager -> Startup apps for high-impact startup items.",
                "Check available free space on the system drive (aim for >= 15% free).",
                "Verify Power Mode in Windows Settings is not stuck on Best Power Efficiency while plugged in.",
            ]
            plan = [
                "Step 1: Open Task Manager (read-only observation) and identify any process above 70% CPU, RAM, or Disk.",
                "Step 2: Save open work and close unnecessary heavy applications or browser tabs.",
                "Step 3: Review Startup apps and disable non-essential auto-launch items for future boots.",
                "Step 4: Verify free disk space on C: and check Windows Update status for pending restarts.",
                "Step 5: Perform a clean restart and re-check responsiveness under normal workload.",
            ]
            outcomes = [
                "Clear identification of whether CPU, RAM, Disk, or thermal limits cause the slowdown.",
                "Improved system responsiveness without altering system files or executing automated scripts.",
            ]

        return SystemPerformanceOutput(
            read_only=True,
            commands_executed=False,
            system_modified=False,
            assessment_basis=basis,
            os_hint=validated_input.os_hint,
            symptom_category=cat,
            possible_causes=causes,
            diagnostic_checks=checks,
            troubleshooting_plan=plan,
            risk_level=risk,
            expected_outcomes=outcomes,
        )


class NetworkTroubleshootingPlanTool(BaseTool):
    name = "plan_network_troubleshooting"
    description = (
        "Read-only network troubleshooting workflow planner generating problem summary, "
        "possible causes, diagnostic checklist, ordered stages, specialist assignments, "
        "validation criteria, expected outcomes, and final report without executing commands "
        "or modifying network settings."
    )
    input_schema = NetworkTroubleshootingInput
    output_schema = NetworkTroubleshootingOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: NetworkTroubleshootingInput) -> NetworkTroubleshootingOutput:
        low = validated_input.problem_description.lower()
        basis = (
            "Advisory/simulated troubleshooting workflow based solely on user-reported network symptoms; "
            "no network commands were executed, no Wi-Fi/router devices were accessed, and no network "
            "settings or services were modified."
        )

        if any(k in low for k in ("wi-fi", "wifi", "wireless")):
            cat = "wifi_connectivity"
            summary = f"Reported Wi-Fi connectivity issue ({validated_input.os_hint} environment): {validated_input.problem_description[:180]}"
            causes = [
                "Weak Wi-Fi signal strength, channel interference, or distance from access point.",
                "Stale DHCP lease or local wireless adapter power-saving / driver state.",
                "Upstream router/modem ISP outage or captive portal / authentication mismatch.",
            ]
            checklist = [
                "Verify whether Wi-Fi is enabled and connected to the intended SSID.",
                "Check if other devices on the same Wi-Fi network can reach the internet.",
                "Inspect Wi-Fi signal bars and whether the issue persists closer to the router.",
                "Note whether the status shows 'No Internet, Secured' vs 'Disconnected'.",
            ]
        elif "dns" in low:
            cat = "dns_resolution"
            summary = f"Reported DNS resolution issue ({validated_input.os_hint} environment): {validated_input.problem_description[:180]}"
            causes = [
                "Unreachable or misconfigured primary/secondary DNS resolver.",
                "Stale local DNS cache or conflicting VPN/proxy DNS settings.",
                "Upstream ISP DNS outage or firewall blocking UDP/TCP port 53.",
            ]
            checklist = [
                "Check whether websites fail by domain name while direct IP or local gateway remains reachable.",
                "Inspect active VPN, proxy, or custom DNS settings in OS network preferences.",
                "Verify whether multiple browsers and devices experience the same domain resolution failure.",
            ]
        elif any(k in low for k in ("router", "modem", "gateway")):
            cat = "router_or_gateway"
            summary = f"Reported router/gateway connectivity issue ({validated_input.os_hint} environment): {validated_input.problem_description[:180]}"
            causes = [
                "Router WAN link drop or ISP upstream outage.",
                "Router DHCP pool exhaustion or hung wireless radio.",
                "Loose physical cabling between modem, router, and wall jack.",
            ]
            checklist = [
                "Observe router/modem status LEDs (Power, WAN/Internet, Wi-Fi).",
                "Check whether wired Ethernet devices connected to the router also lose connectivity.",
                "Confirm whether the local gateway IP is reachable from the client device.",
            ]
        elif any(k in low for k in ("packet loss", "timeout", "latency")):
            cat = "packet_loss_or_latency"
            summary = f"Reported packet loss / network timeout issue ({validated_input.os_hint} environment): {validated_input.problem_description[:180]}"
            causes = [
                "Wireless interference, congestion, or overloaded local network.",
                "ISP routing degradation or high-latency upstream hop.",
                "Background bandwidth saturation (large downloads/backups) or NIC duplex mismatch.",
            ]
            checklist = [
                "Compare wired vs wireless behavior to isolate local Wi-Fi interference.",
                "Check whether timeouts affect all destinations or only a specific remote host.",
                "Inspect active background uploads/downloads consuming bandwidth.",
            ]
        else:
            cat = "general_network_connectivity"
            summary = f"Reported network connectivity issue ({validated_input.os_hint} environment): {validated_input.problem_description[:180]}"
            causes = [
                "Local network adapter state, IP/DHCP assignment failure, or VPN conflict.",
                "DNS resolution failure or local firewall rule blocking traffic.",
                "Upstream router, switch, or ISP connectivity interruption.",
            ]
            checklist = [
                "Confirm physical/wireless link status and active network profile.",
                "Verify whether other devices on the same network are affected.",
                "Check for active VPNs, proxies, or recent network configuration changes.",
            ]

        stages = [
            {
                "stage": 1,
                "title": "Symptom Intake & Scope Isolation",
                "assigned_agent": "Understanding Agent",
                "actions": [
                    "Confirm affected device(s), OS, and whether failure is single-device or network-wide.",
                    "Determine whether failure occurs at link layer, DHCP/IP, DNS, or external internet.",
                ],
                "validation_criteria": "Scope clearly isolated to device, local network/router, DNS, or ISP.",
            },
            {
                "stage": 2,
                "title": "Non-Destructive Link, Adapter & Gateway Verification",
                "assigned_agent": "IT Support Agent",
                "actions": diagnostic_actions_list if False else checklist,
                "validation_criteria": "Adapter link status, IP/gateway reachability, and other-device comparison documented.",
            },
            {
                "stage": 3,
                "title": "DNS & Path Isolation",
                "assigned_agent": "IT Support Agent",
                "actions": [
                    "Distinguish local gateway reachability from external domain resolution.",
                    "Check for VPN/proxy interference or firewall rules without modifying system configuration.",
                ],
                "validation_criteria": "Root cause narrowed to adapter/driver, DNS, router, or ISP.",
            },
            {
                "stage": 4,
                "title": "User-Approved Remediation & Final Verification",
                "assigned_agent": "Validation Agent",
                "actions": [
                    "Present any state-changing steps (e.g., adapter reset or router power-cycle) for explicit user action.",
                    "Confirm stable connectivity and absence of timeouts after user-applied fix.",
                ],
                "validation_criteria": "User confirms stable network connectivity and zero unintended system changes.",
            },
        ]

        assignments = [
            {"agent": "Understanding Agent", "responsibility": "Clarify symptoms and isolate single-device vs network-wide scope"},
            {"agent": "IT Support Agent", "responsibility": "Guide read-only diagnostic checklist and root-cause isolation"},
            {"agent": "Validation Agent", "responsibility": "Verify validation criteria and confirm safe non-destructive workflow"},
            {"agent": "Reporting Agent", "responsibility": "Compile final structured troubleshooting report"},
        ]

        validation_criteria = [
            "No OS/network commands executed and no network adapter or router settings modified.",
            "Single-device vs network-wide scope established.",
            "Link, IP/gateway, and DNS layers checked sequentially.",
        ]

        outcomes = [
            "Clear isolation of whether the issue lies in Wi-Fi/adapter, DNS, router, or ISP.",
            "Actionable, ordered troubleshooting workflow safe for user review.",
        ]

        final_report = (
            f"Network Troubleshooting Plan ({cat}) [{validated_input.os_hint}]: "
            f"4 ordered stages prepared across Understanding, IT Support, Validation, and Reporting agents. "
            f"No commands executed or settings modified."
        )

        return NetworkTroubleshootingOutput(
            read_only=True,
            commands_executed=False,
            network_modified=False,
            assessment_basis=basis,
            os_hint=validated_input.os_hint,
            network_category=cat,
            problem_summary=summary,
            possible_causes=causes,
            diagnostic_checklist=checklist,
            troubleshooting_stages=stages,
            specialist_assignments=assignments,
            validation_criteria=validation_criteria,
            expected_outcomes=outcomes,
            final_report=final_report,
        )
