"""Exercise the reader over HTTP with a disposable library and the local model."""

from hashlib import sha256
from io import BytesIO
import time
from urllib.parse import quote

from fastapi.testclient import TestClient
from PIL import Image, ImageChops, ImageStat
import pymupdf as pdf
import pytest

from songngu import server


ORIGIN = "http://127.0.0.1"
WRITE = {"X-SongNgu": "1"}


@pytest.fixture(autouse=True)
def isolated_library(monkeypatch, tmp_path):
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(tmp_path)))


def test_local_requests_only():
    with TestClient(server.app, base_url=ORIGIN) as client:
        ping = client.get("/api/ping", headers={"Origin": ORIGIN})
        assert ping.json() == {"app": "SongNgu"}
        assert ping.headers["Cache-Control"] == "no-store"
        for headers in (
            {"Host": "example.com"},
            {"Host": "127.0.0.1:abc"},
            {"Origin": "http://127.0.0.1:9001"},
            {"Sec-Fetch-Site": "cross-site"},
        ):
            assert client.get("/api/books", headers=headers).status_code == 403
        assert client.post("/api/import", content=b"").status_code == 403
        assert client.get("/api/books").json() == []


def test_reject_invalid_pdf_and_clean_up(tmp_path, monkeypatch):
    with pdf.open() as protected:
        protected.new_page()
        locked = protected.tobytes(encryption=pdf.PDF_ENCRYPT_AES_256,
                                   owner_pw="test-owner", user_pw="test-reader")
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        for data in (b"", b"plain text", b"%PDF-1.7\ntruncated", locked):
            response = client.post("/api/import", content=data)
            assert response.status_code == 400
            assert response.json()["detail"]
        monkeypatch.setattr(client.app.state.runtime, "settings", server.Settings(tmp_path, max_pdf_bytes=5))
        assert client.post("/api/import", content=b"%PDF-1.7").status_code == 413
        assert client.get("/api/books").json() == []
        assert not list(tmp_path.iterdir())


def wait_for_book(client, url):
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        response = client.get(f"{url}/status?page=1")
        assert response.status_code == 200
        status = response.json()
        assert not status["errors"], status
        if status["done"] == status["pages"] and not status["active"]:
            assert status["ready"]
            return
        time.sleep(0.1)
    pytest.fail(f"Translation did not finish: {status}")


def render(client, url, lang):
    response = client.get(f"{url}/image/1/{lang}?width=612")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    with Image.open(BytesIO(response.content)) as image:
        assert image.size == (612, 792)
        return image.convert("RGB")


def assert_diagrams(image, reference):
    # The prism and overlapping color circles are vector paths, not PDF images.
    region = (42, 294, 570, 461)
    actual = image.crop(region)
    assert min(ImageStat.Stat(actual).stddev) > 40
    diff = ImageChops.difference(actual, reference.crop(region))
    assert max(ImageStat.Stat(diff).mean) < 1


def verify_export(client, url, lang, corrected, original, toc):
    response = client.get(f"{url}/export/{lang}")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    with pdf.open(stream=response.content, filetype="pdf") as doc:
        assert len(doc) == 3
        assert doc.get_toc() == toc
        left = 612 if lang == "both" else 0
        assert all(page.rect == pdf.Rect(0, 0, left + 612, 792) for page in doc)
        first = doc[0]
        if left:
            assert "MIXING LIGHT" in first.get_text(clip=pdf.Rect(0, 0, left, 792))
        vietnamese = pdf.Rect(left, 0, left + 612, 792)
        text = " ".join(first.get_text(clip=vietnamese).split())
        assert corrected in text
        assert "MIXING LIGHT" not in text
        pix = first.get_pixmap(clip=vietnamese)
        assert_diagrams(Image.frombytes("RGB", (pix.width, pix.height), pix.samples), original)


@pytest.mark.parametrize(
    ("filename", "passages"),
    [
        ("sample.pdf", [
            "A glass prism can separate this light into a band of colors.",
            "Red light has a longer wavelength than blue light.",
            "Both squares are exactly the same shade of gray.",
        ]),
        ("docs/samples/market-days.pdf", [
            "The vendor did not record any costs.",
        ]),
    ],
)
def test_demo_documents_offline(filename, passages):
    """Check source anchors, real translations and bilingual exports, without a cloud key."""
    data = (server.ROOT / filename).read_bytes()
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        upload = client.post("/api/import", content=data, headers={"X-Name": filename.split("/")[-1]})
        assert upload.status_code == 200
        book = upload.json()
        assert book["engine"] == "offline" and book["pages"] == len(passages)
        url = f"/api/books/{book['id']}"
        wait_for_book(client, url)
        for number, passage in enumerate(passages, start=1):
            page = client.get(f"{url}/page/{number}").json()
            index = next(i for i, text in enumerate(page["en"]) if passage in " ".join(text.split()))
            assert page["vi"][index].strip() and page["vi"][index] != page["en"][index]
        result = client.get(f"{url}/export/both")
        assert result.status_code == 200
        with pdf.open(stream=result.content, filetype="pdf") as output:
            assert len(output) == len(passages)
            assert output.metadata["creator"] == "Lexora"
            for sheet, passage in zip(output, passages, strict=True):
                assert passage in " ".join(sheet.get_text().split())


