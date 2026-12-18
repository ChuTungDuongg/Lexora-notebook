"""Move a selected library between isolated profiles without an external request."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

import pymupdf as pdf
import pytest

from songngu import server
from test_medical_pipeline import Synthetic, app, connect, make_pdf, setup, wait_paused
from test_server import wait_for_book


@pytest.fixture
def destination(tmp_path_factory):
    # Keep the staged copy and 64-character book IDs below Windows path limits.
    return tmp_path_factory.mktemp("recv")


def add(http, pdf, title):
    response = http.post("/api/import", content=pdf, headers={"X-Name": title + ".pdf"})
    response.raise_for_status()
    key = response.json()["id"]
    wait_for_book(http, "/api/books/" + key)
    return key


def backup(http, *ids):
    response = http.post("/api/backups/export", json={"ids": list(ids)})
    response.raise_for_status()
    assert response.headers["content-type"].startswith("application/zip")
    assert ".zip" in response.headers["content-disposition"]
    return response.content


def restore(http, archive):
    return http.post("/api/backups/import", content=archive, headers={"Content-Type": "application/zip"})


def edit(http, key, title):
    url = f"/api/books/{key}/page/1"
    old = http.get(url).json()
    result = http.post(url + "/edit", json={"version": old["version"], "index": 0, "translation": title})
    result.raise_for_status()
    return result.json()


def test_move_selected_cloud_and_offline_copies_with_reader_state(setup, destination, monkeypatch):
    data = make_pdf()
    state = {"page": 2, "state": {"notes": {"2": "Đọc lại mục này"}, "bookmarks": [2],
                                  "highlights": ["1-0"], "mode": "both", "offset": -1, "zoom": 125}}
    with app() as http:
        offline = add(http, data, "Manual")
        connect(http)
        cloud = http.post(f"/api/books/{offline}/luna").json()["id"]
        wait_for_book(http, "/api/books/" + cloud)
        ignored = add(http, data + b"\n", "private-unselected")
        assert len({offline, cloud, ignored}) == 3
        base = "/api/books/" + cloud
        http.post(base + "/organize", json={"title": "Sổ tay thận học", "pinned": True}).raise_for_status()
        http.post(base + "/state", json=state).raise_for_status()
        corrected = edit(http, cloud, "Tiêu đề đã hiệu đính")
        before = http.post(base + "/open").json()
        memory = json.loads((setup / cloud / "memory.json").read_bytes())
        # Sentinels must never enter an export, even under selected folders.
        (setup / ".openai.dpapi").write_bytes(b"private-test-credential")
        (setup / "terms.json").write_text('{"private-unselected-term":"private-term"}')
        (setup / offline / "unused.log").write_text("private-test-log")
        (setup / cloud / "private.part").write_text("private-work-in-progress")
        http.app.state.runtime.library.books[cloud].meta["problem"] = "private-session-error"
        http.app.state.runtime.library.books[cloud].meta["state"]["unknownSetting"] = "private-unknown-value"
        http.app.state.runtime.library.books[cloud].save()
        Synthetic.calls.clear()
        archive = backup(http, offline, cloud)
        with ZipFile(BytesIO(archive)) as saved:
            assert saved.testzip() is None
            names = set(saved.namelist())
            manifest = json.loads(saved.read("manifest.json"))
            assert manifest["format"] == "SongNgu" and manifest["version"] == 1
            assert set(manifest["books"]) == {offline, cloud}
            assert manifest["files"] == {name: sha256(saved.read(name)).hexdigest()
                                         for name in names - {"manifest.json"}}
            for key in (offline, cloud):
                assert saved.read(f"books/{key}/source.pdf") == data
                for name in ("book.json", "1.json", "2.json"):
                    assert f"books/{key}/{name}" in names
            assert json.loads(saved.read(f"books/{cloud}/memory.json")) == memory
            assert all(ignored not in name and not name.endswith(
                (".dpapi", "terms.json", ".log", ".part")) for name in names)
            assert all(b"private-" not in saved.read(name) for name in names)

    monkeypatch.setattr(server, "app", server.create_app(server.Settings(destination), cloud_factory=Synthetic))
    with app() as http:
        assert http.get("/api/books").json() == []
        result = restore(http, archive)
        result.raise_for_status()
        assert result.json() == {"imported": 2, "skipped": 0, "paused": 0}
        assert {item["id"] for item in http.get("/api/books").json()} == {offline, cloud}
        assert not http.get("/api/openai").json()["connected"]
        assert not (destination / ".openai.dpapi").exists() and not (destination / "terms.json").exists()
        assert http.get(base + "/page/1").json()["vi"] == corrected["vi"]
        assert http.get(base + "/page/1").json()["edited"] == [0]
        assert json.loads((destination / cloud / "memory.json").read_bytes()) == memory

    with app() as http:
        after = http.post(base + "/open").json()
        for field in ("title", "pinned", "page", "state", "engine", "toc", "pages", "done"):
            assert after[field] == before[field]
        assert http.get(base + "/export/both").content.startswith(b"%PDF")
        assert http.get(f"/api/books/{offline}/image/1/vi").headers["content-type"] == "image/png"
        connect(http)
        new = edit(http, cloud, "Bản mới trên máy nhận")
        http.post(f"/api/books/{offline}/remove").raise_for_status()
        assert restore(http, archive).json() == {"imported": 1, "skipped": 1, "paused": 0}
        assert restore(http, archive).json() == {"imported": 0, "skipped": 2, "paused": 0}
        assert http.get(base + "/page/1").json() == new
        assert not Synthetic.calls


def test_pdf_without_outline_preserves_inferred_headings(setup, destination, monkeypatch):
    text = "This sample paragraph provides a normal body font for identifying larger headings on the same page."
    with pdf.open() as doc:
        page = doc.new_page()
        page.insert_text((50, 75), "Kidney function", fontsize=20)
        page.insert_text((50, 135), text, fontsize=10)
        data = doc.tobytes()
    monkeypatch.setitem(Synthetic.results, text, "Đoạn văn mẫu giúp nhận diện các đề mục lớn hơn trên cùng một trang.")
    with app() as http:
        connect(http)
        key = add(http, data, "No outline")
        meta = json.loads((setup / key / "book.json").read_bytes())
        assert meta["toc"] == [] and meta["sections"] == {"1": [[1, "Chức năng thận"]]}
        archive = backup(http, key)
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(destination), cloud_factory=Synthetic))
    with app() as http:
        restore(http, archive).raise_for_status()
        assert http.post(f"/api/books/{key}/open").json()["toc"] == [[1, "Chức năng thận", 1]]


def test_paused_refresh_stays_paused_on_connected_machine(setup, destination, monkeypatch):
    with app() as http:
        connect(http)
        key = add(http, make_pdf(), "Paused")
        base = "/api/books/" + key
        previous = http.get(base + "/page/2").json()
        Synthetic.error = "quota"
        http.post(base + "/refresh", json={"page": 2}).raise_for_status()
        assert wait_paused(http, base)["rebuilding"] == 1
        archive = backup(http, key)
    Synthetic.error = None
    Synthetic.calls.clear()
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(destination), cloud_factory=Synthetic))
    with app() as http:
        connect(http)
        restored = restore(http, archive)
        restored.raise_for_status()
        assert restored.json() == {"imported": 1, "skipped": 0, "paused": 1}
        status = http.get(base + "/status?page=2").json()
        assert status["paused"] and not status["active"] and status["previous"]
        assert http.get(base + "/page/2").json()["vi"] == previous["vi"]
        assert not Synthetic.calls
        http.post(base + "/resume").raise_for_status()
        wait_for_book(http, base)
        assert Synthetic.calls


def test_export_checks_selection_and_busy_books(setup, monkeypatch):
    with app() as http:
        connect(http)
        key = add(http, make_pdf(), "Busy")
        for ids in ([], ["missing"], [key, key], [key, "a" * 64]):
            response = http.post("/api/backups/export", json={"ids": ids})
            assert response.status_code in (400, 404, 422)
        monkeypatch.setattr(http.app.state.runtime, "working", (key, 1))
        assert http.post("/api/backups/export", json={"ids": [key]}).status_code == 409


def test_malformed_or_changed_archive_cannot_partially_restore_books(setup, destination, monkeypatch):
    with app() as http:
        connect(http)
        data = make_pdf()
        one = add(http, data, "One")
        two = add(http, data + b"\n", "Two")
        valid = backup(http, one, two)
    with ZipFile(BytesIO(valid)) as saved:
        entries = {name: saved.read(name) for name in saved.namelist()}

    def repack(extra, *, update_hashes=False):
        output = BytesIO()
        if update_hashes:
            manifest = json.loads(entries["manifest.json"])
            manifest["files"].update({k: sha256(v).hexdigest() for k, v in extra.items()})
            extra = {**extra, "manifest.json": json.dumps(manifest).encode()}
        with ZipFile(output, "w") as zipfile:
            for name, content in {**entries, **extra}.items():
                zipfile.writestr(name, content)
        return output.getvalue()

    page = f"books/{two}/2.json"
    modified = json.loads(entries[page])
    modified["vi"][0] = "Changed after export"
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(destination), cloud_factory=Synthetic))
    with app() as http:
        connect(http)
        third = add(http, data + b"\n\n", "Preserved")
        orig = (destination / third / "book.json").read_bytes()
        Synthetic.calls.clear()
        for archive in (
            b"invalid", valid[:50], repack({"manifest.json": b"{}"}),
            repack({page: json.dumps(modified).encode()}),
            repack({page: b"{}"}, update_hashes=True),
            repack({f"books/{two}/source.pdf": data}, update_hashes=True),
            repack({"../escaped.txt": b"reject"}, update_hashes=True),
            repack({".openai.dpapi": b"reject"}),
        ):
            result = restore(http, archive)
            assert result.status_code in (400, 422), result.text
            assert [b["id"] for b in http.get("/api/books").json()] == [third]
            assert (destination / third / "book.json").read_bytes() == orig
            assert set(destination.iterdir()) == {destination / third}

        # Simulate a failure after publishing the first book of a valid pair.
        rename = Path.rename

        def fail_second_move(src, dst):
            if dst == destination / two:
                assert (destination / one).is_dir()
                raise PermissionError("simulated locked destination")
            return rename(src, dst)

        with monkeypatch.context() as patch:
            patch.setattr(Path, "rename", fail_second_move)
            assert restore(http, valid).status_code == 507
        assert set(destination.iterdir()) == {destination / third}
        assert [b["id"] for b in http.get("/api/books").json()] == [third]
        assert restore(http, valid).json()["imported"] == 2
        assert not Synthetic.calls
