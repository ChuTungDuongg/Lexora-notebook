from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Identifier = Annotated[str, StringConstraints(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9_-]+$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class Scope(Strict):
    type: Literal["document_versions", "library", "notebook"]
    ids: list[Identifier] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if len(set(self.ids)) != len(self.ids) or (
            self.type == "library"
            and "ids" in self.model_fields_set
            or self.type == "notebook"
            and len(self.ids) != 1
            or self.type == "document_versions"
            and not self.ids
        ):
            raise ValueError("invalid scope")
        return self


class Search(Strict):
    query: str = Field(min_length=1, max_length=500)
    scope: Scope
    top_k: int = Field(default=5, ge=1, le=20)
    context: str = "general"


class Resolve(Strict):
    document_version_id: Identifier
    block_id: Identifier
    source_sentence_id: Identifier | None = None
