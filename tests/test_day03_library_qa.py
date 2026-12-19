"""Independent Day 03 HTTP/PostgreSQL acceptance tests; no library service helpers.

Missing routes/seeds/schema are failures, never automatic skips. All mutations
are confined to a per-test database. See the plan for pending schema mappings.
"""

from __future__ import annotations

import json
import re
import psycopg
import time
from collections.abc import Iterator
from contextlib import ExitStack
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.security import SESSION_COOKIE_NAME

A = "minh.nguyen@lexora.local"
B = "lan.vo@lexora.local"
ADMIN = "an.pham@lexora.local"
STAFF = "linh.tran@lexora.local"
NB = "nb_minh_science"
DOC = "doc_minh_light_color"
V1 = "ver_minh_light_v1"
V2 = "ver_minh_light_v2"
BV = "ver_lan_market_v1"
CONTENT = f"/api/document-versions/{V1}/content"


def paths() -> list[str]:
    return [
        f"/api/notebooks/{NB}", f"/api/notebooks/{NB}/documents",
        f"/api/documents/{DOC}", f"/api/documents/{DOC}/versions",
        *[f"/api/document-versions/{v}{suffix}" for v in (V1, V2)
          for suffix in ("", "/content", "/content?download=1", "/progress", "/citations")],
        "/api/citations/cit_minh_light_1", "/api/citations/cit_minh_light_2",
    ]


def login(client: TestClient, email: str) -> dict[str, Any]:
    helper = client.post("/api/auth/dev-idp/login", json={"email": email})
    assert helper.status_code == 200, helper.text
    response = client.get(helper.json()["redirect_url"], follow_redirects=False)
    for _ in range(4):
        assert response.status_code == 302, response.text
        destination = response.headers["location"]
        if destination in ("/app", "/staff", "/admin"):
            break
        response = client.get(destination, follow_redirects=False)
    else:
        pytest.fail("Dev IdP did not finish the real authentication redirect flow")
    me = client.get("/api/auth/me")
    assert me.status_code == 200, me.text
    assert me.json()["user"]["email"] == email
    return me.json()


def items(response: Any, key: str) -> list[dict[str, Any]]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body, dict) and isinstance(body.get(key), list), body
    return body[key]


def safe(value: Any, secrets: tuple[str, ...] = ()) -> None:
    text = json.dumps(value, ensure_ascii=False).lower()
    assert not re.search(r"[a-z]:[\\/]", text), "Filesystem drive path disclosed"
    for forbidden in ("storage_key", "%pdf-", "file://", "c:\\", "/users/", "/home/",
                      "/private/", "/tmp/", "/var/", "traceback", "select *", *secrets):
        assert forbidden.lower() not in text, f"Sensitive marker disclosed: {forbidden!r}"


@dataclass
class World:
    a: TestClient
    b: TestClient
    admin: TestClient
    guest: TestClient
    a_me: dict[str, Any]
    b_me: dict[str, Any]
    admin_me: dict[str, Any]

    @property
    def db(self) -> Any:
        return self.a.app.state.db

    def row(self, identity: str) -> tuple[str, dict[str, Any]]:
        # Locate by the specified seed ID rather than importing production repositories.
        with self.db.connect() as conn:
            tables = [r[0] for r in conn.execute(
                "SELECT tablename FROM pg_tables WHERE schemaname=current_schema()"
            )]
            for table in tables:
                assert re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", table)
                columns = {r[0] for r in conn.execute("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=%s",(table,))}
                if "id" in columns:
                    row = conn.execute(f'SELECT * FROM "{table}" WHERE id=%s', (identity,)).fetchone()
                    if row is not None:
                        return table, dict(row)
        pytest.fail(f"Required Day 03 seed missing: {identity}")

    def secrets(self) -> tuple[str, ...]:
        markers = []
        for identity in (V1, V2, BV, "cit_minh_light_1", "cit_minh_light_2", "cit_lan_market_1"):
            _, row = self.row(identity)
            for key, value in row.items():
                if isinstance(value, str) and value and any(
                    part in key for part in ("storage", "excerpt", "quote", "file_path")
                ):
                    markers.append(value)
        return tuple(markers)

    def deny(self, client: TestClient, path: str, status: int, code: str, reason: str) -> None:
        before = {r["id"] for r in self.db.list_audit_logs(limit=10000)}
        response = client.get(path)
        assert response.status_code == status, (path, response.status_code, response.text)
        assert response.json()["detail"]["code"] == code
        safe(response.json(), self.secrets())
        me = client.get("/api/auth/me")
        assert me.status_code == 200
        actor = me.json()["user"]["id"]
        logs = [r for r in self.db.list_audit_logs(limit=10000) if r["id"] not in before]
        resource_id = path.split("?")[0].split("/")[3]
        assert any(r["actor_user_id"] == actor and r["decision"] == "deny"
                   and r["reason"] == reason and r["metadata"].get("resource_id") == resource_id
                   and r["metadata"].get("request_id") == response.headers["x-request-id"]
                   for r in logs), logs
        safe(logs, self.secrets())

    def grant(self, *, expired: bool = False) -> str:
        now = int(time.time())
        with self.db.connect() as conn:
            conn.execute(
                "INSERT INTO resource_access_grants "
                "(id,resource_type,resource_id,owner_id,grantee_user_id,permission,expires_at,created_at) "
                "VALUES (%s,%s,%s,%s,%s,'read',%s,%s)",
                ("qa_day03_grant", "document", DOC, "usr_minh", "usr_lan", now - 1 if expired else now + 3600, now),
            )
        return "qa_day03_grant"

    def revoke(self, grant: str) -> None:
        response = self.admin.post(f"/api/admin/resource-grants/{grant}/revoke",
                                   headers={"X-CSRF-Token": self.admin_me["csrf_token"]})
        assert response.status_code in (200, 204), response.text


