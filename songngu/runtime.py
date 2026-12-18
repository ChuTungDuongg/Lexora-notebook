"""Lifecycle-owned executors, credential state, and document scheduling."""

from __future__ import annotations

import asyncio
import logging
import shutil
import time
from collections.abc import AsyncIterator, Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, suppress
from functools import partial
from pathlib import Path
from typing import ParamSpec, TypeVar

from songngu.books.catalog import Book, BookLibrary, PageDraft, PageRecord, PdfBlock, Section
from songngu.books.storage import get_json
from songngu.config import Settings
from songngu.pdf import pages
from songngu.translation import key_vault
from songngu.translation.contracts import (
    ConnectableTranslationClient,
    Glossary,
    StageCallback,
    TextBlock,
    TranslationContext,
    TranslationProvider,
)
from songngu.translation.openai_luna import LunaError
from songngu.translation.providers import OpenAITranslation
from songngu.translation.workflow import CancelledPage, PageWorkflow

log = logging.getLogger("songngu")
KEY_REQUIRED = "Kết nối lại OpenAI để tiếp tục bản GPT-6 Luna."
CloudFactory = Callable[[str], ConnectableTranslationClient]
P = ParamSpec("P")
T = TypeVar("T")


class PdfExecutor:
    def __init__(self, pool: ThreadPoolExecutor) -> None:
        self.pool = pool

    async def run(self, fn: Callable[P, T], *args: P.args, **kwargs: P.kwargs) -> T:
        return await asyncio.get_running_loop().run_in_executor(self.pool, partial(fn, *args, **kwargs))

    async def extract(self, folder: Path, number: int) -> list[PdfBlock]:
        return await self.run(pages.extract, folder, number)

    async def assess(self, folder: Path, number: int, record: PageDraft) -> PageRecord:
        return await self.run(pages.assess, folder, number, record)

    def headings(self, record: PageRecord) -> list[Section]:
        return pages.inferred_headings(record["blocks"], record["vi"])


