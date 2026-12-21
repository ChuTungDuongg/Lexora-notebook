"""Typed input, oracle and independently collected runtime evidence."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


Locale = Literal["vi", "en"]
Kind = Literal["offline", "replay", "live_api", "live_reader"]
TokenCount = int


class Scope(Strict):
    type: Literal["document", "page", "selection"]
    asset: str
    page: int | None = None
    anchor: str | None = None


class ObservedScope(Strict):
    type: Literal[
        "none", "document", "page", "selection", "document_versions", "notebook", "library", "owned_library"
    ]
    asset: str | None = None
    page: int | None = None
    anchor: str | None = None


class InputTurn(Strict):
    query: str
    scope: Scope
    locale: Locale | None = None


class Setup(Strict):
    mode: Literal["reader", "missing_credentials"]
    translation: Literal["saved", "absent", "any"]
    versions: list[str] = Field(default_factory=list)


class Case(Strict):
    id: str = Field(pattern=r"^R1-[TSPVCBA][0-9]{2}$")
    group: str
    asset: str | None
    locale: Locale
    tags: list[str]
    setup: Setup
    turns: list[InputTurn]


class Evidence(Strict):
    asset: str
    page: int = Field(ge=1)
    anchor: str
    required: bool


class Checks(Strict):
    cite: bool
    language: bool
    plain_explanation: bool
    blocks: dict[str, int]
    actions: list[str]


class Budget(Strict):
    calls: int = Field(ge=0)
    input_tokens: TokenCount = Field(ge=0)
    output_tokens: TokenCount = Field(ge=0)


class Oracle(Strict):
    id: str
    behavior: str
    avoid: list[str]
    facts: list[Evidence]
    critical: list[str]
    not_applicable: list[str]
    summary_sections: list[list[int]]
    minimum_fact_coverage: float | None
    checks: Checks
    budget: Budget


class Block(Strict):
    kind: str
    count: int = Field(ge=1, le=30)


class Action(Strict):
    name: str
    passed: bool
    expected: str = ""
    actual: str = ""


class Citation(Strict):
    asset: str | None = None
    page: int | None = Field(default=None, ge=1)
    anchor: str | None = None
    opened: bool


class RenderedTurn(Strict):
    index: int
    turn_id: str
    run_id: str | None
    conversation_id: str | None
    status: str
    scope: ObservedScope
    rendered_text: str
    blocks: list[Block]
    actions: list[Action]
    citations: list[Citation]
    browser_errors: list[str]
    evidence: list[str] = Field(default_factory=list)


class Observation(Strict):
    schema_version: Literal["reader-observation.v1"] = Field(alias="schema")
    case_id: str
    fingerprint: str
    kind: Kind
    turns: list[RenderedTurn]


class Attempt(Strict):
    id: str
    operation_id: str
    status: str
    input_tokens: TokenCount = Field(ge=0)
    output_tokens: TokenCount = Field(ge=0)
    provider_tokens: TokenCount = Field(ge=0)
    cached_input_tokens: int | None = Field(default=None, ge=0)


class ReceiptTurn(Strict):
    index: int
    turn_id: str
    run_id: str
    conversation_id: str
    scope: Scope
    status: str
    mode: Literal["standard", "multi_agent"]
    provider: str
    model: str
    simulated: bool
    application_cache: bool
    wall_ms: int = Field(ge=0)
    attempts: list[Attempt]
    delivered_blocks: list[Block] | None = None
    source_citations: list[Citation] | None = None


class Receipt(Strict):
    schema_version: Literal["reader-receipt.v1"] = Field(alias="schema")
    case_id: str
    fingerprint: str
    provenance: dict[str, str]
    turns: list[ReceiptTurn]