@pytest.fixture
def world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    # Set before app construction; never point the QA app at real library storage.
    monkeypatch.setenv("LEXORA_PRIVATE_STORAGE_DIR", str(tmp_path / "private"))
    settings = replace(WebSettings.from_env(), env="test", auth_mode="dev_idp", cookie_secure=False,
                        session_secret="day03-disposable-qa",
                       oidc_issuer="https://dev-idp.lexora.local", oidc_client_id="lexora-web-dev")
    app = create_web_app(settings, seed_dev_data=True)
    with ExitStack() as stack:
        a, b, admin, guest = [stack.enter_context(TestClient(app)) for _ in range(4)]
        a_me, b_me, admin_me = login(a, A), login(b, B), login(admin, ADMIN)
        assert a.cookies is not b.cookies
        assert a.cookies[SESSION_COOKIE_NAME] != b.cookies[SESSION_COOKIE_NAME]
        yield World(a, b, admin, guest, a_me, b_me, admin_me)


def clone(conn: psycopg.Connection, table: str, row: dict[str, Any], **changes: Any) -> None:
    data = {**row, **changes}
    assert all(re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", k) for k in (table, *data))
    names = ",".join(f'"{k}"' for k in data)
    slots = ",".join("%s" for _ in data)
    conn.execute(f'INSERT INTO "{table}" ({names}) VALUES ({slots})', tuple(data.values()))


def test_OWN_01_owner_lists(world: World) -> None:
    for client, expected, forbidden in ((world.a, NB, "nb_lan_econ"), (world.b, "nb_lan_econ", NB)):
        rows = items(client.get("/api/notebooks"), "notebooks")
        assert expected in {r["id"] for r in rows}
        assert forbidden not in {r["id"] for r in rows}


def test_OWN_02_create_binds_authenticated_owner(world: World) -> None:
    response = world.a.post("/api/notebooks", json={"title": "QA notebook"},
                            headers={"X-CSRF-Token": world.a_me["csrf_token"]})
    assert response.status_code == 201, response.text
    created = items(world.a.get("/api/notebooks"), "notebooks")
    notebook = next(r for r in created if r["title"] == "QA notebook")
    _, row = world.row(notebook["id"])
    assert row["owner_id"] == "usr_minh"
    world.deny(world.b, f'/api/notebooks/{notebook["id"]}', 404,
               "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")
    spoof = world.a.post("/api/notebooks", json={"title": "QA spoof", "owner_id": "usr_lan"},
                         headers={"X-CSRF-Token": world.a_me["csrf_token"]})
    assert spoof.status_code in (201, 400, 422), spoof.text
    for entry in items(world.b.get("/api/notebooks"), "notebooks"):
        assert entry["title"] != "QA spoof"
    if spoof.status_code == 201:
        entry = next(r for r in items(world.a.get("/api/notebooks"), "notebooks") if r["title"] == "QA spoof")
        assert world.row(entry["id"])[1]["owner_id"] == "usr_minh"
    assert world.a.post("/api/notebooks", json={"title": "QA no csrf"}).status_code == 403


def test_OWN_03_rename_only_owner(world: World) -> None:
    path = f"/api/notebooks/{NB}"
    before = world.a.get(path).json()
    response = world.b.patch(path, json={"title": "stolen"},
                             headers={"X-CSRF-Token": world.b_me["csrf_token"]})
    assert response.status_code == 404 and response.json()["detail"]["code"] == "RESOURCE_NOT_FOUND"
    assert world.a.get(path).json() == before
    response = world.a.patch(path, json={"title": "QA renamed"},
                             headers={"X-CSRF-Token": world.a_me["csrf_token"]})
    assert response.status_code == 200, response.text
    assert "QA renamed" in world.a.get(path).text


def test_OWN_04_guest_all_routes(world: World) -> None:
    for path in ["/api/notebooks", "/api/documents", *paths()]:
        assert world.guest.get(path).status_code == 401, path
    assert world.guest.post("/api/notebooks", json={"title": "guest"}).status_code == 401
    assert world.guest.patch(f"/api/notebooks/{NB}", json={"title": "guest"}).status_code == 401


def test_OWN_05_nonowner_details_and_audit(world: World) -> None:
    for path in paths()[:2]:
        world.deny(world.b, path, 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


@pytest.mark.parametrize("email", [STAFF, ADMIN])
def test_OWN_06_privileged_roles_not_owners(world: World, email: str) -> None:
    login(world.guest, email)
    for path in paths():
        world.deny(world.guest, path, 403, "RESOURCE_ACCESS_DENIED", "RESOURCE_ACCESS_DENIED")


def test_OWN_07_identical_names(world: World) -> None:
    with world.db.connect() as conn:
        conn.execute("UPDATE users SET display_name=%s WHERE id IN (%s,%s)", ("Same QA Name", "usr_minh", "usr_lan"))
    assert world.a.get("/api/auth/me").json()["user"]["display_name"] == "Same QA Name"
    assert world.b.get("/api/auth/me").json()["user"]["display_name"] == "Same QA Name"
    test_OWN_01_owner_lists(world)
    for path in paths():
        world.deny(world.b, path, 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


@pytest.mark.parametrize("identity", [DOC, V1, "cit_minh_light_1", "prog_minh_light_v1"],
                         ids=["OWN-08-document", "OWN-09-version", "OWN-10-citation", "OWN-10-progress"])
def test_OWN_08_09_10_composite_fk(world: World, identity: str) -> None:
    table, row = world.row(identity)
    assert row["owner_id"] == "usr_minh"
    if "version_number" in row:
        row = {**row, "version_number": 999}  # Avoid the independent document/version uniqueness constraint.
    with world.db.connect() as conn:
        assert conn.execute('SHOW session_replication_role').fetchone()[0] == 'origin'
        # Verify a grouped composite FK exists, not merely separate single-column FKs.
        groups: dict[int, set[str]] = {}
        for fk in conn.execute("""SELECT c.oid,a.attname FROM pg_constraint c JOIN pg_attribute a
            ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
            WHERE c.conrelid=%s::regclass AND c.contype='f'""",(table,)):
            groups.setdefault(fk[0], set()).add(fk[1])
        assert any("owner_id" in group and len(group) >= 2 for group in groups.values()), groups
        clone(conn, table, row, id="qa_valid_clone")
        conn.execute(f'DELETE FROM "{table}" WHERE id=%s', ("qa_valid_clone",))
        with pytest.raises(psycopg.errors.ForeignKeyViolation), conn.transaction():
            clone(conn, table, row, id="qa_mismatched_owner", owner_id="usr_lan")
        assert conn.execute(f'SELECT count(*) FROM "{table}" WHERE id=%s', ("qa_mismatched_owner",)).fetchone()[0] == 0


def test_DOC_01_lists(world: World) -> None:
    for client, notebook, doc, other in ((world.a, NB, DOC, "doc_lan_market_days"),
                                       (world.b, "nb_lan_econ", "doc_lan_market_days", DOC)):
        for path in ("/api/documents", f"/api/notebooks/{notebook}/documents"):
            ids = {r["id"] for r in items(client.get(path), "documents")}
            assert doc in ids and other not in ids


def test_DOC_02_document_detail(world: World) -> None:
    response = world.a.get(f"/api/documents/{DOC}")
    assert response.status_code == 200
    safe(response.json())
    world.deny(world.b, f"/api/documents/{DOC}", 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_DOC_03_versions(world: World) -> None:
    ids = {r["id"] for r in items(world.a.get(f"/api/documents/{DOC}/versions"), "versions")}
    assert {V1, V2} <= ids and BV not in ids
    for path in (f"/api/documents/{DOC}/versions", f"/api/document-versions/{V1}", f"/api/document-versions/{V2}"):
        assert world.a.get(path).status_code == 200
        world.deny(world.b, path, 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_DOC_04_private_pdf(world: World) -> None:
    for client, version in ((world.a, V1), (world.a, V2), (world.b, BV)):
        response = client.get(f"/api/document-versions/{version}/content")
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("application/pdf")
        assert response.content.startswith(b"%PDF-")
    world.deny(world.b, CONTENT, 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_DOC_05_range(world: World) -> None:
    full = world.a.get(CONTENT)
    assert full.status_code == 200 and len(full.content) >= 64
    response = world.a.get(CONTENT, headers={"Range": "bytes=0-63"})
    assert response.status_code == 206
    assert response.content == full.content[:64]
    assert response.headers["content-range"] == f"bytes 0-63/{len(full.content)}"
    assert response.headers["content-length"] == "64"
    assert response.headers["accept-ranges"] == "bytes"
    forbidden = world.b.get(CONTENT, headers={"Range": "bytes=0-63"})
    assert forbidden.status_code == 404
    safe(forbidden.json(), world.secrets())


def test_DOC_06_download(world: World) -> None:
    response = world.a.get(CONTENT + "?download=1")
    assert response.status_code == 200 and response.content == world.a.get(CONTENT).content
    assert "attachment" in response.headers["content-disposition"].lower()
    assert "filename" in response.headers["content-disposition"].lower()
    world.deny(world.b, CONTENT + "?download=1", 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


@pytest.mark.parametrize("headers,suffix", [({}, ""), ({"Range": "bytes=0-63"}, ""), ({}, "?download=1")])
def test_DOC_07_cache_and_frame_headers(world: World, headers: dict[str, str], suffix: str) -> None:
    response = world.a.get(CONTENT + suffix, headers=headers)
    assert response.status_code == (206 if headers else 200)
    assert {"no-store", "private"} <= {v.strip() for v in response.headers["cache-control"].split(",")}
    assert response.headers["x-frame-options"] == "DENY"


def test_DOC_08_no_storage_metadata_or_static_leak(world: World) -> None:
    for path in ("/api/notebooks", "/api/documents", f"/api/documents/{DOC}",
                 f"/api/documents/{DOC}/versions", f"/api/document-versions/{V1}"):
        response = world.a.get(path)
        assert response.status_code == 200
        safe(response.json())
    _, row = world.row(V1)
    assert row.get("storage_key"), "Private storage_key mapping requires Architect confirmation"
    key = row["storage_key"]
    for prefix in ("/static/", "/storage/", "/uploads/", "/public/", "/"):
        for client in (world.guest, world.b):
            response = client.get(prefix + key.lstrip("/"), follow_redirects=False)
            assert response.status_code in (401, 403, 404), (prefix, response.status_code)
            assert b"%PDF-" not in response.content


def test_DOC_09_missing_and_invalid_range(world: World) -> None:
    missing = world.a.get("/api/document-versions/qa_missing/content")
    assert missing.status_code == 404 and missing.json()["detail"]["code"] == "RESOURCE_NOT_FOUND"
    full = world.a.get(CONTENT)
    assert full.status_code == 200
    response = world.a.get(CONTENT, headers={"Range": f"bytes={len(full.content) + 100}-"})
    assert response.status_code == 416
    assert response.headers["content-range"] == f"bytes */{len(full.content)}"
    safe(response.text, world.secrets())


def test_DOC_10_bidirectional_isolation_and_spoofing(world: World) -> None:
    for path in paths():
        response = world.b.get(path, headers={"X-User-Id": "usr_minh", "X-Role": "admin"},
                               params={"owner_id": "usr_minh"})
        assert response.status_code == 404
        safe(response.json(), world.secrets())
    world.deny(world.a, f"/api/document-versions/{BV}/content", 404,
               "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_SRC_01_own_progress(world: World) -> None:
    for client, version, identity in ((world.a, V1, "prog_minh_light_v1"), (world.b, BV, "prog_lan_market_v1")):
        response = client.get(f"/api/document-versions/{version}/progress")
        assert response.status_code == 200 and identity in response.text


def test_SRC_02_progress_isolation(world: World) -> None:
    world.deny(world.b, f"/api/document-versions/{V1}/progress", 404,
               "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")
    world.deny(world.a, f"/api/document-versions/{BV}/progress", 404,
               "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_SRC_03_progress_version_binding(world: World) -> None:
    first = world.a.get(f"/api/document-versions/{V1}/progress")
    second = world.a.get(f"/api/document-versions/{V2}/progress")
    assert first.status_code == second.status_code == 200
    assert "prog_minh_light_v1" in first.text and "prog_minh_light_v1" not in second.text
    _, row = world.row("prog_minh_light_v1")
    assert row["document_version_id"] == V1


def test_SRC_04_own_citation_lists(world: World) -> None:
    for client, version, expected in ((world.a, V1, {"cit_minh_light_1"}),
                                      (world.a, V2, {"cit_minh_light_2"}),
                                      (world.b, BV, {"cit_lan_market_1"})):
        assert {r["id"] for r in items(client.get(f"/api/document-versions/{version}/citations"), "citations")} == expected


def test_SRC_05_citation_direct_isolation(world: World) -> None:
    for identity in ("cit_minh_light_1", "cit_minh_light_2"):
        path = f"/api/citations/{identity}"
        assert world.a.get(path).status_code == 200
        world.deny(world.b, path, 404, "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")
    world.deny(world.a, "/api/citations/cit_lan_market_1", 404,
               "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")


def test_SRC_06_citation_version_binding(world: World) -> None:
    ids = {r["id"] for r in items(world.a.get(f"/api/document-versions/{V2}/citations"), "citations")}
    assert ids == {"cit_minh_light_2"}
    for identity, version in (("cit_minh_light_1", V1), ("cit_minh_light_2", V2)):
        _, row = world.row(identity)
        assert row["document_version_id"] == version and row["owner_id"] == "usr_minh"


def test_SRC_07_no_error_or_audit_sensitive_content(world: World) -> None:
    for suffix in ("/progress", "/citations"):
        world.deny(world.b, f"/api/document-versions/{V1}{suffix}", 404,
                   "RESOURCE_NOT_FOUND", "RESOURCE_OWNERSHIP_MISMATCH")
    safe(world.db.list_audit_logs(limit=10000), world.secrets())


def test_SRC_08_unknown_source_safe(world: World) -> None:
    for path in ("/api/citations/qa_unknown", "/api/document-versions/qa_unknown/progress",
                 "/api/document-versions/qa_unknown/citations"):
        response = world.a.get(path)
        assert response.status_code == 404 and response.json()["detail"]["code"] == "RESOURCE_NOT_FOUND"
        safe(response.json(), world.secrets())


def test_REV_01_active_grant_then_revoke(world: World) -> None:
    grant = world.grant()
    cookie = world.b.cookies[SESSION_COOKIE_NAME]
    assert world.b.get(CONTENT).status_code == 200
    world.revoke(grant)
    assert world.b.cookies[SESSION_COOKIE_NAME] == cookie
    world.deny(world.b, CONTENT, 403, "ACCESS_REVOKED", "ACCESS_REVOKED")


def test_REV_02_expired_grant(world: World) -> None:
    world.grant(expired=True)
    world.deny(world.b, CONTENT, 403, "ACCESS_REVOKED", "ACCESS_REVOKED")


def test_REV_03_permission_version(world: World) -> None:
    token = world.a.cookies[SESSION_COOKIE_NAME]
    with world.db.connect() as conn:
        conn.execute("UPDATE users SET permission_version=permission_version+1 WHERE id=%s", ("usr_minh",))
    for path in ["/api/auth/me", "/api/notebooks", *paths()]:
        response = world.a.get(path)
        assert response.status_code == 401
        safe(response.json(), world.secrets())
    assert world.a.cookies.get(SESSION_COOKIE_NAME) in (None, token)


def test_REV_04_admin_revoke_all_sessions(world: World) -> None:
    login(world.guest, A)
    before = world.row("usr_minh")[1]["permission_version"]
    response = world.admin.post("/api/admin/users/usr_minh/revoke-sessions",
                                headers={"X-CSRF-Token": world.admin_me["csrf_token"]})
    assert response.status_code in (200, 204), response.text
    assert world.row("usr_minh")[1]["permission_version"] > before
    for client in (world.a, world.guest):
        assert client.get("/api/auth/me").status_code == 401
        assert client.get(CONTENT).status_code == 401


def test_REV_05_old_urls_range_download(world: World) -> None:
    grant = world.grant()
    for path in (CONTENT, CONTENT + "?download=1"):
        assert world.b.get(path).status_code == 200
    world.revoke(grant)
    for path in (CONTENT, CONTENT + "?download=1", f"/api/document-versions/{V1}", f"/api/documents/{DOC}"):
        world.deny(world.b, path, 403, "ACCESS_REVOKED", "ACCESS_REVOKED")
    response = world.b.get(CONTENT, headers={"Range": "bytes=0-63"})
    assert response.status_code == 403 and response.json()["detail"]["code"] == "ACCESS_REVOKED"


def test_REV_06_refresh_conditional_replay(world: World) -> None:
    grant = world.grant()
    old = world.b.get(CONTENT)
    assert old.status_code == 200
    world.revoke(grant)
    response = world.b.get(CONTENT, headers={"Cache-Control": "no-cache",
                                            "If-None-Match": old.headers.get("etag", '"qa-old"')})
    assert response.status_code == 403 and response.json()["detail"]["code"] == "ACCESS_REVOKED"
    # Browser back/BFCache is separately exercised by the Phase 3 E2E helper.


def test_REV_07_audit_evidence(world: World) -> None:
    grant = world.grant()
    before = {r["id"] for r in world.db.list_audit_logs(limit=10000)}
    world.revoke(grant)
    logs = [r for r in world.db.list_audit_logs(limit=10000) if r["id"] not in before]
    assert any(r["actor_user_id"] == "usr_an_admin" and r["decision"] == "allow"
               and r["metadata"].get("grant_id") == grant and r["created_at"] for r in logs), logs
    world.deny(world.b, CONTENT, 403, "ACCESS_REVOKED", "ACCESS_REVOKED")
    safe(world.db.list_audit_logs(limit=10000), world.secrets())


def test_REV_08_other_users_unaffected(world: World) -> None:
    grant = world.grant()
    own_a, own_b = world.a.get(CONTENT), world.b.get(f"/api/document-versions/{BV}/content")
    assert own_a.status_code == own_b.status_code == 200
    world.revoke(grant)
    assert world.a.get(CONTENT).content == own_a.content
    assert world.b.get(f"/api/document-versions/{BV}/content").content == own_b.content
    with world.db.connect() as conn:
        conn.execute("UPDATE users SET permission_version=permission_version+1 WHERE id=%s", ("usr_minh",))
    assert world.b.get("/api/auth/me").status_code == 200
    assert world.b.get(f"/api/document-versions/{BV}/content").status_code == 200


def test_REV_09_revoke_requires_admin_and_csrf(world: World) -> None:
    grant = world.grant()
    targets = [f"/api/admin/resource-grants/{grant}/revoke", "/api/admin/users/usr_minh/revoke-sessions"]
    for path in targets:
        assert world.guest.post(path).status_code == 401
        for client, me in ((world.a, world.a_me), (world.b, world.b_me)):
            assert client.post(path, headers={"X-CSRF-Token": me["csrf_token"]}).status_code == 403
        login(world.guest, STAFF)
        me = world.guest.get("/api/auth/me").json()
        assert world.guest.post(path, headers={"X-CSRF-Token": me["csrf_token"]}).status_code == 403
        world.guest.cookies.clear()
        for headers in ({}, {"X-CSRF-Token": "wrong"},
                        {"X-CSRF-Token": world.admin_me["csrf_token"], "Sec-Fetch-Site": "cross-site"}):
            assert world.admin.post(path, headers=headers).status_code == 403
    assert world.a.get(CONTENT).status_code == 200
    assert world.b.get(CONTENT).status_code == 200
