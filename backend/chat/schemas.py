from typing import Literal, Self
from unicodedata import normalize

from pydantic import Field, field_validator, model_validator

from backend.qa.schemas import Selection
from backend.retrieval.schemas import Identifier, Strict

from .sandbox import Analysis

RESEARCH_LIMIT = 72000
LIMITS = dict(
    research_tokens=RESEARCH_LIMIT,
    image_turn_tokens=64000,
    text=8000,
    images=4,
    image_bytes=8388608,
    total_bytes=20971520,
    pixels=16000000,
)


class Create(Strict):
    temporary: bool = False


class Revision(Strict):
    revision: int = Field(ge=0)


class Confirm(Revision):
    confirmed: Literal[True]


class Change(Revision):
    title: str | None = Field(None, min_length=1, max_length=80)
    archived: bool | None = None
    pinned: bool | None = None


class Preferences(Revision):
    enabled: bool


class Memory(Revision):
    text: str = Field(min_length=1, max_length=500)

    @field_validator("text", mode="before")
    @classmethod
    def clean(cls, v: object) -> object:
        return normalize("NFC", v.strip()) if isinstance(v, str) else v


class Scope(Strict):
    type: Literal[
        "none", "document", "page", "selection", "document_versions", "notebook", "owned_library", "library"
    ] = "none"
    ids: list[Identifier] = Field(default_factory=list, max_length=20)
    document_version_id: Identifier | None = None
    page_number: int | None = Field(default=None, ge=1, le=2147483647)
    selection: list[Selection] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if (
            (self.type in ("document", "page", "selection")) != bool(self.document_version_id)
            or (self.type == "page") != bool(self.page_number)
            or (self.type == "selection") != bool(self.selection)
            or (self.type in ("notebook", "document_versions")) != bool(self.ids)
            or self.type == "notebook"
            and len(self.ids) != 1
            or len(set(self.ids)) != len(self.ids)
        ):
            raise ValueError("Invalid scope")
        refs = {(r.block_id, r.source_sentence_id) for r in self.selection}
        if len(refs) != len(self.selection) or any(s and (b, None) in refs for b, s in refs):
            raise ValueError("Overlapping selection")
        return self


class Annotation(Strict):
    kind: Literal["message_block"]
    message_id: Identifier
    revision: int = Field(ge=1)
    block_id: Identifier
    start: int | None = Field(None, ge=0)
    end: int | None = Field(None, gt=0)
    value: int | Identifier | None = None
    note: str | None = Field(default=None, max_length=500)


class Feedback(Strict):
    category: Literal["bug", "idea", "other"]
    text: str = Field(min_length=1, max_length=2000)


class Turn(Strict):
    text: str = Field("", max_length=8000)
    parent_message_id: Identifier | None = None
    proposal_revision: int | None = Field(None, ge=1, strict=True)
    scope: Scope = Field(default_factory=lambda: Scope(type="none"))
    model: Identifier = "lexora_ai"
    reasoning: Identifier | None = None
    mode: Literal["standard", "multi_agent", "analysis"] = "standard"
    analysis: Analysis | None = None
    annotations: list[Annotation] = Field(default_factory=list, max_length=10)
    attachment_ids: list[Identifier] = Field(default_factory=list, max_length=4)
    confirm_images: bool = False
    external_search: bool = False
    knowledge_scope: Literal["auto", "documents", "research"] = "auto"
    research_query: str | None = Field(default=None, max_length=120)
    feedback: Feedback | None = None
    visual: Literal["process", "pyramid", "parameter_chart"] | None = None

    @model_validator(mode="after")
    def valid(self) -> Self:
        if not (self.text or self.attachment_ids or self.feedback) or len(set(self.attachment_ids)) != len(
            self.attachment_ids
        ):
            raise ValueError("Missing question or duplicate attachments")
        if self.proposal_revision is not None and (
            not self.parent_message_id
            or self.visual
            or self.annotations
            or self.scope.type != "none"
            or self.attachment_ids
            or self.confirm_images
            or not (self.analysis or self.external_search or self.feedback)
        ):
            raise ValueError("Proposal must reference a single explicit action")
        if (self.mode == "analysis") != bool(self.analysis):
            raise ValueError("Provide a single analysis task")
        if self.analysis and (
            self.attachment_ids
            or self.annotations
            or self.external_search
            or self.feedback
            or self.scope.type != "none"
            or self.visual
        ):
            raise ValueError("Analysis uses explicit numeric inputs only")
        if self.mode == "multi_agent" and (
            self.scope.type == "none"
            or self.external_search
            or self.attachment_ids
            or self.feedback
            or self.visual
            or self.annotations
        ):
            raise ValueError("Research requires an explicit document scope and text only")
        if self.external_search:
            from .research import keywords

            if (
                not self.research_query
                or self.scope.type != "none"
                or self.annotations
                or self.attachment_ids
                or self.knowledge_scope == "documents"
            ):
                raise ValueError("Provide a separate research query")
            self.research_query = keywords(self.research_query)
        elif self.research_query is not None:
            raise ValueError("External research not selected")
        if self.feedback and (
            self.attachment_ids or self.external_search or self.annotations or self.scope.type != "none"
        ):
            raise ValueError("Feedback is a separate action")
        if any(ord(x) < 32 and x not in "\t\n\r" for x in self.text):
            raise ValueError("Invalid control character")
        return self


class ResearchEdit(Revision):
    action_id: Identifier
    query: str = Field(min_length=2, max_length=120)

    @field_validator("query")
    @classmethod
    def normalize_query(cls, value: str) -> str:
        from .research import keywords

        return keywords(value)


class Decision(Revision):
    action_id: Identifier
    decision: Literal["approve", "reject"]


class Evidence(Strict):
    message_id: Identifier
    citation_id: Identifier


class Study(Strict):
    ids: list[Identifier] = Field(min_length=1, max_length=30)


class Attempt(Strict):
    answer: str = Field(min_length=1, max_length=2000)
