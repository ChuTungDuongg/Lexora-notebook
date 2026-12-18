"""Library books, persisted state transitions and the filesystem catalog."""

from __future__ import annotations

import logging
import os
import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import NotRequired, TypedDict, cast

from songngu.books.storage import get_json, write_json
from songngu.translation.contracts import CLOUD_ENGINE, OFFLINE_ENGINE, TextBlock

log = logging.getLogger("songngu")
BOOK_ID = re.compile(r"[a-f0-9]{64}")

# Outline entries are JSON arrays. Workflows consume them as fixed-position triples.
OutlineEntry = tuple[int, str, int]
Section = tuple[int, str]


class BookMetadata(TypedDict):
    title: str
    pages: int
    toc: list[OutlineEntry]
    engine: NotRequired[str]
    sample: NotRequired[bool]
    pinned: NotRequired[bool]
    page: NotRequired[int]
    modified: NotRequired[float]
    toc_vi: NotRequired[dict[str, str]]
    sections: NotRequired[dict[str, list[Section]]]
    review: NotRequired[dict[str, list[int]]]
    state: NotRequired[dict[str, object]]
    errors: NotRequired[list[int]]
    rebuild: NotRequired[dict[str, bool]]
    paused: NotRequired[bool]
    pause_after_rebuild: NotRequired[bool]
    refreshing: NotRequired[bool]
    problem: NotRequired[str]


class PdfBlock(TextBlock):
    bbox: Sequence[float]
    size: float
    angle: int
    flags: int


class PageDraft(TypedDict):
    blocks: list[PdfBlock]
    vi: list[str]
    edited: list[int]
    version: int


class PageRecord(PageDraft):
    issues: list[str]
    crop: list[float]
    boxes: list[list[float]]
    ocr: bool
    layout_version: NotRequired[int]


class BookNotFound(LookupError):
    pass


class PageOutOfRange(ValueError):
    pass


class BookRemoving(ValueError):
    pass