class Runtime:
    def __init__(self, settings: Settings, offline: TranslationProvider, cloud_factory: CloudFactory) -> None:
        self.settings = settings
        self.library = BookLibrary(settings.data)
        self.offline = offline
        self.cloud_factory = cloud_factory
        self.client: ConnectableTranslationClient | None = None
        self.key_error = ""
        self.key_lock = asyncio.Lock()
        self.wake = asyncio.Event()
        self.preferred: str | None = None
        self.working: tuple[str, int] | None = None
        self.exports: set[str] = set()
        self.edits: set[tuple[str, int]] = set()
        self.last_seen = time.monotonic()
        self.pdf = PdfExecutor(ThreadPoolExecutor(1, "PDF"))
        self.model_pool = ThreadPoolExecutor(1, "EN-VI")
        self.workflow = PageWorkflow(self.pdf, self._run_translation)

    @asynccontextmanager
    async def serve(self) -> AsyncIterator[None]:
        task: asyncio.Task[None] | None = None
        try:
            try:
                saved = key_vault.load_key(self.settings.key_path)
                if saved:
                    self.client = self.cloud_factory(saved)
                del saved
            except (key_vault.VaultError, LunaError) as exc:
                self.key_error = str(exc)
            for book in self.library.load():
                if book.cloud and len(book.done) < book.count and self.client is None:
                    self._suspend(book, self.key_error or KEY_REQUIRED)
            task = asyncio.create_task(self._work())
            yield
        finally:
            self.client = None
            try:
                if task is not None:
                    task.cancel()
                    with suppress(asyncio.CancelledError):
                        await task
            finally:
                self.model_pool.shutdown(wait=True, cancel_futures=True)
                self.pdf.pool.shutdown(wait=True, cancel_futures=True)

    def busy(self) -> bool:
        return bool(
            self.working
            or self.exports
            or self.edits
            or self.library.removing
            or any(book.pending(self.client is not None) for book in self.library.books.values())
        )

    def active_page(self, book: Book) -> int:
        return self.working[1] if self.working and self.working[0] == book.id else 0

    def details(self, book: Book) -> dict[str, object]:
        return {
            **book.summary(self.active_page(book)),
            "state": book.meta.get("state", {}),
            "toc": book.outline(),
        }

    def select(self, book: Book) -> None:
        book.meta["modified"] = time.time()
        book.save()
        self.preferred = book.id
        self.wake.set()

    async def remove(self, book: Book) -> None:
        self.library.removing.add(book.id)
        del self.library.books[book.id]
        deletion = asyncio.create_task(self.pdf.run(lambda: shutil.rmtree(book.folder)))
        try:
            try:
                await asyncio.shield(deletion)
            except asyncio.CancelledError:
                await deletion
                raise
        except OSError:
            self.library.books[book.id] = book
            raise
        finally:
            self.library.removing.discard(book.id)

    async def _run_translation(
        self,
        provider: TranslationProvider,
        blocks: Sequence[TextBlock],
        terms: Glossary,
        context: TranslationContext,
        on_stage: StageCallback,
    ) -> list[str]:
        run = partial(provider.translate, blocks, terms, context=context, on_stage=on_stage)
        return await asyncio.get_running_loop().run_in_executor(self.model_pool, run)

    def suspend_jobs(self, message: str) -> None:
        for book in self.library.books.values():
            if book.cloud and len(book.done) < book.count:
                self._suspend(book, message)

    def _suspend(self, book: Book, message: str) -> None:
        try:
            book.suspend(message)
        except OSError:
            log.warning("Cannot persist suspended library entry")

    async def connect(self, key: str, *, remember: bool) -> None:
        new = self.cloud_factory(key)
        await asyncio.to_thread(new.check)
        if remember:
            key_vault.save_key(self.settings.key_path, key)
        else:
            key_vault.clear_key(self.settings.key_path)
        if self.client is not None:
            self.suspend_jobs("Đã thay khóa. Chọn tiếp tục để dùng khóa mới.")
        self.client = new

    def disconnect(self) -> None:
        key_vault.clear_key(self.settings.key_path)
        self.client = None
        self.suspend_jobs(KEY_REQUIRED)

    async def _work(self) -> None:
        loop = asyncio.get_running_loop()
        while True:
            ordered = sorted(
                self.library.books.values(),
                key=lambda book: (book.id == self.preferred, book.meta.get("modified", 0)),
                reverse=True,
            )
            book = next((book for book in ordered if book.pending(self.client is not None)), None)
            if book is None:
                self.wake.clear()
                await self.wake.wait()
                continue
            number = book.next_page()
            active = self.client
            self.working = book.id, number

            def is_current(current_book: Book = book) -> bool:
                return self.library.books.get(current_book.id) is current_book

            def set_phase(name: str, current_book: Book = book, page: int = number) -> None:
                if (
                    self.working == (current_book.id, page)
                    and self.library.books.get(current_book.id) is current_book
                ):
                    current_book.phase = name

            def stage(
                name: str, current_book: Book = book, session: ConnectableTranslationClient | None = active
            ) -> None:
                if current_book.cloud and (
                    session is None
                    or session is not self.client
                    or current_book.paused
                    or self.library.books.get(current_book.id) is not current_book
                ):
                    raise CancelledPage()
                loop.call_soon_threadsafe(set_phase, name)

            try:
                provider: TranslationProvider = self.offline
                if book.cloud:
                    if active is None:
                        raise CancelledPage()
                    provider = OpenAITranslation(active)
                terms = get_json(self.settings.data / "terms.json", Glossary())
                await self.workflow.translate_page(book, number, provider, terms, is_current, stage)
            except CancelledPage:
                pass
            except LunaError as exc:
                if active is self.client:
                    self._cloud_failure(book, exc)
            except Exception as exc:
                log.warning("Translation failed on page %d (%s)", number, type(exc).__name__)
                if is_current() and number not in book.done:
                    try:
                        book.fail_page(number)
                    except OSError:
                        log.warning("Cannot persist failed page %d", number)
            finally:
                self.working = None
                active = None
                book.phase = ""
                await asyncio.sleep(0.015)

    def _cloud_failure(self, book: Book, exc: LunaError) -> None:
        if exc.code in {"invalid_key", "access_denied", "model_unavailable"}:
            self.client = None
            self.key_error = str(exc)
        if exc.code in {"incomplete", "invalid_response", "refused", "bad_request"}:
            if self.library.books.get(book.id) is book:
                self._suspend(book, str(exc))
        else:
            self.suspend_jobs(str(exc))
