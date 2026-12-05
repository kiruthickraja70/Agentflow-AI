from typing import Dict, Any
from typing import Any, Dict


class CareerAgent:
    id = "career"
    name = "Career Agent"
    description = "Specialist in resume evaluation, job matching, and career gap analysis."
    description = "Specialist in resume evaluation, skill gap identification, interview question generation, and career growth plans."
    capabilities = [
        "Resume skill & impact analysis",
        "Target-role skill gap identification",
        "Tailored technical & behavioral interview questions",
        "Actionable career recommendations",
    ]
    supported_tools = ["analyze_career_profile", "query_knowledge_base"]
    requires_approval_tools = []

    def prepare_tool_call(self, action: str, context: Dict[str, Any]) -> Dict[str, Any]:
        resume_text = context.get("resume_text") or context.get("description") or action
        if len(resume_text.strip()) >= 10:
            return {
                "tool_name": "analyze_career_profile",
                "tool_params": {
                    "resume_text": resume_text,
                    "target_role": context.get("target_role", "Senior Software Engineer"),
                    "required_skills": context.get("required_skills", []),
                },
            }

        return {
            "tool_name": "query_knowledge_base",
            "tool_params": {
                "query": f"career resume skills benchmark {action}",
                "category": "career",
            },
        }
