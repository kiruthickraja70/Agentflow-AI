import base64
import csv
import io
import os
import re
from typing import List, Dict, Any, Tuple
from app.schemas.document import ExtractedSection, DocumentExtractResponse

ALLOWED_EXTENSIONS = {"pdf", "docx", "txt", "csv", "xlsx", "pptx"}
MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB

class DocumentExtractor:
    def extract_from_base64(self, filename: str, content_base64: str, mime_type: str = "") -> DocumentExtractResponse:
        ext = os.path.splitext(filename)[1].lower().lstrip(".")
        if ext not in ALLOWED_EXTENSIONS:
            raise ValueError(f"Unsupported file extension '.{ext}'. Allowed: {sorted(ALLOWED_EXTENSIONS)}")

        try:
            raw_bytes = base64.b64decode(content_base64, validate=True)
        except Exception as e:
            raise ValueError(f"Invalid base64 file payload: {e}")

        if len(raw_bytes) == 0:
            raise ValueError("Uploaded file is empty.")
        if len(raw_bytes) > MAX_FILE_SIZE_BYTES:
            raise ValueError(f"File exceeds maximum allowed size of {MAX_FILE_SIZE_BYTES // (1024 * 1024)} MB.")

        return self.extract_bytes(filename=filename, file_format=ext, raw_bytes=raw_bytes, mime_type=mime_type)

    def extract_bytes(self, filename: str, file_format: str, raw_bytes: bytes, mime_type: str = "") -> DocumentExtractResponse:
        fmt = file_format.lower().lstrip(".")
        if fmt not in ALLOWED_EXTENSIONS:
            raise ValueError(f"Unsupported format '{fmt}'")

        if fmt == "pdf":
            sections, page_count, meta = self._extract_pdf(raw_bytes)
        elif fmt == "docx":
            sections, page_count, meta = self._extract_docx(raw_bytes)
        elif fmt == "txt":
            sections, page_count, meta = self._extract_txt(raw_bytes)
        elif fmt == "csv":
            sections, page_count, meta = self._extract_csv(raw_bytes)
        elif fmt == "xlsx":
            sections, page_count, meta = self._extract_xlsx(raw_bytes)
        elif fmt == "pptx":
            sections, page_count, meta = self._extract_pptx(raw_bytes)
        else:
            raise ValueError(f"Unsupported format '{fmt}'")

        full_text = "\n\n".join(s.text for s in sections if s.text.strip())
        word_count = len(full_text.split()) if full_text.strip() else 0
        meta["mime_type"] = mime_type
        meta["size_bytes"] = len(raw_bytes)

        return DocumentExtractResponse(
            filename=filename,
            file_format=fmt,
            page_count=page_count,
            section_count=len(sections),
            total_characters=len(full_text),
            word_count=word_count,
            sections=sections,
            full_text=full_text,
            metadata=meta,
        )

    def _extract_pdf(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        sections: List[ExtractedSection] = []
        for idx, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()
            if text:
                first_line = text.splitlines()[0].strip() if text.splitlines() else None
                heading = first_line[:100] if first_line and len(first_line) <= 100 else None
                sections.append(
                    ExtractedSection(
                        section_index=len(sections) + 1,
                        page_number=idx,
                        heading=heading,
                        text=text,
                    )
                )
        pdf_meta = {}
        if reader.metadata:
            pdf_meta = {
                "title": str(reader.metadata.get("/Title", "")) or None,
                "author": str(reader.metadata.get("/Author", "")) or None,
            }
        return sections, len(reader.pages), pdf_meta

    def _extract_docx(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        import docx

        doc = docx.Document(io.BytesIO(raw_bytes))
        sections: List[ExtractedSection] = []
        current_heading = None
        current_lines: List[str] = []

        for para in doc.paragraphs:
            text = para.text.strip()
            if not text:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if "heading" in style_name or "title" in style_name:
                if current_lines:
                    sections.append(
                        ExtractedSection(
                            section_index=len(sections) + 1,
                            heading=current_heading,
                            text="\n".join(current_lines),
                        )
                    )
                    current_lines = []
                current_heading = text
            else:
                current_lines.append(text)

        if current_lines or (current_heading and not sections):
            sections.append(
                ExtractedSection(
                    section_index=len(sections) + 1,
                    heading=current_heading,
                    text="\n".join(current_lines) if current_lines else current_heading,
                )
            )

        # Also extract table rows if present
        for t_idx, table in enumerate(doc.tables, start=1):
            rows_text = []
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells]
                if any(cells):
                    rows_text.append(" | ".join(cells))
            if rows_text:
                sections.append(
                    ExtractedSection(
                        section_index=len(sections) + 1,
                        heading=f"Table {t_idx}",
                        text="\n".join(rows_text),
                    )
                )

        return sections, None, {"paragraph_count": len(doc.paragraphs), "table_count": len(doc.tables)}

    def _extract_txt(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        try:
            content = raw_bytes.decode("utf-8")
        except UnicodeDecodeError:
            content = raw_bytes.decode("latin-1", errors="replace")

        lines = content.splitlines()
        sections: List[ExtractedSection] = []
        current_heading = None
        buffer: List[str] = []

        for line in lines:
            stripped = line.strip()
            if re.match(r"^#{1,6}\s+.+", stripped):
                if buffer:
                    sections.append(
                        ExtractedSection(
                            section_index=len(sections) + 1,
                            heading=current_heading,
                            text="\n".join(buffer).strip(),
                        )
                    )
                    buffer = []
                current_heading = re.sub(r"^#{1,6}\s+", "", stripped)
            elif stripped == "" and buffer:
                sections.append(
                    ExtractedSection(
                        section_index=len(sections) + 1,
                        heading=current_heading,
                        text="\n".join(buffer).strip(),
                    )
                )
                buffer = []
            elif stripped:
                buffer.append(stripped)

        if buffer:
            sections.append(
                ExtractedSection(
                    section_index=len(sections) + 1,
                    heading=current_heading,
                    text="\n".join(buffer).strip(),
                )
            )

        return sections, None, {"line_count": len(lines)}

    def _extract_csv(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        try:
            content = raw_bytes.decode("utf-8")
        except UnicodeDecodeError:
            content = raw_bytes.decode("latin-1", errors="replace")

        reader = csv.reader(io.StringIO(content))
        rows = [r for r in reader if any(cell.strip() for cell in r)]
        if not rows:
            return [], None, {"row_count": 0}

        headers = rows[0]
        data_rows = rows[1:] if len(rows) > 1 else []
        formatted_lines = [" | ".join(headers)]
        for row in data_rows:
            formatted_lines.append(" | ".join(row))

        sections = [
            ExtractedSection(
                section_index=1,
                heading="CSV Table",
                text="\n".join(formatted_lines),
            )
        ]
        return sections, None, {"row_count": len(rows), "columns": headers}

    def _extract_xlsx(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        sections: List[ExtractedSection] = []
        sheet_names = wb.sheetnames

        for sheet_name in sheet_names:
            ws = wb[sheet_name]
            lines = []
            for row in ws.iter_rows(values_only=True):
                vals = [str(v) if v is not None else "" for v in row]
                if any(v.strip() for v in vals):
                    lines.append(" | ".join(vals))
            if lines:
                sections.append(
                    ExtractedSection(
                        section_index=len(sections) + 1,
                        sheet_name=sheet_name,
                        heading=f"Sheet: {sheet_name}",
                        text="\n".join(lines),
                    )
                )
        wb.close()
        return sections, len(sheet_names), {"sheets": sheet_names}

    def _extract_pptx(self, raw_bytes: bytes) -> Tuple[List[ExtractedSection], int, Dict[str, Any]]:
        from pptx import Presentation

        prs = Presentation(io.BytesIO(raw_bytes))
        sections: List[ExtractedSection] = []

        for idx, slide in enumerate(prs.slides, start=1):
            slide_title = slide.shapes.title.text.strip() if slide.shapes.title and slide.shapes.title.text else None
            texts: List[str] = []
            for shape in slide.shapes:
                if shape.has_text_frame:
                    t = shape.text_frame.text.strip()
                    if t and t != slide_title:
                        texts.append(t)
                if shape.has_table:
                    for row in shape.table.rows:
                        cells = [c.text.strip() for c in row.cells]
                        if any(cells):
                            texts.append(" | ".join(cells))

            if slide_title or texts:
                body = "\n".join(texts) if texts else (slide_title or "")
                sections.append(
                    ExtractedSection(
                        section_index=len(sections) + 1,
                        slide_number=idx,
                        page_number=idx,
                        heading=slide_title or f"Slide {idx}",
                        text=body,
                    )
                )

        return sections, len(prs.slides), {"slide_count": len(prs.slides)}

document_extractor = DocumentExtractor()
