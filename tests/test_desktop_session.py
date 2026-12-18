from unittest.mock import MagicMock
from urllib.parse import parse_qs, urlsplit

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from songngu import desktop, desktop_session
from songngu.desktop_session import DesktopSession, LOGIN_SECONDS, instance_proof, login_token


PORT = 40477
BASE = f"http://127.0.0.1:{PORT}"
SECRET = "a" * 64
HEADERS = {"X-SongNgu": "1", "Origin": BASE, "Sec-Fetch-Site": "same-origin"}


def _app(secret=SECRET):
    app = FastAPI()
    app.add_middleware(DesktopSession, port=PORT, secret=secret)

    @app.get("/")
    @app.get("/reader.js")
    @app.get("/api/books")
    @app.post("/api/import")
    async def reply():
        return {"ok": True}

    return app


@pytest.fixture
def client():
    with TestClient(_app(), base_url=BASE, headers=HEADERS) as browser:
        yield browser


def _login(client, token=None, **kwargs):
    return client.post("/api/session", json={"token": token or login_token(SECRET)}, **kwargs)


def test_authentication_requires_ticket_then_cookie_and_write_token(client):
    assert client.get("/").status_code == client.get("/reader.js").status_code == 200
    assert "X-SongNgu-Instance" not in client.get("/").headers
    assert client.get("/api/books").status_code == client.post("/api/import").status_code == 401
    ticket = login_token(SECRET)
    login = _login(client, ticket)
    assert login.status_code == 200 and login.json()["ok"] is True
    assert login.headers["cache-control"] == "no-store"
    header = login.headers["set-cookie"].lower()
    assert all(part in header for part in [f"songngu_{PORT}=", "httponly", "path=/api", "samesite=strict"])
    assert SECRET not in login.text + header and ticket not in login.text + header
    assert "Cookie" not in client.get("/").request.headers
    assert client.get("/api/books").status_code == 200
    assert client.post("/api/import").status_code == 401
    assert client.post("/api/import", headers={"X-SongNgu-Session": "wrong"}).status_code == 401
    proof = {"X-SongNgu-Session": login.json()["writeToken"]}
    assert client.post("/api/import", headers=proof).status_code == 200
    client.cookies.clear()
    assert client.post("/api/import", headers=proof).status_code == 401


def test_replay_expiration_and_independent_launches(client, monkeypatch):
    clock = MagicMock()
    clock.monotonic.return_value = 12345
    monkeypatch.setattr(desktop_session, "time", clock)
    first, second, stale = login_token(SECRET), login_token(SECRET), login_token(SECRET)
    assert first != second
    assert _login(client, login_token("b" * 64)).status_code == 401
    assert _login(client, first[:-1] + ("f" if first[-1] != "f" else "0")).status_code == 401
    first_login = _login(client, first)
    assert first_login.status_code == 200
    assert _login(client, first).status_code == 401
    second_login = _login(client, second)
    assert second_login.status_code == 200 and second_login.json() == first_login.json()
    clock.monotonic.return_value += LOGIN_SECONDS
    assert _login(client, stale).status_code == 401
    assert _login(client, login_token(SECRET)).status_code == 200


@pytest.mark.parametrize("headers", [
    {"X-SongNgu": "0"}, {"Origin": "http://127.0.0.1:8047"}, {"Host": "example.org"},
    {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"},
])
def test_invalid_login_origin_or_header(client, headers):
    assert _login(client, headers=headers).status_code == 401
    assert not client.cookies


def test_bad_login_data_is_rejected(client):
    for data in [[], {}, {"token": []}, {"token": "x" * 2000}, {"token": "á"}]:
        assert client.post("/api/session", json=data).status_code == 401
    assert client.get("/api/session").status_code == 401
    assert client.post("/api/session", content=b"{}").status_code == 401
    assert client.post("/api/session", headers={"Content-Type": "application/json"}, content=b"{").status_code == 401
    assert not client.cookies


def test_process_restart_invalidates_sessions(client):
    old = _login(client)
    with TestClient(_app("b" * 64), base_url=BASE, headers=HEADERS, cookies=client.cookies) as fresh:
        assert fresh.get("/api/books").status_code == 401
        assert fresh.post("/api/import", headers={"X-SongNgu-Session": old.json()["writeToken"]}).status_code == 401
        assert _login(fresh).status_code == 401
        assert _login(fresh, login_token("b" * 64)).status_code == 200
        assert fresh.get("/api/books").status_code == 200


def test_launcher_verifies_peer_without_sending_marker(client, monkeypatch, tmp_path):
    marker = tmp_path / "instance.txt"
    monkeypatch.setattr(desktop, "MARKER", marker)
    connection = MagicMock()
    monkeypatch.setattr(desktop, "HTTPConnection", lambda *args, **kwargs: connection)
    marker.write_text(f"{PORT} {'a' * 32}")
    assert desktop.instance() == (PORT, None)
    assert desktop.running_instance() is None
    connection.request.assert_not_called()
    marker.write_text(f"{PORT} {SECRET}")
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 200
    response.getheader.return_value = "wrong"
    assert desktop.running_instance() is None
    response.getheader.side_effect = lambda name, default: client.get(
        "/", headers=connection.request.call_args.kwargs["headers"]
    ).headers.get(name, default)
    assert desktop.running_instance() == (PORT, SECRET)
    assert SECRET not in repr(connection.request.call_args)
    challenge = connection.request.call_args.kwargs["headers"]["X-SongNgu-Challenge"]
    assert _login(client, instance_proof(SECRET, challenge)).status_code == 401
    assert connection.close.call_count == 2


def test_launcher_only_exposes_single_use_fragment(client, monkeypatch, tmp_path):
    monkeypatch.setenv("ProgramFiles(x86)", str(tmp_path))
    monkeypatch.setenv("ProgramFiles", str(tmp_path))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    urls = []
    monkeypatch.setattr(desktop.os, "startfile", urls.append)
    desktop.open_reader(PORT, SECRET)
    assert SECRET not in urls[0]
    parsed = urlsplit(urls[0])
    assert parsed._replace(fragment="").geturl() == BASE + "/"
    token = parse_qs(parsed.fragment)["session"][0]
    assert _login(client, token).status_code == 200
    assert _login(client, token).status_code == 401
