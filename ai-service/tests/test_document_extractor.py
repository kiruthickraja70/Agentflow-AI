import base64
import io
import json
import time
import uuid

import docx
import openpyxl
from fastapi.testclient import TestClient
from pptx import Presentation

from app.api.hmac_auth import compute_hmac_signature
from app.config.settings import settings
from app.document_processing.extractor import document_extractor
from app.main import app


def build_minimal_pdf_bytes(text: str = "Hello Agentflow PDF Page 1") -> bytes:
    """Build a minimal valid single-page PDF with extractable text."""
    stream_content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("latin-1")
    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        (
            f"4 0 obj\n<< /Length {len(stream_content)} >>\nstream\n".encode("latin-1")
            + stream_content
            + b"\nendstream\nendobj\n"
        ),
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)

    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(offsets)}\n".encode("latin-1"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("latin-1"))

    buf.write(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "latin-1"
        )
    )
    return buf.getvalue()


def build_docx_bytes() -> bytes:
    doc = docx.Document()
    doc.add_heading("Architecture Overview", level=1)
    doc.add_paragraph("Agentflow AI processes multi-format documents securely.")
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def build_xlsx_bytes() -> bytes:
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "Metrics"
    ws1.append(["Metric", "Value"])
    ws1.append(["Throughput", 420])
    ws2 = wb.create_sheet("Summary")
    ws2.append(["Status", "Healthy"])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_pptx_bytes() -> bytes:
    prs = Presentation()
    slide_layout = prs.slide_layouts[1]
    slide = prs.slides.add_slide(slide_layout)
    slide.shapes.title.text = "Q4 Roadmap"
    slide.placeholders[1].text = "Deliver Document Intelligence Phase 4.1"
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def test_extractor_all_six_formats():
    samples = [
        ("sample.pdf", "application/pdf", build_minimal_pdf_bytes("Agentflow PDF Test"), "Agentflow PDF Test", "pdf"),
        ("sample.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", build_docx_bytes(), "Agentflow AI processes multi-format documents securely.", "docx"),
        ("notes.txt", "text/plain", b"# Release Notes\nAll systems operational.", "All systems operational", "txt"),
        ("data.csv", "text/csv", b"name,role\nAlice,Engineer\nBob,Reviewer", "Alice", "csv"),
        ("sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", build_xlsx_bytes(), "Throughput", "xlsx"),
        ("deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", build_pptx_bytes(), "Deliver Document Intelligence Phase 4.1", "pptx"),
    ]

    for filename, mime_type, raw_bytes, expected_text, expected_fmt in samples:
        b64 = base64.b64encode(raw_bytes).decode("ascii")
        res = document_extractor.extract_from_base64(filename, b64, mime_type)
        assert res.file_format == expected_fmt, f"Format mismatch for {filename}"
        assert res.section_count >= 1, f"Expected sections for {filename}"
        assert expected_text in res.full_text, f"Missing '{expected_text}' in {filename}: {res.full_text}"
        assert res.word_count >= 1
        assert res.total_characters >= len(expected_text)


def test_extractor_rejects_invalid_inputs():
    try:
        document_extractor.extract_from_base64(
            "malware.exe",
            base64.b64encode(b"MZ").decode("ascii"),
            "application/octet-stream",
        )
        assert False, "Expected ValueError for unsupported extension"
    except ValueError as e:
        assert "Unsupported" in str(e)

    try:
        document_extractor.extract_from_base64("empty.txt", "", "text/plain")
        assert False, "Expected ValueError for empty content"
    except ValueError:
        pass


def test_fastapi_extract_endpoint_with_hmac():
    if not settings.INTERNAL_API_SECRET:
        settings.INTERNAL_API_SECRET = "test-internal-secret-phase41"

    client = TestClient(app)
    path = "/api/v1/ai/documents/extract"

    payload = {
        "filename": "report.docx",
        "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "content_base64": base64.b64encode(build_docx_bytes()).decode("ascii"),
    }
    body_bytes = json.dumps(payload).encode("utf-8")

    # Missing HMAC headers must be rejected
    unauth_resp = client.post(path, content=body_bytes, headers={"Content-Type": "application/json"})
    assert unauth_resp.status_code in (401, 403), f"Expected 401/403 without HMAC, got {unauth_resp.status_code}"

    # Valid HMAC request must succeed
    ts = str(int(time.time()))
    nonce = uuid.uuid4().hex
    sig = compute_hmac_signature(
        secret=settings.INTERNAL_API_SECRET,
        timestamp=ts,
        nonce=nonce,
        method="POST",
        path=path,
        body_bytes=body_bytes,
    )

    resp = client.post(
        path,
        content=body_bytes,
        headers={
            "Content-Type": "application/json",
            "x-internal-timestamp": ts,
            "x-internal-nonce": nonce,
            "x-internal-signature": sig,
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["file_format"] == "docx"
    assert "Agentflow AI processes multi-format documents securely." in data["full_text"]
    assert len(data["sections"]) >= 1
    assert data["sections"][0]["heading"] == "Architecture Overview"

    # Unsupported extension through endpoint returns 400
    bad_payload = {
        "filename": "bad.sh",
        "mime_type": "text/x-shellscript",
        "content_base64": base64.b64encode(b"echo hi").decode("ascii"),
    }
    bad_bytes = json.dumps(bad_payload).encode("utf-8")
    ts2 = str(int(time.time()))
    nonce2 = uuid.uuid4().hex
    sig2 = compute_hmac_signature(
        secret=settings.INTERNAL_API_SECRET,
        timestamp=ts2,
        nonce=nonce2,
        method="POST",
        path=path,
        body_bytes=bad_bytes,
    )
    bad_resp = client.post(
        path,
        content=bad_bytes,
        headers={
            "Content-Type": "application/json",
            "x-internal-timestamp": ts2,
            "x-internal-nonce": nonce2,
            "x-internal-signature": sig2,
        },
    )
    assert bad_resp.status_code == 400, bad_resp.text


if __name__ == "__main__":
    test_extractor_all_six_formats()
    test_extractor_rejects_invalid_inputs()
    test_fastapi_extract_endpoint_with_hmac()
    print("ALL_FASTAPI_DOCUMENT_EXTRACTOR_TESTS_PASSED")
