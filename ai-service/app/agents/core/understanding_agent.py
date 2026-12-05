import os
import json
import re
import time
import random
import asyncio
from typing import Dict, Any, List, Optional, Callable, Awaitable
from app.config.settings import settings
from app.schemas.problem import ProblemAnalyzeRequest, ProblemAnalyzeResponse

CATEGORIES = {
    "it_support": ["error", "bug", "database", "mongodb", "crash", "timeout", "server", "docker", "log", "exception", "connect", "fail", "stack trace"],
    "email_task": ["email", "gmail", "inbox", "draft", "send email", "task", "reminder", "deadline", "reply", "follow-up"],
    "document_intelligence": ["pdf", "docx", "document", "extract", "resume", "invoice", "qdrant", "rag", "sheet", "xlsx", "file"],
    "business_ops": ["invoice", "order", "sales", "inventory", "customer", "spreadsheet", "revenue", "client", "billing"],
    "career": ["resume", "job", "interview", "application", "skill", "hiring", "recruiter", "cv"]
}

SPECIALISTS_MAP = {
    "it_support": ["IT Support Agent", "Validation Agent"],
    "email_task": ["Email Agent", "Execution Agent", "Validation Agent"],
    "document_intelligence": ["Document Agent", "Research Agent", "Validation Agent"],
    "business_ops": ["Business Agent", "Execution Agent", "Reporting Agent"],
    "career": ["Career Agent", "Document Agent", "Reporting Agent"],
    "general": ["Planner Agent", "Research Agent", "Validation Agent"]
}