@dataclass
class Book:
    folder: Path
    meta: BookMetadata
    id: str = field(init=False)
    count: int = field(init=False)
    done: set[int] = field(init=False)
    errors: set[int] = field(init=False)
    focus: int = field(init=False)
    phase: str = ""
    ahead: tuple[int, list[PdfBlock]] | None = None

    def __post_init__(self) -> None:
        self.id = self.folder.name
        self.count = self.meta["pages"]
        self.done = {int(path.stem) for path in self.folder.glob("*.json") if path.stem.isdigit()}
        if self.meta.get("refreshing"):
            self.done.intersection_update(map(int, self.meta.get("review", {})))
        self.done.difference_update(map(int, self.meta.get("rebuild", {})))
        self.errors = set(self.meta.get("errors", [])) - self.done
        self.focus = self.meta.get("page", 1)

    @property
    def cloud(self) -> bool:
        return self.meta.get("engine") == CLOUD_ENGINE and not self.meta.get("sample", False)

    @property
    def paused(self) -> bool:
        return self.meta.get("paused", False)

    def save(self) -> None:
        self.meta["errors"] = sorted(self.errors)
        write_json(self.folder / "book.json", self.meta)

    def suspend(self, message: str) -> None:
        self.meta["paused"] = True
        self.meta["problem"] = message
        self.save()

    def pending(self, cloud_available: bool) -> bool:
        return (
            (not self.cloud or cloud_available)
            and not self.paused
            and len(self.done) + len(self.errors) < self.count
        )

    def next_page(self) -> int:
        queued = self.meta.get("rebuild", {})
        if str(self.focus) in queued and self.focus not in self.errors:
            return self.focus
        for page in map(int, queued):
            if page not in self.errors:
                return page
        if self.focus not in self.done and self.focus not in self.errors:
            return self.focus
        return next(
            page for page in range(1, self.count + 1) if page not in self.done and page not in self.errors
        )

    def check(self, page: int) -> None:
        if not 1 <= page <= self.count:
            raise PageOutOfRange(page)

    def previous_available(self, page: int) -> bool:
        return str(page) in self.meta.get("rebuild", {}) and self.page_path(page).is_file()

    def page_path(self, page: int) -> Path:
        return self.folder / f"{page}.json"

    @property
    def memory_path(self) -> Path:
        return self.folder / "memory.json"

    def queue_refresh(self, target: int | None, replace_edits: bool) -> None:
        numbers = [target] if target is not None else range(1, self.count + 1)
        # A persisted queue keeps the old version readable across interruptions.
        if target is not None and self.paused and len(self.done) < self.count:
            self.meta["pause_after_rebuild"] = True
        if target is None:
            self.meta.pop("pause_after_rebuild", None)
        self.meta.setdefault("rebuild", {}).update({str(number): replace_edits for number in numbers})
        self.done.difference_update(numbers)
        self.errors.difference_update(numbers)
        self.meta["paused"] = False
        self.meta["problem"] = ""
        self.ahead = None
        self.focus = target or self.meta.get("page", 1)

    def fail_page(self, number: int) -> None:
        self.errors.add(number)
        if len(self.errors) >= 3:
            self.meta["paused"] = True
        self.save()

    def update_review(self, number: int, record: PageRecord) -> None:
        problems = [i for i, issue in enumerate(record["issues"]) if issue and i not in record["edited"]]
        self.meta.setdefault("review", {})[str(number)] = problems if record["blocks"] else [-1]

    def complete_page(self, number: int, record: PageRecord, sections: list[Section]) -> None:
        write_json(self.page_path(number), record)
        self.done.add(number)
        queue = self.meta.get("rebuild", {})
        queue.pop(str(number), None)
        if not queue:
            self.meta.pop("rebuild", None)
            if self.meta.pop("pause_after_rebuild", False) and len(self.done) < self.count:
                self.meta["paused"] = True
        if len(self.done) == self.count:
            self.meta.pop("refreshing", None)
        self.errors.discard(number)
        self.update_review(number, record)
        if not self.meta["toc"]:
            self.meta.setdefault("sections", {})[str(number)] = sections
        else:
            for _, title, target in self.meta["toc"]:
                if target == number:
                    for i, block in enumerate(record["blocks"]):
                        if block["text"].casefold() == title.casefold():
                            self.meta.setdefault("toc_vi", {})[title] = record["vi"][i]
        self.save()

    def outline(self) -> list[OutlineEntry]:
        translated = self.meta.get("toc_vi", {})
        if self.meta["toc"]:
            return [(level, translated.get(title, title), page) for level, title, page in self.meta["toc"]]
        sections = self.meta.get("sections", {})
        return [
            (level, title, int(page)) for page in sorted(sections, key=int) for level, title in sections[page]
        ]

    def summary(self, active_page: int = 0) -> dict[str, object]:
        return {
            "id": self.id,
            "title": self.meta["title"],
            "pages": self.count,
            "done": len(self.done),
            "pinned": self.meta.get("pinned", False),
            "engine": CLOUD_ENGINE if self.cloud else OFFLINE_ENGINE,
            "phase": self.phase,
            "problem": self.meta.get("problem", ""),
            "rebuilding": len(self.meta.get("rebuild", {})),
            "page": self.meta.get("page", 1),
            "sample": self.meta.get("sample", False),
            "paused": self.paused,
            "errors": sorted(self.errors),
            "modified": self.meta.get("modified", 0),
            "active": active_page,
            "review": {n: ids for n, ids in self.meta.get("review", {}).items() if ids},
            "toc_count": len(self.meta.get("toc_vi", {})) + len(self.meta.get("sections", {})),
        }


class BookLibrary:
    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.books: dict[str, Book] = {}
        self.removing: set[str] = set()

    def load(self) -> Iterator[Book]:
        self.directory.mkdir(parents=True, exist_ok=True)
        for file in self.directory.glob("*/book.json"):
            if not BOOK_ID.fullmatch(file.parent.name) or not (file.parent / "source.pdf").is_file():
                continue
            try:
                book = Book(file.parent, cast(BookMetadata, get_json(file)))
            except (ValueError, KeyError, OSError, TypeError):
                log.warning("Cannot open a library entry")
                continue
            self.books[book.id] = book
            yield book

    def get(self, key: str) -> Book:
        try:
            return self.books[key]
        except KeyError:
            raise BookNotFound(key) from None

    def check_available(self, key: str) -> None:
        if key in self.removing:
            raise BookRemoving(key)

    def install_restored(self, staging: Path, items: dict[str, BookMetadata]) -> dict[str, int]:
        # Publish on the event-loop thread, with no await between the moves.
        new = {
            key: Book(staging / key, meta)
            for key, meta in items.items()
            if key not in self.books
            and key not in self.removing
            and not os.path.lexists(self.directory / key)
        }
        moved: list[Book] = []
        try:
            for book in new.values():
                book.folder = book.folder.rename(self.directory / book.id)
                moved.append(book)
        except OSError:
            for book in reversed(moved):
                book.folder.rename(staging / book.id)
            raise
        self.books.update(new)
        return {
            "imported": len(new),
            "skipped": len(items) - len(new),
            "paused": sum(book.paused for book in new.values()),
        }
