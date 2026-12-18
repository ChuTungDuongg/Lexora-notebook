"""Independent Day 02 AUTH/RBAC HTTP integration checks with disposable SQLite."""

from __future__ import annotations

import time
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from lexora_web import auth_router as auth_module
from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.security import (
    SESSION_COOKIE_NAME,
    pkce_challenge_s256,
    sign_hs256_jwt,
    verify_hs256_id_token,
)

ADMIN = [f"/api/admin/{p}" for p in ("overview", "users", "staff-grants", "models", "releases", "audit-logs")]
PROTECTED = ["/api/auth/me", "/api/user/workspace", "/api/staff/workspace", *ADMIN]
ACK = "/api/staff/alerts/P0-A01/ack"
USER = "minh.nguyen@lexora.local"
STAFF = "linh.tran@lexora.local"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    settings = replace(
        WebSettings.from_env(),
        env="test",
        auth_mode="dev_idp",
        cookie_secure=False,
        db_path=tmp_path / "auth.sqlite3",
        oidc_issuer="https://dev-idp.lexora.local",
        oidc_client_id="lexora-web-dev",
        session_secret="qa-isolated-secret",
    )
    with TestClient(create_web_app(settings)) as browser:
        yield browser


def database(client: TestClient) -> LexoraDatabase:
    return client.app.state.db  # type: ignore[union-attr, no-any-return]


