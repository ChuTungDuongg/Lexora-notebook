import unicodedata
from typing import Literal, Self

from pydantic import Field, model_validator

from backend.retrieval.schemas import Identifier, Strict


class Selection(Strict):
    block_id: Identifier
    source_sentence_id: Identifier | None = None


class Question(Strict):
    document_version_id: Identifier
    prompt: str = Field(min_length=1, max_length=500)
    model: str = Field(default="lexora_ai", min_length=1, max_length=80)
    scope: Literal["document", "page", "selection"] = "document"
    context: str = Field(default="general", min_length=1, max_length=80)
    page_number: int | None = Field(default=None, ge=1, le=2147483647)
    selection: list[Selection] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def check(self) -> Self:
        if (
            (self.scope == "page") != ("page_number" in self.model_fields_set)
            or (self.scope == "page" and self.page_number is None)
            or (self.scope == "selection") != ("selection" in self.model_fields_set)
            or (self.scope == "selection" and not self.selection)
        ):
            raise ValueError("Invalid scope")
        positions = {(s.block_id, s.source_sentence_id) for s in self.selection}
        if len(positions) != len(self.selection) or any(
            x.source_sentence_id and (x.block_id, None) in positions for x in self.selection
        ):
            raise ValueError("Overlapping selection")
        if any(unicodedata.category(c).startswith("C") and c not in "\n\t\r" for c in self.prompt):
            raise ValueError("Invalid question")
        self.prompt = " ".join(unicodedata.normalize("NFC", self.prompt).split())
        self.selection.sort(key=lambda x: (x.block_id, x.source_sentence_id or ""))
        return self


class Claim(Strict):
    text: str = Field(min_length=1, max_length=800)
    evidence_ids: list[Identifier] = Field(min_length=1, max_length=8)


class Proposal(Strict):
    status: Literal["answered", "insufficient_evidence"]
    claims: list[Claim] = Field(max_length=6)
