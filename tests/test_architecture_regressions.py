"""Exercise the app boundaries with disposable libraries and synthetic translation."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pymupdf
import pytest
from fastapi.testclient import TestClient
from test_server import ORIGIN, WRITE, wait_for_book

from songngu import runtime as app_runtime
from songngu import server
from songngu.books.catalog import Book
from songngu.books.storage import get_json, write_json
from songngu.translation.contracts import IncompleteTranslation
from songngu.translation.providers import OfflineTranslation
from songngu.translation.workflow import PageWorkflow


class SyntheticOffline:
    def translate(self, blocks, terms, *, context, on_stage):
        on_stage("draft")
        return ["Bản dịch thử" for _ in blocks]


@pytest.fixture
def document() -> bytes:
    with pymupdf.open() as book:
        book.new_page().insert_text((60, 80), "A sample paragraph for the isolated reader.")
        return book.tobytes()


def reader(path: Path, **options) -> TestClient:
    app = server.create_app(server.Settings(path), offline=SyntheticOffline())
    return TestClient(app, base_url=ORIGIN, headers=WRITE, **options)


def import_book(client: TestClient, document: bytes) -> str:
    response = client.post("/api/import", content=document)
    response.raise_for_status()
    key = response.json()["id"]
    wait_for_book(client, f"/api/books/{key}")
    return key


def test_two_readers_keep_independent_libraries_and_settings(tmp_path, document):
    with reader(tmp_path / "first") as first:
        key = import_book(first, document)
        with reader(tmp_path / "second") as second:
            assert second.get("/api/books").json() == []
            assert first.get(f"/api/books/{key}/status?page=1").json()["ready"]
            first.post("/api/terms", json={"en": "example", "vi": "ví dụ"}).raise_for_status()
            assert second.get("/api/terms").json()["custom"] == {}
        assert first.get(f"/api/books/{key}/export/vi").status_code == 200


def test_failed_temporary_pdf_allocation_releases_export_reservation(tmp_path, document, monkeypatch):
    def disk_full(*args, **kwargs):
        raise OSError("disk full")

    with reader(tmp_path, raise_server_exceptions=False) as client:
        key = import_book(client, document)
        with monkeypatch.context() as patch:
            patch.setattr(server.tempfile, "NamedTemporaryFile", disk_full)
            failure = client.get(f"/api/books/{key}/export/vi")
        assert failure.status_code == 500
        assert "disk full" not in failure.text
        retry = client.get(f"/api/books/{key}/export/vi")
        assert retry.status_code == 200
        assert retry.content.startswith(b"%PDF")


def test_import_cannot_publish_while_same_book_is_being_removed(tmp_path, document, monkeypatch):
    deleting = Event()
    proceed = Event()
    remove = app_runtime.shutil.rmtree

    def delayed_remove(path, *args, **kwargs):
        if Path(path) == folder:
            deleting.set()
            assert proceed.wait(10)
        return remove(path, *args, **kwargs)

    with reader(tmp_path) as client, ThreadPoolExecutor(1) as requests:
        key = import_book(client, document)
        folder = tmp_path / key
        monkeypatch.setattr(app_runtime.shutil, "rmtree", delayed_remove)
        removal = requests.submit(client.post, f"/api/books/{key}/remove")
        try:
            assert deleting.wait(10)
            assert client.post("/api/import", content=document).status_code == 409
            assert folder.joinpath("source.pdf").is_file()
        finally:
            proceed.set()
        assert removal.result(timeout=10).json() == {"ok": True}
        assert import_book(client, document) == key


def test_offline_adapter_is_lazy_and_rejects_incomplete_stage_results():
    calls = []

    class InvalidModel:
        def translate(self, texts, terms):
            calls.append((texts, terms))
            return [""]

    def load():
        calls.append("loaded")
        return InvalidModel()

    adapter = OfflineTranslation(load)
    stages = []
    assert adapter.translate([], {}, context={}, on_stage=stages.append) == []
    assert calls == []
    for _ in range(2):
        with pytest.raises(IncompleteTranslation):
            adapter.translate(
                [{"text": "Glossary"}], {"glossary": "từ điển"}, context={}, on_stage=stages.append
            )
    assert calls == [
        "loaded",
        (["Glossary"], {"glossary": "từ điển"}),
        (["Glossary"], {"glossary": "từ điển"}),
    ]
    assert stages == ["draft"] * 3


def test_page_workflow_preserves_manual_text_and_returns_to_pause(tmp_path):
    block = {"text": "A paragraph.", "bbox": [0, 0, 120, 20], "size": 11, "flags": 0, "angle": 0}
    manual = "Đã hiệu đính"
    write_json(tmp_path / "1.json", {"blocks": [block], "vi": [manual], "edited": [0], "version": 4})
    book = Book(tmp_path, {"title": "Example", "pages": 2, "toc": [], "paused": True})
    book.queue_refresh(1, replace_edits=False)
    assert book.pending(cloud_available=False)
    assert book.previous_available(1)

    class Pdf:
        async def extract(self, folder, number):
            return [block]

        async def assess(self, folder, number, draft):
            return {
                **draft,
                "version": draft["version"] + 1,
                "issues": [""],
                "boxes": [],
                "crop": [],
                "ocr": False,
            }

        def headings(self, record):
            return []

    async def unexpected_call(*args):
        pytest.fail("A preserved correction should not be sent to a model")

    workflow = PageWorkflow(Pdf(), unexpected_call)
    stages = []
    asyncio.run(workflow.translate_page(book, 1, SyntheticOffline(), {}, lambda: True, stages.append))

    saved = get_json(tmp_path / "1.json")
    assert saved["vi"] == [manual] and saved["edited"] == [0] and saved["version"] == 5
    assert stages == ["extract", "draft", "layout"]
    assert not book.pending(cloud_available=False)
    assert not book.previous_available(1)
    assert Book(tmp_path, book.meta).paused
