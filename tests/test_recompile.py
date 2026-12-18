"""Recompile synthetic PDFs in an isolated library with no external requests."""
import pytest

from songngu.translation.openai_luna import MODEL
from test_medical_pipeline import Synthetic, app, connect, make_pdf, setup, wait_paused
from test_server import wait_for_book


def new_book(http):
    result = http.post("/api/import", content=make_pdf())
    result.raise_for_status()
    base = "/api/books/" + result.json()["id"]
    wait_for_book(http, base)
    return base


def page(http, base, number):
    result = http.get(f"{base}/page/{number}")
    result.raise_for_status()
    return result.json()


def correct(http, base, number, vi):
    version = page(http, base, number)["version"]
    result = http.post(f"{base}/page/{number}/edit", json={
        "index": 0, "version": version, "translation": vi,
    })
    result.raise_for_status()
    return result.json()


def test_recompile_one_page_preserves_other_page_review_and_reader_state(setup, monkeypatch):
    # Leave a genuine quantity warning on page 2 so clearing its review would be visible.
    monkeypatch.setattr(Synthetic, "results", {
        **Synthetic.results, "The sample volume was 5 mL.": "Thể tích mẫu là 50 mL.",
    })
    with app() as http:
        connect(http)
        base = new_book(http)
        before = correct(http, base, 1, "Tiêu đề đã hiệu đính")
        untouched = page(http, base, 2)
        state = {"page": 2, "state": {"notes": {"1": "Đọc kỹ"}, "bookmarks": [2],
                                      "highlights": ["1-0"], "mode": "both", "offset": -1}}
        http.post(base + "/state", json=state).raise_for_status()
        meta = http.post(base + "/open").json()
        assert meta["review"]["2"] == [0]
        Synthetic.calls.clear()
        http.post(base + "/refresh", json={"page": 1}).raise_for_status()
        wait_for_book(http, base)
        assert page(http, base, 2) == untouched
        first = page(http, base, 1)
        assert first["version"] == before["version"] + 1
        assert first["vi"][0] == "Tiêu đề đã hiệu đính"
        assert first["edited"] == [0]
        assert {it["en"] for call in Synthetic.calls for it in call["items"]} == {before["en"][1]}
        after = http.post(base + "/open").json()
        for key in ("id", "engine", "page", "pages", "state", "review", "toc"):
            assert after[key] == meta[key]
        assert after["engine"] == MODEL
        assert after["state"] == state["state"] and after["page"] == 2


@pytest.mark.parametrize("kwargs", [{}, {"json": {}}, {"json": {"page": None}}])
def test_recompile_whole_book_preserves_edits_by_default(setup, kwargs):
    with app() as http:
        connect(http)
        base = new_book(http)
        first = correct(http, base, 1, "Đã sửa tiêu đề")
        second = page(http, base, 2)
        http.post(base + "/refresh", **kwargs).raise_for_status()
        wait_for_book(http, base)
        for number, previous in enumerate((first, second), 1):
            current = page(http, base, number)
            assert current["version"] == previous["version"] + 1
            assert current["edited"] == previous["edited"]
            assert current["vi"] == previous["vi"]


def test_force_recompile_ignores_memory_for_selected_page_only(setup):
    with app() as http:
        connect(http)
        base = new_book(http)
        first = correct(http, base, 1, "Giữ nguyên tiêu đề này")
        second = correct(http, base, 2, "Sửa tay 5 mL.")
        Synthetic.calls.clear()
        http.post(base + "/refresh", json={"page": 2, "include_edited": True}).raise_for_status()
        wait_for_book(http, base)
        assert page(http, base, 1) == first
        new = page(http, base, 2)
        assert new["version"] == second["version"] + 1
        assert new["vi"] == ["Thể tích mẫu là 5 mL."]
        assert not new["edited"]
        assert second["en"][0] in {it["en"] for call in Synthetic.calls for it in call["items"]}
        assert "Giữ nguyên tiêu đề này" not in str(Synthetic.calls)


def test_offline_book_stays_offline_when_key_connected(setup):
    with app() as http:
        base = new_book(http)
        old = correct(http, base, 1, "Đã hiệu đính")
        other = page(http, base, 2)
        connect(http)
        http.post("/api/terms", json={"en": "Kidney function", "vi": "Chức năng thận"}).raise_for_status()
        http.post(base + "/refresh", json={"page": 1, "include_edited": True}).raise_for_status()
        wait_for_book(http, base)
        assert not Synthetic.calls
        assert http.post(base + "/open").json()["engine"] == "offline"
        first = page(http, base, 1)
        assert first["version"] == old["version"] + 1
        assert first["vi"][0] == "Chức năng thận" and not first["edited"]
        assert page(http, base, 2) == other


def test_invalid_refresh_does_not_trigger_any_work(setup):
    with app() as http:
        connect(http)
        base = new_book(http)
        first, second = page(http, base, 1), page(http, base, 2)
        Synthetic.calls.clear()
        for number in (-1, 0, 3):
            assert http.post(base + "/refresh", json={"page": number}).status_code == 404
        assert page(http, base, 1) == first
        assert page(http, base, 2) == second
        assert not Synthetic.calls


def test_api_failure_keeps_previous_page_and_manual_changes_on_disk(setup):
    with app() as http:
        connect(http)
        base = new_book(http)
        correct(http, base, 1, "Bản đã duyệt")
        folder = setup / base.rsplit("/", 1)[1]
        files = [folder / name for name in ("1.json", "2.json", "memory.json")]
        before = [file.read_bytes() for file in files]
        Synthetic.error = "quota"
        http.post(base + "/refresh", json={"page": 1, "include_edited": True}).raise_for_status()
        wait_paused(http, base)
        assert [file.read_bytes() for file in files] == before
    with app() as http:
        assert [file.read_bytes() for file in files] == before
        assert http.post(base + "/refresh", json={"page": 1}).status_code == 403
