"""Exercise a supported reinstall with an isolated installation and library."""
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from installer.test_release import exercise, isolated_env, wait_for_server
from songngu.desktop_session import instance_proof, login_token


TITLE = "Sách thử cài lại"
EDIT = "CHƯƠNG THỨ NHẤT"
STATE = {"notes": {"1": "Ghi chú thử"}, "bookmarks": [2], "highlights": ["1-0"]}


def session(port, secret):
    auth = {"X-SongNgu": "1"}

    def request(path, body=None, **headers):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        elif isinstance(body, bytes):
            headers["Content-Type"] = "application/zip"
        method = "GET" if body is None else "POST"
        with closing(HTTPConnection("127.0.0.1", port, timeout=60)) as conn:
            conn.request(method, path, body, {**auth, **headers})
            with conn.getresponse() as response:
                if response.status != 200:
                    raise RuntimeError(f"{method} {path} returned HTTP {response.status}")
                return response.headers, response.read()

    challenge = secrets.token_hex(16)
    headers, _ = request("/", **{"X-SongNgu-Challenge": challenge})
    if not secrets.compare_digest(headers.get("X-SongNgu-Instance", ""), instance_proof(secret, challenge)):
        raise RuntimeError("The loopback listener is not the isolated reader")
    headers, data = request("/api/session", {"token": login_token(secret)})
    auth.update({"Cookie": headers["Set-Cookie"].partition(";")[0],
                 "X-SongNgu-Session": json.loads(data)["writeToken"]})

    def api(path, body=None):
        headers, data = request("/api" + path, body)
        return json.loads(data) if headers.get_content_type() == "application/json" else data

    account = api("/openai")
    assert not (account["connected"] or account["persistent"] or account["problem"])
    return api


@contextmanager
def reader(exe, env, *, seed=False):
    local = Path(env["LOCALAPPDATA"]) / "SongNgu"
    marker = local / "desktop/instance.txt"
    marker.unlink(missing_ok=True)
    proc = subprocess.Popen([str(exe)], cwd=env["USERPROFILE"], env=env,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        port, secret = wait_for_server(proc, marker)
        if seed:
            exercise(port, secret, local / "library")
        yield session(port, secret)
    finally:
        # Only the specific headless child created for this temporary profile.
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=15)


def check_book(api, key):
    [book] = api("/books")
    assert book["id"] == key and book["pinned"] and book["title"] == TITLE
    assert book["engine"] == "offline" and book["done"] == 2 and not book["errors"] and not book["active"]
    base = "/books/" + key
    doc = api(base + "/open", {})
    assert doc["page"] == 2 and doc["state"] == STATE
    first = api(base + "/page/1")
    assert first["vi"][0] == EDIT and 0 in first["edited"]
    assert "CHƯƠNG 2" in api(base + "/page/2")["vi"]
    assert api(base + "/export/both").startswith(b"%PDF-")


def run(exe, setup, work):
    if not __debug__ or exe.parent.parent != ROOT / "tmp/release" or exe.name != "SongNgu.exe":
        raise RuntimeError("Expected the temporary installation created by Test-Wizard.ps1")
    env = isolated_env(work / "Bạn đọc")
    del env["SONGNGU_DATA"]  # Exercise both releases' default per-user library location.
    library = Path(env["LOCALAPPDATA"]) / "SongNgu/library"
    stamp = exe.parent / "SongNgu.version"
    version = stamp.read_bytes()
    assert version.strip() == b"1.2.0"

    def install(path, *, refuse=False):
        log = work / "setup.log"
        args = [str(setup), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-",
                "/NOICONS", "/ISOLATEDTEST=1", f"/DIR={path}", f"/LOG={log}"]
        # The prior executable can remain locked briefly after the test process exits.
        deadline = time.monotonic() + 60
        while True:
            log.unlink(missing_ok=True)
            result = subprocess.run(args, cwd=work, env=env, timeout=600,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            # Inno returns 7 when PrepareToInstall refuses the target.
            if result.returncode == (7 if refuse else 0):
                return
            details = log.read_text(encoding="utf-8-sig", errors="replace") if log.is_file() else ""
            locked = result.returncode == 7 and "tệp ứng dụng đang bị khóa" in details
            if refuse or not locked or time.monotonic() >= deadline:
                tail = "\n".join(details.splitlines()[-12:])
                raise RuntimeError(f"Unexpected setup exit code {result.returncode}, target {path}\n{tail}")
            time.sleep(2)

    try:
        stamp.unlink()
        install(exe.parent, refuse=True)
        assert not stamp.exists()
        for unsupported in (b"1.1.0", b"99.0.0"):
            stamp.write_bytes(unsupported)
            install(exe.parent, refuse=True)
            assert stamp.read_bytes() == unsupported
    finally:
        stamp.write_bytes(version)
    print("PASS  Refused unversioned, pre-1.2 and newer installations", flush=True)

    other = work / "Thư mục khác"
    other.mkdir()
    foreign = other / "SongNgu.exe"
    foreign.write_bytes(b"unrelated file")
    install(other, refuse=True)
    assert foreign.read_bytes() == b"unrelated file" and list(other.iterdir()) == [foreign]
    install(exe.parent / "_internal" / "nested", refuse=True)
    assert not (exe.parent / "_internal" / "nested").exists()

    with reader(exe, env, seed=True) as api:
        [book] = api("/books")
        key = book["id"]
        base = "/books/" + key
        api(base + "/organize", {"title": TITLE, "pinned": True})
        api(base + "/state", {"page": 2, "state": STATE})
        api(base + "/page/1/edit", {"index": 0, "translation": EDIT,
                                    "version": api(base + "/page/1")["version"]})
        api("/terms", {"en": "sunlight", "vi": "ánh nắng"})
        install(exe.parent, refuse=True)
        assert stamp.read_bytes() == version
        check_book(api, key)
    print("PASS  Refused unrelated and nested folders and a running app without closing it", flush=True)

    before = {p: p.read_bytes() for p in library.rglob("*") if p.is_file()}
    assert library / key / "source.pdf" in before and library / key / "memory.json" in before
    install(exe.parent)
    assert stamp.read_text("ascii").strip() == "1.2.0"
    assert before == {p: p.read_bytes() for p in library.rglob("*") if p.is_file()}
    with reader(exe, env) as api:
        check_book(api, key)
        assert api("/terms")["custom"]["sunlight"] == "ánh nắng"
        backup = api("/backups/export", {"ids": [key]})
        with ZipFile(BytesIO(backup)) as archive:
            assert archive.testzip() is None
    print("PASS  1.2.0 reinstall preserved PDF, translations, edits, reading state and glossary", flush=True)

    recipient = isolated_env(work / "Bạn đọc mới")
    del recipient["SONGNGU_DATA"]
    with reader(exe, recipient) as api:
        assert not api("/books")
        api("/backups/import", backup)
        check_book(api, key)
    print("PASS  Restored the 1.2.0 book from ZIP in a new offline profile", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="SongNgu-reinstall-") as temp:
        run(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]).resolve(strict=True), Path(temp))