def test_embedded_raster_survives_export():
    # The sample book tests vectors. A separate image verifies the raster path.
    samples = (bytes([206, 71, 65]) * 25 + bytes([7, 68, 112]) * 25) * 20
    with pdf.open() as source:
        sheet = source.new_page(width=300, height=200)
        sheet.insert_text((30, 50), "CHAPTER 2", fontsize=18)
        picture = pdf.Pixmap(pdf.csRGB, 50, 20, samples, False)
        sheet.insert_image(pdf.Rect(25, 75, 275, 175), pixmap=picture)
        data = source.tobytes()
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        book = client.post("/api/import", content=data).json()
        url = f"/api/books/{book['id']}"
        wait_for_book(client, url)
        for lang, count in (("vi", 1), ("both", 2)):
            response = client.get(f"{url}/export/{lang}")
            assert response.status_code == 200
            with pdf.open(stream=response.content, filetype="pdf") as result:
                assert len(result[0].get_image_info()) == count
                pix = result[0].get_pixmap()
                for n in range(count):
                    assert pix.pixel(90 + 300 * n, 125) == (206, 71, 65)
                    assert pix.pixel(210 + 300 * n, 125) == (7, 68, 112)


def test_export_mixed_document_with_new_font_resources():
    with pdf.open() as doc, pdf.open() as scan:
        # A font added on page 2 must be available on the second PDF graft.
        doc.new_page(width=400, height=400).insert_text((30, 80), "CHAPTER 1", fontname="tibo")
        image = scan.new_page(width=400, height=400)
        image.insert_text((40, 70), "CHAPTER 2", fontsize=24)
        page = doc.new_page(width=400, height=400)
        page.insert_image(page.rect, pixmap=image.get_pixmap(dpi=150))
        source = doc.tobytes()
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        key = client.post("/api/import", content=source).json()["id"]
        url = f"/api/books/{key}"
        wait_for_book(client, url)
        assert client.get(f"{url}/page/2").json()["ocr"]
        for mode in ("vi", "both"):
            result = client.get(f"{url}/export/{mode}")
            assert result.status_code == 200
            with pdf.open(stream=result.content, filetype="pdf") as exported:
                assert len(exported) == 2
                assert "CHƯƠNG 2" in exported[1].get_text()


def test_import_translate_edit_reopen_export(tmp_path):
    data = (server.ROOT / "sample.pdf").read_bytes()
    key = sha256(data).hexdigest()
    url = f"/api/books/{key}"
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        upload = client.post("/api/import", content=data, headers={"X-Name": quote("Ánh sáng.pdf")})
        assert upload.status_code == 200
        book = upload.json()
        assert book["id"] == key
        assert book["pages"] == 3 and not book["sample"]
        assert book["title"] == "Ánh sáng"
        assert client.get(f"{url}/status?page=4").status_code == 404
        original = render(client, url, "en")
        wait_for_book(client, url)
        translated = render(client, url, "vi")
        assert_diagrams(translated, original)
        assert ImageChops.difference(original, translated).getbbox()
        page = client.get(f"{url}/page/1").json()
        assert not page["ocr"]
        assert len(page["boxes"]) == len(page["vi"]) == len(page["en"])
        assert all(0 <= n <= 1 for box in page["boxes"] for n in box)
        assert "CHƯƠNG 1" in page["vi"]
        body = next(i for i, text in enumerate(page["en"]) if text.startswith("Sunlight looks"))
        assert "ánh sáng" in page["vi"][body].lower()

        index = page["en"].index("MIXING LIGHT")
        corrected = "PHỐI MÀU ÁNH SÁNG"
        change = {"index": index, "version": page["version"], "translation": corrected}
        update = client.post(f"{url}/page/1/edit", json=change)
        assert update.status_code == 200
        assert update.json()["vi"][index] == corrected
        assert index in update.json()["edited"]
        assert client.post(f"{url}/page/1/edit", json=change).status_code == 409
        state = {"page": 2, "state": {"bookmarks": [1], "notes": [{"text": "Đọc kỹ"}]}}
        assert client.post(f"{url}/state", json=state).status_code == 200

    # Start a fresh lifespan against only the temporary files.
    with TestClient(server.app, base_url=ORIGIN, headers=WRITE) as client:
        saved = client.post(f"{url}/open").json()
        assert saved["state"] == state["state"] and saved["page"] == 2
        assert saved["done"] == 3 and saved["toc_count"] == 3
        assert client.get(f"{url}/page/1").json()["vi"][index] == corrected
        assert client.post("/api/import", content=data).json()["id"] == key
        assert len(client.get("/api/books").json()) == 1
        for lang in ("vi", "both"):
            verify_export(client, url, lang, corrected, original, saved["toc"])
        with pdf.open(stream=client.get(f"{url}/export/vi?page=2").content, filetype="pdf") as single:
            assert len(single) == 1 and single[0].get_text()
        assert (tmp_path / key / "source.pdf").read_bytes() == data
        assert client.post(f"{url}/remove").status_code == 200
        assert client.get("/api/books").json() == []
        assert not list(tmp_path.iterdir())
