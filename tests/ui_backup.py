"""Run the library ZIP workflow in Edge with an isolated, disposable desktop profile."""
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import secrets
import socket
import sys
import tempfile
import threading
import time
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
import uvicorn

base = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(base), str(base / "tests")]
from songngu.desktop_session import DesktopSession, login_token
from test_medical_pipeline import Synthetic, make_pdf
from songngu import server


def exercise(view, archive):
    view.wait_for_selector(".shelfEmpty")
    titles = ["Thận học 1", "Tim mạch", "Thận học 2"]
    payload = make_pdf()
    ids = []
    for i, title in enumerate(titles):
        data = payload + b"\n" * i
        ids.append(sha256(data).hexdigest())
        with view.expect_file_chooser() as chooser:
            view.locator("#pickFile").click()
        chooser.value.set_files({"name": title + ".pdf", "mimeType": "application/pdf", "buffer": data})
        view.wait_for_function("id => doc?.id===id && lastStatus?.done===2", arg=ids[-1], timeout=60000)
        view.locator("#library").click()
        expect(view.locator(".bookRow")).to_have_count(i + 1)

    view.locator("#homeBackup").click()
    expect(view.locator("#backupExport")).to_be_disabled()
    search = view.locator("#backupSearch")
    search.fill("Thận")
    boxes = view.locator("#backupList input[type=checkbox]:visible")
    expect(boxes).to_have_count(2)
    view.locator("#backupAll").check()
    search.clear()
    expect(boxes).to_have_count(3)
    expect(view.locator(f'#backupList input[value="{ids[1]}"]')).not_to_be_checked()
    expect(view.locator("#backupList input:checked")).to_have_count(2)
    expect(view.locator("#backupCount")).to_contain_text("2 / 3")
    for width, height in [(390, 844), (1024, 768)]:
        view.set_viewport_size({"width": width, "height": height})
        expect(view.locator("#backupExport")).to_be_visible()
        assert view.locator("#popup").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
    with view.expect_download() as download:
        view.locator("#backupExport").click()
    assert download.value.suggested_filename.lower().endswith(".zip")
    download.value.save_as(archive)
    with ZipFile(archive) as saved:
        assert set(json.loads(saved.read("manifest.json"))["books"]) == {ids[0], ids[2]}
    view.locator("#dismiss").click()

    # Only the disposable profile exists on this server.
    for remaining in (2, 1, 0):
        view.locator(".moreBook").first.click()
        view.get_by_text("Xóa khỏi thư viện", exact=True).click()
        view.get_by_text("Xóa tài liệu", exact=True).click()
        expect(view.locator(".bookRow")).to_have_count(remaining)
    view.wait_for_selector(".shelfEmpty")
    for attempt in range(2):
        view.locator("#homeBackup").click()
        if attempt:
            view.locator("#restoreTab").click()
        expect(view.locator("#backupChoose")).to_be_visible()
        with view.expect_file_chooser() as chooser:
            view.locator("#backupChoose").click()
        chooser.value.set_files(archive)
        view.locator("#backupImport").click()
        expect(view.locator("#backupResult h2")).to_contain_text(f"{0 if attempt else 2} tài liệu")
        expect(view.locator("#backupResult p")).to_contain_text(f"{2 if attempt else 0} tài liệu trùng")
        view.locator("#backupDone").click()
        expect(view.locator(".bookRow")).to_have_count(2)
        assert sorted(view.locator(".bookName").evaluate_all("rows => rows.map(row => row.title)")) == titles[::2]
    view.locator(".bookName").first.click()
    view.wait_for_selector("#vi .paper:visible")
    assert not Synthetic.calls


def main():
    with tempfile.TemporaryDirectory() as temp, closing(socket.socket()) as sock:
        reader = server.create_app(server.Settings(Path(temp) / "private"), cloud_factory=Synthetic)
        secret = secrets.token_hex(32)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        reader.add_middleware(DesktopSession, port=port, secret=secret)
        instance = uvicorn.Server(uvicorn.Config(reader, host="127.0.0.1", port=port,
                                                log_level="error", access_log=False))
        worker = threading.Thread(target=instance.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            for _ in range(100):
                if instance.started:
                    break
                time.sleep(.05)
            assert instance.started
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="msedge", headless=True)
                view = browser.new_page(viewport={"width": 1440, "height": 900})
                failures = []
                view.on("pageerror", lambda error: failures.append(str(error)))
                view.set_default_timeout(20000)
                view.goto(f"http://127.0.0.1:{port}/#session={login_token(secret)}")
                exercise(view, Path(temp) / "books.zip")
                assert not failures, failures
                browser.close()
        finally:
            instance.should_exit = True
            worker.join(15)
    print("ZIP library UI passed")


if __name__ == "__main__":
    main()
