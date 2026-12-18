"""Adapters for the existing offline and OpenAI translation engines."""

from collections.abc import Callable, Sequence

from songngu.translation.contracts import (
    Glossary,
    IncompleteTranslation,
    OfflineModel,
    StageCallback,
    StructuredTranslationClient,
    TextBlock,
    TranslationContext,
)
from songngu.translation.medical_pipeline import translate_medical


class OfflineTranslation:
    def __init__(self, load: Callable[[], OfflineModel]) -> None:
        self._load = load
        self._model: OfflineModel | None = None

    def translate(
        self,
        blocks: Sequence[TextBlock],
        terms: Glossary,
        *,
        context: TranslationContext,
        on_stage: StageCallback,
    ) -> list[str]:
        on_stage("draft")
        if not blocks:
            return []
        if self._model is None:
            self._model = self._load()
        values = self._model.translate([block["text"] for block in blocks], terms=terms)
        if len(values) != len(blocks) or any(not value.strip() for value in values):
            raise IncompleteTranslation("Incomplete translation")
        return values


class OpenAITranslation:
    def __init__(self, client: StructuredTranslationClient) -> None:
        self._client = client

    def translate(
        self,
        blocks: Sequence[TextBlock],
        terms: Glossary,
        *,
        context: TranslationContext,
        on_stage: StageCallback,
    ) -> list[str]:
        return translate_medical(self._client, blocks, terms, context=context, on_stage=on_stage)
