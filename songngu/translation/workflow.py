"""Translate one page while preserving its manual corrections and reader anchors."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable, Sequence
from pathlib import Path
from typing import Protocol, cast

from songngu.books.catalog import Book, PageDraft, PageRecord, PdfBlock, Section
from songngu.books.storage import get_json, write_json
from songngu.translation.contracts import (
    Glossary,
    StageCallback,
    TextBlock,
    TranslationContext,
    TranslationProvider,
)

log = logging.getLogger("songngu")


class CancelledPage(Exception):
    """The book was removed, paused, or disconnected during cloud work."""


class PdfPages(Protocol):
    async def extract(self, folder: Path, number: int) -> list[PdfBlock]: ...
    async def assess(self, folder: Path, number: int, record: PageDraft) -> PageRecord: ...
    def headings(self, record: PageRecord) -> list[Section]: ...


RunTranslation = Callable[
    [TranslationProvider, Sequence[TextBlock], Glossary, TranslationContext, StageCallback],
    Awaitable[list[str]],
]


class PageWorkflow:
    def __init__(self, pdf: PdfPages, run_translation: RunTranslation) -> None:
        self.pdf = pdf
        self.run_translation = run_translation

    def remember(self, book: Book, number: int, record: PageRecord) -> None:
        sections = self.pdf.headings(record) if not book.meta["toc"] else []
        book.complete_page(number, record, sections)

    async def translate_page(
        self,
        book: Book,
        number: int,
        provider: TranslationProvider,
        terms: Glossary,
        is_current: Callable[[], bool],
        on_stage: StageCallback,
    ) -> None:
        on_stage("extract")
        if book.ahead and book.ahead[0] == number:
            blocks = book.ahead[1]
        else:
            blocks = await self.pdf.extract(book.folder, number)
        book.ahead = None
        if not is_current():
            return

        old = cast(PageRecord | None, get_json(book.page_path(number)))
        queue = book.meta.get("rebuild", {})
        rebuilding = str(number) in queue
        replace_edits = queue.get(str(number), False)
        if old and old.get("blocks") and rebuilding:
            if not blocks:
                raise ValueError("Empty page after extraction")
            # Earlier layouts split some rows at the bell character. Keep their block IDs
            # when a highlight or an unreplaced correction still references them.
            marks = book.meta.get("state", {}).get("highlights", [])
            if any("\x07" in block["text"] for block in old["blocks"]) and (
                (old.get("edited") and not replace_edits)
                or (isinstance(marks, list) and any(str(mark).startswith(f"{number}-") for mark in marks))
            ):
                blocks = old["blocks"]
        prior = (
            {
                (old["blocks"][i]["text"], tuple(old["blocks"][i]["bbox"])): old["vi"][i]
                for i in old.get("edited", [])
            }
            if old and not replace_edits
            else {}
        )
        memory = {} if replace_edits else get_json(book.memory_path, Glossary())
        values = [
            prior.get((block["text"], tuple(block["bbox"])), memory.get(block["text"], ""))
            for block in blocks
        ]
        missing = [i for i, value in enumerate(values) if not value]
        headings = (
            [title[:160] for _, title, target in book.meta["toc"] if target <= number][-2:]
            if book.cloud
            else []
        )
        if missing:
            context = await self._cloud_context(book, number, headings) if book.cloud else {}
            translated = await self.run_translation(
                provider, [blocks[i] for i in missing], terms, context, on_stage
            )
            for i, value in zip(missing, translated, strict=True):
                values[i] = value
        if book.cloud:
            on_stage("layout")
        elif not missing:
            on_stage("draft")

        edited = []
        for i, block in enumerate(blocks):
            key = block["text"], tuple(block["bbox"])
            if key in prior:
                values[i] = prior[key]
                edited.append(i)
        outline = await self._translate_outline(
            book, number, provider, blocks, values, terms, headings, rebuilding, on_stage
        )
        on_stage("layout")
        record = await self.pdf.assess(
            book.folder,
            number,
            {
                "blocks": blocks,
                "vi": values,
                "edited": edited,
                "version": old.get("version", 0) if old else 0,
            },
        )
        if not is_current():
            return
        if book.cloud:
            # Credential or pause changes can arrive after the final provider call.
            on_stage("layout")
        if replace_edits and old and old.get("edited"):
            write_json(book.folder / f"{number}.before-refresh.json", old)
            stored = get_json(book.memory_path, Glossary())
            for i in old.get("edited", []):
                source = old["blocks"][i]["text"]
                if stored.get(source) == old["vi"][i]:
                    stored.pop(source)
            write_json(book.memory_path, stored)
        book.meta.setdefault("toc_vi", {}).update(outline)
        self.remember(book, number, record)

    async def _cloud_context(self, book: Book, number: int, headings: list[str]) -> TranslationContext:
        context: TranslationContext = {"section": headings}
        previous = cast(PageRecord | None, get_json(book.page_path(number - 1)))
        if previous and previous["blocks"]:
            context["preceding"] = previous["blocks"][-1]["text"][-450:]
            if len(previous["blocks"]) - 1 not in previous["edited"]:
                context["preceding_vi"] = previous["vi"][-1][-500:]
        if number < book.count:
            try:
                following = await self.pdf.extract(book.folder, number + 1)
            except Exception as exc:
                # A damaged neighbouring page must not block the current page.
                log.warning("Cannot extract adjacent page (%s)", type(exc).__name__)
            else:
                book.ahead = (number + 1, following)
                if following:
                    context["following"] = following[0]["text"][:450]
        return context

    async def _translate_outline(
        self,
        book: Book,
        number: int,
        provider: TranslationProvider,
        blocks: list[PdfBlock],
        values: list[str],
        terms: Glossary,
        headings: list[str],
        rebuilding: bool,
        on_stage: StageCallback,
    ) -> dict[str, str]:
        lookup = {block["text"].casefold(): value for block, value in zip(blocks, values, strict=True)}
        titles = list(dict.fromkeys(title for _, title, target in book.meta["toc"] if target == number))
        outline = {title: lookup[title.casefold()] for title in titles if title.casefold() in lookup}
        known = book.meta.get("toc_vi", {})
        missing = [title for title in titles if title not in outline and (rebuilding or title not in known)]
        if missing:
            context: TranslationContext = {"type": "Mục lục", "section": headings} if book.cloud else {}
            labels = await self.run_translation(
                provider, [{"text": title} for title in missing], terms, context, on_stage
            )
            outline.update(zip(missing, labels, strict=True))
        return outline
