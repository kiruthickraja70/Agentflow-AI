import re
from typing import List
from pydantic import BaseModel, Field
from app.tools.base import BaseTool


class CareerAnalysisInput(BaseModel):
    resume_text: str = Field(..., min_length=10, max_length=15000)
    target_role: str = Field(default="Senior Software Engineer", max_length=200)
    required_skills: List[str] = Field(default_factory=list)


class CareerAnalysisOutput(BaseModel):
    target_role: str
    detected_skills: List[str]
    skill_gaps: List[str]
    match_percentage: float
    interview_questions: List[str]
    recommendations: List[str]


DEFAULT_ROLE_SKILLS = {
    "software": ["python", "javascript", "react", "node", "docker", "sql", "mongodb", "git", "api", "testing"],
    "ai": ["python", "langchain", "langgraph", "rag", "qdrant", "embeddings", "fastapi", "evaluation", "docker"],
    "data": ["python", "sql", "excel", "pandas", "statistics", "visualization", "etl", "modeling"],
}


class CareerProfileTool(BaseTool):
    name = "analyze_career_profile"
    description = "Analyzes resumes, identifies skill gaps, generates interview questions, and gives career recommendations."
    input_schema = CareerAnalysisInput
    output_schema = CareerAnalysisOutput
    requires_approval = False
    is_state_mutating = False

    async def _run(self, validated_input: CareerAnalysisInput) -> CareerAnalysisOutput:
        resume_low = validated_input.resume_text.lower()
        role_low = validated_input.target_role.lower()

        if validated_input.required_skills:
            target_skills = [s.strip().lower() for s in validated_input.required_skills if s.strip()]
        elif "ai" in role_low or "ml" in role_low or "llm" in role_low:
            target_skills = DEFAULT_ROLE_SKILLS["ai"]
        elif "data" in role_low or "analyst" in role_low:
            target_skills = DEFAULT_ROLE_SKILLS["data"]
        else:
            target_skills = DEFAULT_ROLE_SKILLS["software"]

        detected = [
            skill for skill in target_skills
            if re.search(r"\b" + re.escape(skill) + r"\b", resume_low)
        ]
        gaps = [skill for skill in target_skills if skill not in detected]
        match_pct = round((len(detected) / len(target_skills)) * 100.0, 1) if target_skills else 100.0

        questions = [
            f"Walk through a production system you built for {validated_input.target_role} using {detected[0] if detected else 'your core stack'}.",
            f"How would you design observability, testing, and failure recovery in a {validated_input.target_role} project?",
        ]
        for gap in gaps[:3]:
            questions.append(
                f"What experience or foundational knowledge do you have with {gap}, and how would you apply it to {validated_input.target_role}?"
            )

        recs = []
        if gaps:
            recs.append(f"Prioritize hands-on projects covering missing skills: {', '.join(gaps[:4])}.")
        recs.append(f"Quantify measurable impact (latency, cost, revenue, reliability) for {validated_input.target_role} bullets.")
        recs.append("Prepare concise STAR-format stories for system design and incident debugging rounds.")

        return CareerAnalysisOutput(
            target_role=validated_input.target_role,
            detected_skills=detected,
            skill_gaps=gaps,
            match_percentage=match_pct,
            interview_questions=questions,
            recommendations=recs,
        )
