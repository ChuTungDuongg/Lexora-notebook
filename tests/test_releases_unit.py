"""Release precedence, trust boundaries, endpoint contract and RBAC regression checks."""

from dataclasses import replace
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase, ReleaseRecord
from lexora_web.releases_router import releases_router
from lexora_web.releases_service import (
    is_allowed_download_url,
    lookup_latest_release,
    parse_semver,
)
from lexora_web.workspaces_router import workspaces_router


@pytest.fixture
def settings(tmp_path):
    return replace(WebSettings.from_env(), db_path=tmp_path / "test.sqlite3")


@pytest.fixture
def db(settings):
    repository = LexoraDatabase(settings.db_path)
    repository.seed_dev_fixtures()
    return repository


@pytest.fixture
def client(settings, db):
    app = FastAPI()
    app.state.settings = settings
    app.state.db = db
    app.include_router(releases_router)
    app.include_router(workspaces_router)
    return TestClient(app)


def test_numeric_and_prerelease_precedence():
    versions = [
        "1.9.0",
        "1.10.0-alpha",
        "1.10.0-alpha.2",
        "1.10.0-alpha.10",
        "1.10.0-beta",
        "1.10.0-rc.1",
        "1.10.0",
    ]
    assert sorted(reversed(versions), key=parse_semver) == versions


@pytest.mark.parametrize(
    "version",
    [
        "01.2.3",
        "1.02.3",
        "1.2.03",
        "1.2",
        "v1.2.3",
        "-1.2.3",
        "1.2.3-",
        "1.2.3-a..b",
        "1.2.3-01",
        "1.2.3+build",
        "1.2.3\n",
        "١.2.3",
    ],
)
def test_reject_invalid_versions(version):
    with pytest.raises(ValueError):
        parse_semver(version)


@pytest.mark.parametrize(
    "url",
    [
        "http://downloads.lexora.vn/a",
        "https://downloads.lexora.vn.evil.com/a",
        "https://evil.com/a",
        "https://name@downloads.lexora.vn/a",
        "https://name:secret@downloads.lexora.vn/a",
        "https://DOWNLOADS.lexora.vn/a",
        "https://downloads.lexora.vn./a",
        "https://downloads.lexora.vn\\@evil.com/a",
        "https://downloads.lexora.vn:invalid/a",
        "https://downloads.lexora.vn/\na",
    ],
)
def test_reject_unapproved_urls(url):
    assert not is_allowed_download_url(url, ("downloads.lexora.vn",))


def test_approved_url():
    assert is_allowed_download_url("https://downloads.lexora.vn/a", ("downloads.lexora.vn",))


@pytest.mark.parametrize("mode", ["demo", "production"])
def test_channel_isolation(db, settings, mode):
    settings = replace(settings, service_mode=mode)
    params = dict(os="windows", arch="x64", current_version="1.2.0")
    stable = lookup_latest_release(db, settings, channel="stable", **params)
    beta = lookup_latest_release(db, settings, channel="beta", **params)
    internal = lookup_latest_release(db, settings, channel="internal", **params)
    assert stable["latest_version"] == "1.3.0"
    assert beta["latest_version"] == "1.4.0"
    assert internal["latest_version"] == "1.5.0"


def test_no_channel_fallback(db, settings):
    result = lookup_latest_release(
        db, settings, os="linux", arch="arm64", channel="stable", current_version="1.0.0"
    )
    assert result["status"] == "no_compatible_release"
    for field in [
        "latest_version",
        "minimum_supported_version",
        "is_current_supported",
        "update_policy",
        "release_notes",
        "download_url",
        "published_at",
    ]:
        assert result[field] is None


@pytest.mark.parametrize(
    "current,status", [("1.2.0", "update_available"), ("1.3.0", "up_to_date"), ("2.0.0", "ahead_of_latest")]
)
def test_status_contract(db, settings, current, status):
    result = lookup_latest_release(
        db, settings, os="windows", arch="x64", channel="stable", current_version=current
    )
    assert result["status"] == status
    assert bool(result["download_url"]) == (status == "update_available")


def test_filter_untrusted_and_wrong_channel_candidates(settings):
    release = ReleaseRecord(
        "r1",
        "windows",
        "x64",
        "stable",
        "1.10.0",
        "1.0.0",
        "optional",
        "published",
        "",
        "https://downloads.lexora.vn/a",
        None,
        None,
    )
    db = Mock()
    db.list_releases.return_value = [
        release,
        replace(release, id="r2", version="1.9.0"),
        replace(release, version="8.0.0", channel="beta"),
        replace(release, version="9.0.0", download_url="https://evil.com/a"),
        replace(release, version="10.0.0", status="draft"),
        replace(release, version="11.0.0", revoked_at="2026-12-19"),
        replace(release, version="invalid"),
    ]
    result = lookup_latest_release(
        db, settings, os="windows", arch="x64", channel="stable", current_version="1.0.0"
    )
    assert result["latest_version"] == "1.10.0"
    db.list_releases.assert_called_once_with(
        os_name="windows", arch="x64", channel="stable", status="published"
    )