class UnderstandingAgent:
    def __init__(self, sleep_fn: Optional[Callable[[float], Awaitable[None]]] = None):
        self.api_key = (settings.GEMINI_API_KEY or os.environ.get("GEMINI_API_KEY", "")).strip()
        self.model_name = settings.GEMINI_MODEL or "gemini-3.8-flash"
        self.max_retries = settings.GEMINI_MAX_RETRIES
        self.request_timeout_ms = settings.GEMINI_REQUEST_TIMEOUT_MS
        self.total_deadline_seconds = settings.GEMINI_TOTAL_DEADLINE_SECONDS
        self.sleep_fn = sleep_fn or asyncio.sleep

    def is_api_key_configured(self) -> bool:
        return bool(self.api_key and self.api_key != "your_gemini_api_key_here" and len(self.api_key) > 10)

    def _sanitize_error(self, err: Exception | str) -> str:
        err_str = str(err)
        if self.api_key:
            err_str = err_str.replace(self.api_key, "[REDACTED]")
        return err_str

    def _is_transient_error(self, err_str: str) -> bool:
        low = err_str.lower()
        # Permanent errors must never be retried
        permanent_markers = [
            "api_key_invalid",
            "api key not valid",
            "unauthenticated",
            "permission_denied",
            "invalid_argument",
            "is not found",
            "404",
            "401",
            "403",
            "400",
        ]
        if any(m in low for m in permanent_markers):
            return False

        transient_markers = [
            "503",
            "unavailable",
            "high demand",
            "504",
            "deadline_exceeded",
            "429",
            "resource_exhausted",
            "rate limit",
            "timeout",
            "timed out",
            "temporarily",
            "connection",
        ]
        return any(m in low for m in transient_markers)

    def _classify_heuristics(self, text: str) -> str:
        text_lower = text.lower()
        scores = {}
        for cat, keywords in CATEGORIES.items():
            score = sum(1 for kw in keywords if re.search(r'\b' + re.escape(kw) + r'\b', text_lower))
            if score > 0:
                scores[cat] = score
        if not scores:
            return "general"
        return max(scores, key=scores.get)

    def _extract_requirements_and_gaps(self, title: str, description: str, category: str):
        text = f"{title} {description}".lower()
        requirements = []
        missing = []
        questions = []

        if category == "it_support":
            requirements.append("Diagnose technical error log and connection parameters")
            requirements.append("Identify failure root-cause and formulate safe resolution steps")
            if "mongodb" in text and "port" not in text and "uri" not in text:
                missing.append("MongoDB connection URI or port configuration")
                questions.append("Is your MongoDB instance running locally on port 27017 or on a remote cloud cluster (e.g. Atlas)?")
            if "log" not in text and "error code" not in text:
                missing.append("Specific error code or terminal stack trace")
                questions.append("Can you provide the exact stack trace or error message displayed in your console?")

        elif category == "email_task":
            requirements.append("Analyze authorized inbox communications and extract key deadlines")
            requirements.append("Draft responses with human-in-the-loop verification")
            if "subject" not in text and "sender" not in text:
                missing.append("Target email sender, subject, or timeframe filter")
                questions.append("Which emails or time window should the Email Agent inspect?")

        elif category == "document_intelligence":
            requirements.append("Ingest and parse structured content from attached documents")
            requirements.append("Extract key entities and index into vector store")
            if "attach" not in text and "pdf" not in text and "file" not in text:
                missing.append("Source document attachment")
                questions.append("Please upload or attach the document (PDF, DOCX, XLSX) to analyze.")

        elif category == "business_ops":
            requirements.append("Extract transaction, invoice, or operations metrics")
            requirements.append("Prepare reconciliation report and update target ledger")
            if "invoice" in text and "amount" not in text:
                missing.append("Invoice format or destination spreadsheet ID")
                questions.append("Do you have a specific destination spreadsheet or schema to append?")

        elif category == "career":
            requirements.append("Evaluate resume against target job description")
            requirements.append("Formulate skill gap analysis and tailored improvement actions")
            if "job" not in text:
                missing.append("Target job description or career title")
                questions.append("What specific job title or role description are you aiming to target?")

        else:
            requirements.append("Analyze problem scope and structure subtasks")
            requirements.append("Formulate multi-agent plan for resolution")

        return requirements, missing, questions

    async def analyze(self, req: ProblemAnalyzeRequest) -> ProblemAnalyzeResponse:
        full_text = f"{req.title} {req.description}"
        detected_cat = req.category if req.category and req.category != "general" else self._classify_heuristics(full_text)
        fallback_reason = "API key not configured"

        # Attempt Gemini LLM structured understanding if valid API key is present
        if self.is_api_key_configured():
            from google import genai
            from google.genai import types

            client = genai.Client(
                api_key=self.api_key,
                http_options=types.HttpOptions(timeout=self.request_timeout_ms),
            )
            prompt = f"""
                You are the Understanding Agent of Agentflow AI.
                Analyze the following problem submitted by a user:
                Title: {req.title}
                Description: {req.description}
                Category Hint: {req.category}

                Return a strictly valid JSON object matching this schema:
                {{
                  "category": "it_support" | "email_task" | "document_intelligence" | "business_ops" | "career" | "general",
                  "detected_intent": "one concise sentence explaining what needs resolution",
                  "requirements": ["requirement 1", "requirement 2"],
                  "missing_information": ["missing detail 1", ...],
                  "clarification_questions": ["question 1", ...],
                  "recommended_specialists": ["Specialist 1", ...],
                  "confidence_score": 0.95
                }}
                Do not include markdown backticks or commentary, output JSON only.
                """

            deadline = time.monotonic() + self.total_deadline_seconds

            for attempt in range(self.max_retries + 1):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    fallback_reason = "Total Gemini execution deadline exceeded"
                    print(f"[UnderstandingAgent] {fallback_reason}")
                    break

                try:
                    response = await asyncio.wait_for(
                        asyncio.to_thread(
                            client.models.generate_content,
                            model=self.model_name,
                            contents=prompt,
                            config=types.GenerateContentConfig(
                                response_mime_type="application/json",
                            ),
                        ),
                        timeout=remaining,
                    )

                    if not response or not getattr(response, "text", None):
                        raise ValueError("Empty response received from Gemini model")

                    clean_json = response.text.strip()
                    if clean_json.startswith("```"):
                        clean_json = re.sub(r"^```(?:json)?\s*", "", clean_json)
                        clean_json = re.sub(r"\s*```$", "", clean_json)

                    data = json.loads(clean_json)

                    return ProblemAnalyzeResponse(
                        problem_id=req.problem_id,
                        category=data.get("category", detected_cat),
                        detected_intent=data.get("detected_intent", f"Resolve {req.title}"),
                        requirements=data.get("requirements", []),
                        missing_information=data.get("missing_information", []),
                        clarification_questions=data.get("clarification_questions", []),
                        recommended_specialists=data.get("recommended_specialists", SPECIALISTS_MAP.get(detected_cat, ["Understanding Agent"])),
                        confidence_score=float(data.get("confidence_score", 0.95)),
                        source="gemini",
                        gemini_model=self.model_name,
                        llm_status="Live Gemini analysis successful",
                    )
                except json.JSONDecodeError as jde:
                    fallback_reason = f"Malformed JSON from Gemini: {str(jde)}"
                    print(f"[UnderstandingAgent] {fallback_reason}")
                    break
                except asyncio.TimeoutError:
                    fallback_reason = f"Gemini request exceeded deadline ({self.total_deadline_seconds}s)"
                    print(f"[UnderstandingAgent] {fallback_reason}")
                    break
                except Exception as e:
                    err_str = self._sanitize_error(e)
                    if "API_KEY_INVALID" in err_str or "API key not valid" in err_str:
                        fallback_reason = "Invalid Gemini API key provided"
                    elif "RESOURCE_EXHAUSTED" in err_str or "429" in err_str:
                        fallback_reason = "Gemini API rate limit or quota exceeded (429)"
                    else:
                        fallback_reason = f"Gemini API failure: {err_str[:160]}"

                    is_transient = self._is_transient_error(err_str)
                    if not is_transient or attempt >= self.max_retries:
                        print(f"[UnderstandingAgent] {fallback_reason} (no further retries)")
                        break

                    base_delay = 1.0 * (2 ** attempt)
                    jitter = random.uniform(0.1, 0.5)
                    remaining_after = deadline - time.monotonic()
                    delay = min(base_delay + jitter, max(0.0, remaining_after - 0.1))
                    if delay <= 0:
                        print(f"[UnderstandingAgent] Deadline reached before retry: {fallback_reason}")
                        break

                    print(f"[UnderstandingAgent] Transient error on attempt {attempt + 1}: {fallback_reason}. Retrying in {delay:.2f}s...")
                    await self.sleep_fn(delay)

        # Deterministic Grounded Fallback
        reqs, missing, questions = self._extract_requirements_and_gaps(req.title, req.description, detected_cat)
        specialists = SPECIALISTS_MAP.get(detected_cat, SPECIALISTS_MAP["general"])

        return ProblemAnalyzeResponse(
            problem_id=req.problem_id,
            category=detected_cat,
            detected_intent=f"Investigate and resolve: {req.title.strip()}",
            requirements=reqs,
            missing_information=missing,
            clarification_questions=questions,
            recommended_specialists=specialists,
            confidence_score=0.92,
            source="deterministic_fallback",
            gemini_model=None,
            llm_status=f"Fallback engaged: {fallback_reason}"
        )
