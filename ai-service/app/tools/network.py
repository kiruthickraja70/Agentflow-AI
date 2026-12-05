import socket
import ipaddress
import time
from typing import Optional
from pydantic import BaseModel, Field
from app.tools.base import BaseTool, SecurityViolation, ToolExecutionError

ALLOWED_PORTS = {27017, 80, 443, 6379, 8000, 5000, 3000}
PROHIBITED_METADATA_IPS = {"169.254.169.254", "fd00:ec2::254"}

class HostPortProbeInput(BaseModel):
    host: str = Field(..., description="Target hostname or IP address to probe")
    port: int = Field(..., description="Target TCP port")
    timeout_seconds: float = Field(default=2.0, ge=0.5, le=5.0)
    allow_local_diagnostic: bool = Field(default=True, description="Explicit authorization for localhost diagnostics")

class HostPortProbeOutput(BaseModel):
    target_host: str
    resolved_ip: str
    target_port: int
    is_reachable: bool
    latency_ms: float
    security_verified: bool
    message: str

class NetworkProbeTool(BaseTool):
    name = "probe_network_socket"
    description = "Secure network probe to verify TCP port reachability without arbitrary network access."
    input_schema = HostPortProbeInput
    output_schema = HostPortProbeOutput
    requires_approval = False
    is_state_mutating = False

    def _extract_host(self, raw_host: str) -> str:
        clean = raw_host.strip()
        if clean.startswith("http://"):
            clean = clean[7:]
        elif clean.startswith("https://"):
            clean = clean[8:]
        clean = clean.split("/")[0].strip()

        # Handle bracketed IPv6 like [::1]:8000 or [::1]
        if clean.startswith("["):
            end_bracket = clean.find("]")
            if end_bracket != -1:
                return clean[1:end_bracket]
        # Only strip :port if it's a hostname or IPv4 (exactly one colon)
        if clean.count(":") == 1:
            clean = clean.split(":")[0]
        return clean

    def _validate_ip_address(self, ip_str: str, allow_local: bool) -> str:
        # Strip IPv6 scope ID if present (e.g., fe80::1%eth0)
        clean_ip = ip_str.split("%")[0]
        ip_obj = ipaddress.ip_address(clean_ip)

        # Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:169.254.169.254 or ::ffff:10.0.0.1)
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            ip_obj = ip_obj.ipv4_mapped

        # 1. Reject Cloud Metadata addresses immediately (IPv4 & IPv6)
        if str(ip_obj) in PROHIBITED_METADATA_IPS:
            raise SecurityViolation(f"Access to Cloud Metadata IP '{ip_str}' is strictly blocked (Anti-SSRF).")

        # 2. Check for link-local, multicast, unspecified, reserved
        if ip_obj.is_link_local:
            raise SecurityViolation(f"Access to link-local address '{ip_str}' is blocked (Anti-SSRF).")

        if ip_obj.is_multicast or ip_obj.is_unspecified or ip_obj.is_reserved:
            raise SecurityViolation(f"Access to reserved/multicast address '{ip_str}' is blocked (Anti-SSRF).")

        # 3. Check loopback
        if ip_obj.is_loopback:
            if not allow_local:
                raise SecurityViolation("Loopback probing blocked without explicit local diagnostic authorization.")
            return clean_ip

        # 4. Check private / ULA (RFC 1918 & RFC 4193 fc00::/7)
        if ip_obj.is_private:
            raise SecurityViolation(f"Access to private internal network IP '{ip_str}' is blocked (Anti-SSRF).")

        return clean_ip

    def _validate_and_resolve_destination(self, host: str, port: int, allow_local: bool) -> tuple[str, int]:
        if port not in ALLOWED_PORTS:
            raise SecurityViolation(f"Port {port} is not in the authorized port allowlist ({sorted(list(ALLOWED_PORTS))})")

        clean_host = self._extract_host(host)

        # First check if clean_host is directly an IP literal (IPv4, IPv6, or IPv4-mapped IPv6)
        try:
            ip_literal = ipaddress.ip_address(clean_host.split("%")[0])
            validated_ip = self._validate_ip_address(clean_host, allow_local)
            family = socket.AF_INET6 if ip_literal.version == 6 else socket.AF_INET
            return validated_ip, family
        except ValueError:
            pass  # Not an IP literal, resolve DNS

        try:
            addr_info = socket.getaddrinfo(clean_host, port, family=socket.AF_UNSPEC, proto=socket.IPPROTO_TCP)
            if not addr_info:
                raise ToolExecutionError(f"DNS resolution failed for host: {clean_host}")
        except socket.gaierror as e:
            raise ToolExecutionError(f"Could not resolve host '{clean_host}': {e}")

        # Validate ALL resolved addresses to prevent DNS rebinding / dual-stack bypass
        selected_ip = None
        selected_family = socket.AF_INET
        for entry in addr_info:
            family = entry[0]
            resolved_ip = entry[4][0]
            validated = self._validate_ip_address(resolved_ip, allow_local)
            if selected_ip is None:
                selected_ip = validated
                selected_family = family

        return selected_ip, selected_family

    async def _run(self, validated_input: HostPortProbeInput) -> HostPortProbeOutput:
        resolved_ip, sock_family = self._validate_and_resolve_destination(
            validated_input.host,
            validated_input.port,
            validated_input.allow_local_diagnostic
        )

        start_time = time.perf_counter()
        sock = socket.socket(sock_family, socket.SOCK_STREAM)
        sock.settimeout(validated_input.timeout_seconds)

        is_open = False
        message = ""

        try:
            # Anti-DNS Rebinding: connect directly to the resolved and verified IP address
            sock.connect((resolved_ip, validated_input.port))
            is_open = True
            latency = (time.perf_counter() - start_time) * 1000
            message = f"Connection succeeded to {resolved_ip}:{validated_input.port} in {latency:.2f}ms"
        except (socket.timeout, ConnectionRefusedError, OSError) as e:
            latency = (time.perf_counter() - start_time) * 1000
            message = f"Connection failed to {resolved_ip}:{validated_input.port}: {str(e)}"
        finally:
            sock.close()

        return HostPortProbeOutput(
            target_host=validated_input.host,
            resolved_ip=resolved_ip,
            target_port=validated_input.port,
            is_reachable=is_open,
            latency_ms=round(latency, 2),
            security_verified=True,
            message=message
        )
