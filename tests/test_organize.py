"""Library metadata changes never reopen, retranslate or replace the source PDF."""
from urllib.parse import unquote

from test_medical_pipeline import Synthetic, app, connect, make_pdf, setup
from test_server import wait_for_book


def test_organize_persists_without_changing_order_or_reader_data(setup):
    with app() as http:
        connect(http)
        data = make_pdf()
        book = http.post("/api/import", content=data).json()
        base = "/api/books/" + book["id"]
        wait_for_book(http, base)
        assert book["pinned"] is False
        state = {"page": 2, "state": {"notes": {"2": "Đọc lại"}, "bookmarks": [1]}}
        http.post(base + "/state", json=state).raise_for_status()
        other = http.post("/api/import", content=data + b"\n").json()
        wait_for_book(http, "/api/books/" + other["id"])
        before = http.get("/api/books").json()
        assert [item["id"] for item in before] == [other["id"], book["id"]]
        pages = [(setup / book["id"] / f"{n}.json").read_bytes() for n in (1, 2)]
        Synthetic.calls.clear()
        response = http.post(base + "/organize", json={"pinned": True})
        assert response.json() == {**before[1], "pinned": True}
        title = "Khảo sát chức năng thận"
        result = http.post(base + "/organize", json={"title": "  " + title + "  "})
        expected = {**before[1], "title": title, "pinned": True}
        assert result.json() == expected
        assert http.get("/api/books").json() == [before[0], expected]
        assert (setup / book["id"] / "source.pdf").read_bytes() == data
        assert [(setup / book["id"] / f"{n}.json").read_bytes() for n in (1, 2)] == pages
        assert not Synthetic.calls
    with app() as http:
        assert http.get("/api/books").json() == [before[0], expected]
        response = http.post(base + "/organize", json={"pinned": False})
        assert response.json() == {**expected, "pinned": False}
        meta = http.post(base + "/open").json()
        assert meta["state"] == state["state"] and meta["page"] == 2
        download = http.get(base + "/export/both")
        download.raise_for_status()
        assert title + " - EN VI.pdf" in unquote(download.headers["Content-Disposition"])
        assert not Synthetic.calls


def test_invalid_organization_is_atomic(setup):
    with app() as http:
        connect(http)
        book = http.post("/api/import", content=make_pdf()).json()
        base = "/api/books/" + book["id"]
        wait_for_book(http, base)
        before = http.get("/api/books").json()
        for bad in ("", "  ", "A" * 221, "📖" * 111, "CON", "LPT9.pdf", "aux .pdf",
                    "../new", r"..\new", "A:B", 'title"', "Bad?", "file.", "first\nsecond"):
            result = http.post(base + "/organize", json={"title": bad, "pinned": True})
            assert result.status_code == 400 and result.json()["detail"]
        assert http.post(base + "/organize", json={}).status_code == 400
        assert http.post(base + "/organize", json={"pinned": "true"}).status_code == 422
        assert http.post(base + "/organize", json={"engine": "offline"}).status_code == 422
        assert http.post("/api/books/unknown/organize", json={"pinned": True}).status_code == 404
        assert http.get("/api/books").json() == before
        response = http.post(base + "/organize", json={"title": "A" * 220, "pinned": True})
        assert response.json() == {**before[0], "pinned": True, "title": "A" * 220}