def begin(client: TestClient, email: str) -> str:
    helper = client.post("/api/auth/dev-idp/login", json={"email": email})
    assert helper.status_code == 200
    start = client.get(helper.json()["redirect_url"], follow_redirects=False)
    assert start.status_code == 302
    query = parse_qs(urlsplit(start.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"]
    tx = database(client).get_auth_transaction(query["state"][0])
    assert tx is not None
    assert query["code_challenge"] == [pkce_challenge_s256(tx["code_verifier"])]
    authorize = client.get(start.headers["location"], follow_redirects=False)
    assert authorize.status_code == 302
    return authorize.headers["location"]


def login(client: TestClient, email: str = USER) -> dict[str, Any]:
    callback = client.get(begin(client, email), follow_redirects=False)
    assert callback.status_code == 302
    me = client.get("/api/auth/me")
    assert me.status_code == 200, me.text
    return me.json()  # type: ignore[no-any-return]


def denied(response: Any, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    assert response.json()["detail"]["code"] == code
    assert set(response.json()) == {"detail"}


def test_AUTH_01_guest(client: TestClient) -> None:
    for path in PROTECTED:
        denied(client.get(path), 401, "unauthenticated")
    denied(client.post(ACK), 401, "unauthenticated")


@pytest.mark.parametrize(
    "email,role,home",
    [
        (USER, "user", "/app"),
        (STAFF, "staff", "/staff"),
        ("an.pham@lexora.local", "admin", "/admin"),
    ],
)
def test_AUTH_02_oidc_rotation(client: TestClient, email: str, role: str, home: str) -> None:
    login(client)
    old = client.cookies[SESSION_COOKIE_NAME]
    response = client.get(begin(client, email), follow_redirects=False)
    assert response.headers["location"] == home
    new = client.cookies[SESSION_COOKIE_NAME]
    assert new != old
    assert database(client).get_session(old).revoked_at is not None  # type: ignore[union-attr]
    assert database(client).get_session(new) is not None
    cookie = next(h for h in response.headers.get_list("set-cookie") if h.startswith("lexora_session="))
    assert "httponly" in cookie.lower() and "samesite=lax" in cookie.lower()
    me = client.get("/api/auth/me").json()
    assert me["authenticated"] is True and me["user"]["role"] == role
    assert me["csrf_token"] and me["user"]["email"] == email


@pytest.mark.parametrize("fault", ["signature", "nonce", "iss", "aud", "exp"])
def test_AUTH_03_bad_tokens(client: TestClient, monkeypatch: pytest.MonkeyPatch, fault: str) -> None:
    settings = client.app.state.settings  # type: ignore[union-attr]
    claims: dict[str, Any] = {
        "iss": settings.oidc_issuer,
        "sub": "subject",
        "aud": settings.oidc_client_id,
        "nonce": "expected",
        "exp": int(time.time()) + 300,
    }
    if fault != "signature":
        claims[fault] = 0 if fault == "exp" else "wrong"
    token = sign_hs256_jwt(claims, "wrong" if fault == "signature" else settings.session_secret)
    with pytest.raises(ValueError):
        verify_hs256_id_token(
            token,
            secret=settings.session_secret,
            expected_issuer=settings.oidc_issuer,
            expected_audience=settings.oidc_client_id,
            expected_nonce="expected",
        )
    original = sign_hs256_jwt

    def corrupt(payload: dict[str, Any], secret: str) -> str:
        altered = dict(payload)
        if fault != "signature":
            altered[fault] = 0 if fault == "exp" else "wrong"
        return original(altered, "wrong" if fault == "signature" else secret)

    monkeypatch.setattr(auth_module, "sign_hs256_jwt", corrupt)
    response = client.get(begin(client, USER), follow_redirects=False)
    assert response.headers["location"] == "/login?error=auth_failed"
    assert SESSION_COOKIE_NAME not in client.cookies
    denied(client.get("/api/auth/me"), 401, "unauthenticated")


def test_AUTH_03_fail_closed(client: TestClient) -> None:
    response = client.get("/api/auth/callback?state=unknown&code=bad", follow_redirects=False)
    assert response.headers["location"] == "/login?error=invalid_state"
    callback_url = begin(client, USER)
    assert client.get(callback_url, follow_redirects=False).headers["location"] == "/app"
    client.cookies.clear()
    state = parse_qs(urlsplit(callback_url).query)["state"][0]
    client.cookies.set("lexora_auth_tx", state)
    replay = client.get(callback_url, follow_redirects=False)
    assert replay.headers["location"] == "/login?error=expired_state"
    assert SESSION_COOKIE_NAME not in client.cookies
    # Isolate code replay from state replay: bind a fresh valid transaction cookie/state.
    fresh = begin(client, USER)
    fresh_state = parse_qs(urlsplit(fresh).query)["state"][0]
    old_code = parse_qs(urlsplit(callback_url).query)["code"][0]
    replay = client.get(
        "/api/auth/callback", params={"state": fresh_state, "code": old_code}, follow_redirects=False
    )
    assert replay.headers["location"] == "/login?error=auth_failed"
    assert SESSION_COOKIE_NAME not in client.cookies
    for email in ("unknown@lexora.local", "not-an-email"):
        client.cookies.clear()
        response = client.get(begin(client, email), follow_redirects=False)
        assert "error=auth_failed" in response.headers["location"]
        assert SESSION_COOKIE_NAME not in client.cookies
    start = client.get("/api/auth/login?simulate_error=access_denied", follow_redirects=False)
    authorize = client.get(start.headers["location"], follow_redirects=False)
    result = client.get(authorize.headers["location"], follow_redirects=False)
    assert "error=auth_failed" in result.headers["location"]
    assert SESSION_COOKIE_NAME not in client.cookies
    settings = client.app.state.settings  # type: ignore[union-attr]
    with pytest.raises(RuntimeError):
        replace(settings, env="production").validate()
    with pytest.raises(RuntimeError):
        replace(settings, env="production", auth_mode="oidc", cookie_secure=False).validate()


def test_AUTH_04_expired(client: TestClient) -> None:
    login(client)
    database(client).expire_session_for_test(client.cookies[SESSION_COOKIE_NAME], int(time.time()) - 1)
    for path in PROTECTED:
        denied(client.get(path), 401, "session_expired")
    denied(client.post(ACK), 401, "session_expired")


def test_AUTH_05_logout(client: TestClient) -> None:
    me = login(client)
    old = client.cookies[SESSION_COOKIE_NAME]
    for headers in (
        {},
        {"X-CSRF-Token": "wrong"},
        {"X-CSRF-Token": me["csrf_token"], "Sec-Fetch-Site": "cross-site"},
    ):
        denied(client.post("/api/auth/logout", headers=headers), 403, "csrf_failed")
    result = client.post("/api/auth/logout", headers={"X-CSRF-Token": me["csrf_token"]})
    assert result.status_code == 200
    assert SESSION_COOKIE_NAME not in client.cookies
    client.cookies.set(SESSION_COOKIE_NAME, old)
    denied(client.get("/api/auth/me"), 401, "session_revoked")
    client.cookies.clear()
    me = login(client)
    with database(client).connect() as conn:
        conn.execute(
            "UPDATE users SET permission_version = permission_version + 1 WHERE id = ?", (me["user"]["id"],)
        )
    denied(client.get("/api/auth/me"), 401, "session_revoked")


def check_admin_denials(client: TestClient, email: str) -> None:
    me = login(client, email)
    for path in ADMIN:
        denied(client.get(path), 403, "forbidden")
        assert any(
            log["resource"] == path and log["decision"] == "deny" and log["actor_user_id"] == me["user"]["id"]
            for log in database(client).list_audit_logs()
        )
    denied(
        client.post(
            "/api/admin/staff-grants/gr_linh_support/revoke", headers={"X-CSRF-Token": me["csrf_token"]}
        ),
        403,
        "forbidden",
    )


def test_RBAC_01_user(client: TestClient) -> None:
    check_admin_denials(client, USER)
    denied(client.get("/api/staff/workspace"), 403, "forbidden")


def test_RBAC_02_staff(client: TestClient) -> None:
    check_admin_denials(client, STAFF)


def test_RBAC_03_admin(client: TestClient) -> None:
    login(client, "an.pham@lexora.local")
    for path in [*ADMIN, "/api/staff/workspace", "/api/user/workspace"]:
        response = client.get(path)
        assert response.status_code == 200, response.text
        assert isinstance(response.json(), dict) and response.json()


def test_RBAC_04_route_contract(client: TestClient) -> None:
    login(client)
    denied(client.get("/api/admin/overview"), 403, "forbidden")
    root = Path(__file__).resolve().parents[1]
    page = (root / "apps/web/src/app/admin/page.tsx").read_text(encoding="utf-8")
    guard = (root / "apps/web/src/lib/auth.tsx").read_text(encoding="utf-8")
    assert 'useAuthGuard(["admin"])' in page
    assert 'router.replace("/forbidden")' in guard
    assert "!allowed.includes(me.user.role)" in guard


def test_RBAC_05_spoofing(client: TestClient) -> None:
    login(client)
    client.cookies.set("role", "admin")
    headers = {"X-Role": "admin", "X-User-Role": "admin"}
    denied(client.get("/api/admin/overview?role=admin", headers=headers), 403, "forbidden")
    me = client.get("/api/auth/me?role=admin", headers=headers)
    assert me.status_code == 200 and me.json()["user"]["role"] == "user"


def test_RBAC_06_scopes(client: TestClient) -> None:
    me = login(client, STAFF)
    response = client.get("/api/staff/workspace")
    assert response.status_code == 200
    data = response.json()
    assert {t["id"] for t in data["sections"]["support_tickets"]} == {"TK-104", "TK-109"}
    assert all(
        set(t) == {"id", "status", "is_sample_data"} for section in data["sections"].values() for t in section
    )
    headers = {"X-CSRF-Token": me["csrf_token"]}
    assert client.post(ACK, headers=headers).status_code == 200
    database(client).revoke_staff_grant("gr_linh_alerts")
    denied(client.post(ACK, headers=headers), 403, "staff_scope_denied")
    client.cookies.clear()
    expired = login(client, "huy.le@lexora.local")
    assert expired["active_scopes"] == []
    denied(client.get("/api/staff/workspace"), 403, "staff_scope_denied")
    denied(client.post(ACK, headers={"X-CSRF-Token": expired["csrf_token"]}), 403, "staff_scope_denied")
