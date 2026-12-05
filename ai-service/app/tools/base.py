from abc import ABC, abstractmethod
from typing import Type, Any, Dict
from pydantic import BaseModel, ValidationError

class SecurityViolation(Exception):
    """Raised when an operation violates platform security policies (e.g. SSRF, Path Traversal, Unallowlisted Tool)"""
    pass

class ToolExecutionError(Exception):
    """Raised when tool execution fails unexpectedly"""
    pass

class BaseTool(ABC):
    name: str
    description: str
    input_schema: Type[BaseModel]
    output_schema: Type[BaseModel]
    requires_approval: bool = False
    is_state_mutating: bool = False

    @abstractmethod
    async def _run(self, validated_input: BaseModel) -> BaseModel:
        pass

    async def execute(self, params: Dict[str, Any]) -> Dict[str, Any]:
        try:
            validated_input = self.input_schema(**params)
        except ValidationError as ve:
            raise ToolExecutionError(f"Invalid input schema for tool '{self.name}': {ve.errors()}")

        output = await self._run(validated_input)

        if not isinstance(output, self.output_schema):
            raise ToolExecutionError(f"Tool '{self.name}' returned invalid output type {type(output)}")

        if hasattr(output, "model_dump"):
            return output.model_dump()
        return output.dict()
