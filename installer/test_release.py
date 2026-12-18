"""Run with the development Python and a path to the built or installed SongNgu.exe."""
from __future__ import annotations

import argparse
from contextlib import closing
import hmac
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time

import pymupdf as pdf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from songngu.desktop_session import instance_proof, login_token
from installer.distribution import _check_gui


def isolated_env(profile):
    # Do not inherit a developer's API keys, Python paths, model paths or DLLs.
    env = {k: os.environ[k] for k in (
        "SystemRoot", "WINDIR", "SystemDrive", "COMSPEC", "ProgramFiles",
        "ProgramFiles(x86)", "ProgramW6432", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
    ) if k in os.environ}
    windows = Path(env["SystemRoot"])
    local = profile / "AppData/Local"
    roaming = profile / "AppData/Roaming"
    temp = local / "Temp"
    for folder in (temp, roaming):
        folder.mkdir(parents=True)
    env.update(
        PATH=os.pathsep.join([str(windows / "System32"), str(windows)]),
        USERPROFILE=str(profile), HOME=str(profile), HOMEDRIVE=profile.drive,
        HOMEPATH=str(profile)[len(profile.drive):], TEMP=str(temp), TMP=str(temp),
        LOCALAPPDATA=str(local), APPDATA=str(roaming),
        SONGNGU_DATA=str(profile / "Library"), SONGNGU_HEADLESS_TEST="1",
    )
    return env


def wait_for_server(proc, marker):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"Launcher exited before startup, code {proc.returncode}")
        try:
            match = re.fullmatch(r"(\d{4,5}) ([a-f0-9]{64})", marker.read_text("ascii"))
        except (FileNotFoundError, PermissionError):
            match = None
        if match:
            return int(match[1]), match[2]
        time.sleep(.15)
    raise TimeoutError("The packaged reader did not publish its private session marker")


def fixture_pdf():
    with pdf.open() as book, pdf.open() as scan:
        page = book.new_page(width=500, height=400)
        page.insert_text((24, 65), "CHAPTER 1", fontname="hebo", fontsize=19)
        page.insert_text((24, 120), "Sunlight looks white, but it contains many colors.", fontsize=12)
        original = scan.new_page(width=500, height=400)
        original.insert_text((40, 70), "CHAPTER 2", fontsize=24)
        page = book.new_page(width=500, height=400)
        page.insert_image(page.rect, pixmap=original.get_pixmap(dpi=150))
        return book.tobytes(deflate=True)


def exercise(port, secret, library):
    auth = {}

    def request(path, body=None, **headers):
        method = "POST" if body is not None else "GET"
        with closing(HTTPConnection("127.0.0.1", port, timeout=60)) as conn:
            conn.request(method, path, body, {**auth, **headers})
            with conn.getresponse() as response:
                if response.status != 200:
                    raise RuntimeError(f"{method} {path} returned HTTP {response.status}")
                return response.headers, response.read()

    def get(path):
        return json.loads(request(path)[1])

    challenge = secrets.token_hex(16)
    headers, html = request("/", **{"X-SongNgu-Challenge": challenge})
    if not hmac.compare_digest(headers.get("X-SongNgu-Instance", ""), instance_proof(secret, challenge)):
        raise RuntimeError("The loopback listener is not the isolated reader")
    assert "Thư viện PDF" in html.decode("utf-8")
    for asset, token in [("app.js", b"/api/"), ("style.css", b"{"), ("icons.svg", b"<svg")]:
        assert token in request("/" + asset)[1], asset

    headers, result = request("/api/session", json.dumps({"token": login_token(secret)}).encode(),
                              **{"Content-Type": "application/json", "X-SongNgu": "1"})
    auth.update({"Cookie": headers["Set-Cookie"].partition(";")[0],
                 "X-SongNgu": "1", "X-SongNgu-Session": json.loads(result)["writeToken"]})
    account = get("/api/openai")
    if account["connected"] or account["persistent"] or account["problem"] or get("/api/books"):
        raise RuntimeError("Expected an empty profile with offline translation only")
    print("PASS  GUI executable, private session, UI assets and empty offline library", flush=True)

    data = fixture_pdf()
    _, result = request("/api/import", data, **{
        "Content-Type": "application/pdf", "X-Name": "Smoke.pdf", "X-Engine": "offline",
    })
    book = json.loads(result)
    assert book["engine"] == "offline" and book["pages"] == 2
    assert (library / book["id"] / "source.pdf").read_bytes() == data
    base = "/api/books/" + book["id"]
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        status = get(base + "/status?page=1")
        if status["errors"] or status["paused"] or status["problem"]:
            raise RuntimeError(f"Offline job failed, completed {status['done']}/2, errors {status['errors']}")
        if status["done"] == 2 and not status["active"]:
            break
        time.sleep(.2)
    else:
        raise TimeoutError("Offline translation did not finish")

    for number in (1, 2):
        record = get(f"{base}/page/{number}")
        assert record["ocr"] == (number == 2)
        assert f"CHƯƠNG {number}" in record["vi"]
        if number == 1:
            assert any("ánh sáng" in s.lower() for s in record["vi"]), "Offline model translation missing"
        images = [request(f"{base}/image/{number}/{lang}?width=650")[1] for lang in ("en", "vi")]
        assert all(image.startswith(b"\x89PNG\r\n\x1a\n") for image in images) and images[0] != images[1]
    print("PASS  Native import, offline model, scanned page OCR and EN/VI previews", flush=True)

    for mode in ("both", "vi"):
        headers, exported = request(f"{base}/export/{mode}")
        assert headers.get_content_type() == "application/pdf"
        with pdf.open(stream=exported, filetype="pdf") as document:
            left = 500 if mode == "both" else 0
            assert len(document) == 2
            for number, page in enumerate(document, 1):
                assert page.rect.width == left + 500
                text = page.get_text(clip=pdf.Rect(left, 0, left + 500, 400))
                assert f"CHƯƠNG {number}" in text and "CHAPTER" not in text
            if left:
                assert "CHAPTER 1" in document[0].get_text(clip=pdf.Rect(0, 0, 500, 400))
    assert not (library / ".openai.dpapi").exists()
    print("PASS  Bilingual and Vietnamese exports, no user credential", flush=True)


def run(exe):
    if not __debug__:
        raise RuntimeError("Run the release test without Python optimization")
    exe = exe.resolve(strict=True)
    _check_gui(exe)
    with tempfile.TemporaryDirectory(prefix="SongNgu-release-") as work:
        profile = Path(work) / "Người dùng thử"
        env = isolated_env(profile)
        marker = Path(env["LOCALAPPDATA"]) / "SongNgu/desktop/instance.txt"
        proc = subprocess.Popen([str(exe)], cwd=profile, env=env,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            try:
                port, secret = wait_for_server(proc, marker)
            except RuntimeError:
                trace = Path(env["TEMP"]) / "launcher-error.txt"
                if trace.is_file():
                    print(trace.read_text("utf-8"), file=sys.stderr)
                raise
            exercise(port, secret, Path(env["SONGNGU_DATA"]))
        finally:
            # This is the one-directory bundle. Never look up processes by name.
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=15)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    run(parser.parse_args().exe)
