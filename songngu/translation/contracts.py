"""The page workflow's translation and model boundaries."""

from collections.abc import Callable, Sequence
from typing import NotRequired, Protocol, TypedDict

CLOUD_ENGINE = "gpt-6-luna"
OFFLINE_ENGINE = "offline"

Glossary = dict[str, str]
TranslationContext = dict[str, str | list[str]]
StageCallback = Callable[[str], None]


class TextBlock(TypedDict):
    text: str
    ocr: NotRequired[bool]


class TranslationProvider(Protocol):
    """Return one translation per block in order, or raise without publishing the page."""

    def translate(
        self,
        blocks: Sequence[TextBlock],
        terms: Glossary,
        *,
        context: TranslationContext,
        on_stage: StageCallback,
    ) -> list[str]: ...


class StructuredTranslationClient(Protocol):
    """Return the requested translation slots or raise a sanitised provider error."""

    def request(self, instructions: str, payload: dict[str, object], ids: list[str]) -> dict[str, str]: ...


class ConnectableTranslationClient(StructuredTranslationClient, Protocol):
    def check(self) -> None: ...


class OfflineModel(Protocol):
    def translate(self, texts: list[str], terms: Glossary | None = None) -> list[str]: ...


class IncompleteTranslation(ValueError):
    """A provider result cannot be mapped back to every requested block."""