@pytest.mark.parametrize(
    "field,value,code",
    [
        ("os", "ios", "invalid_os"),
        ("arch", "x86", "invalid_arch"),
        ("channel", "dev", "invalid_channel"),
        ("current_version", "1", "invalid_version"),
    ],
)
def test_invalid_query(client, field, value, code):
    params = dict(os="windows", arch="x64", channel="stable", current_version="1.2.0")
    params[field] = value
    response = client.get("/v1/releases/latest", params=params)
    assert response.status_code == 400
    assert response.json()["code"] == code


def test_case_insensitivity(client):
    response = client.get("/v1/releases/latest?os=WINDOWS&arch=X64&channel=STABLE&current_version=1.2.0")
    assert response.status_code == 200
    assert response.json()["latest_version"] == "1.3.0"


def test_database_failure(client, db, monkeypatch):
    monkeypatch.setattr(db, "list_releases", Mock(side_effect=RuntimeError("offline")))
    response = client.get("/v1/releases/latest?os=windows&arch=x64&channel=stable&current_version=1.2.0")
    assert response.status_code == 503
    assert response.json()["status"] == "service_unavailable"


@pytest.mark.parametrize("role,status", [(None, 401), ("user", 403), ("staff", 403), ("admin", 200)])
def test_admin_read_boundaries(client, db, role, status):
    if role:
        user = next(u for u in db.list_users() if u.role == role)
        db.create_session("test-session", user, "csrf", 3600)
        client.cookies.set("lexora_session", "test-session")
    for path in ["overview", "users", "staff-grants", "models", "releases", "audit-logs"]:
        assert client.get(f"/api/admin/{path}").status_code == status


def test_revocation_and_csrf(client, db):
    admin = next(u for u in db.list_users() if u.role == "admin")
    db.create_session("admin-session", admin, "csrf", 3600)
    client.cookies.set("lexora_session", "admin-session")
    path = "/api/admin/staff-grants/gr_linh_alerts/revoke"
    assert client.post(path).status_code == 403
    assert client.post(path, headers={"x-csrf-token": "csrf"}).json()["status"] == "revoked"
    staff = db.get_user_by_id("usr_linh")
    db.create_session("staff-session", staff, "staff-csrf", 3600)
    client.cookies.set("lexora_session", "staff-session")
    result = client.get("/api/staff/workspace").json()
    assert "ops_alerts" not in result["sections"]
    assert (
        client.post("/api/staff/alerts/P0-A01/ack", headers={"x-csrf-token": "staff-csrf"}).status_code == 403
    )


def test_expired_staff_denied(client, db):
    staff = db.get_user_by_id("usr_huy_expired")
    db.create_session("expired-staff", staff, "csrf", 3600)
    client.cookies.set("lexora_session", "expired-staff")
    response = client.get("/api/staff/workspace")
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "staff_scope_denied"


def test_staff_metadata_and_ack(client, db):
    staff = db.get_user_by_id("usr_linh")
    db.create_session("staff-active", staff, "csrf", 3600)
    client.cookies.set("lexora_session", "staff-active")
    payload = client.get("/api/staff/workspace").json()
    tickets = payload["sections"]["support_tickets"]
    assert {t["id"] for t in tickets} == {"TK-104", "TK-109"}
    assert all(set(t) == {"id", "status", "is_sample_data"} for t in tickets)
    path = "/api/staff/alerts/P0-A01/ack"
    assert client.post(path).status_code == 403
    assert client.post(path, headers={"x-csrf-token": "csrf"}).json()["status"] == "acknowledged"
    assert any(log["action"] == "staff.alert.ack" for log in db.list_audit_logs())


@pytest.mark.parametrize("role,status", [(None, 401), ("user", 403), ("staff", 403)])
def test_admin_mutation_role_boundary(client, db, role, status):
    if role:
        user = next(u for u in db.list_users() if u.role == role)
        db.create_session("mutation-session", user, "csrf", 3600)
        client.cookies.set("lexora_session", "mutation-session")
    response = client.post("/api/admin/staff-grants/gr_linh_alerts/revoke", headers={"x-csrf-token": "csrf"})
    assert response.status_code == status


def test_user_sample_contract(client, db):
    assert client.get("/api/user/workspace").status_code == 401
    user = next(u for u in db.list_users() if u.role == "user" and u.plan_code == "free")
    db.create_session("user-sample", user, "csrf", 3600)
    client.cookies.set("lexora_session", "user-sample")
    payload = client.get("/api/user/workspace").json()
    assert payload["plan"]["is_sample_data"] is False
    assert payload["plan"]["used_tokens"] == 0
    assert all(d["is_sample_data"] for d in payload["documents"])
    assert [m["enabled"] for m in payload["models"]] == [True, False, False]
    assert payload["desktop_release"]["latest_version"] == "1.3.0"
