"""Independent U02 HTTP acceptance checks; selection/auth decisions are never mocked."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase, ReleaseRecord

QUERY = {"os": "windows", "arch": "x64", "channel": "stable", "current_version": "1.2.0"}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    settings = replace(
        WebSettings.from_env(),
        env="test",
        auth_mode="dev_idp",
        cookie_secure=False,
        db_path=tmp_path / "releases.sqlite3",
    )
    with TestClient(create_web_app(settings)) as browser:
        yield browser


def db(client: TestClient) -> LexoraDatabase:
    return client.app.state.db  # type: ignore[union-attr, no-any-return]


def lookup(client: TestClient, **changes: str) -> dict[str, Any]:
    response = client.get("/v1/releases/latest", params=QUERY | changes)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    return response.json()  # type: ignore[no-any-return]


def insert(client: TestClient, version: str, **changes: Any) -> None:
    release = ReleaseRecord(
        f"qa_{version}",
        "windows",
        "x64",
        "stable",
        version,
        "1.2.0",
        "optional",
        "published",
        "Ghi chú kiểm thử độc lập",
        "https://downloads.lexora.vn/qa.exe",
        "2026-12-18T00:00:00Z",
        None,
    )
    db(client).upsert_release(replace(release, **changes))


def test_REL_01_update(client: TestClient) -> None:
    result = lookup(client)
    assert result["status"] == "update_available"
    assert result["latest_version"] == "1.3.0" and result["channel"] == "stable"
    assert result["download_url"].startswith("https://downloads.lexora.vn/")
    assert result["release_notes"] and result["minimum_supported_version"] == "1.2.0"
    assert result["update_policy"] == "recommended"


def test_REL_02_equal(client: TestClient) -> None:
    result = lookup(client, current_version="1.3.0")
    assert result["status"] == "up_to_date" and result["download_url"] is None


def test_REL_03_ahead(client: TestClient) -> None:
    result = lookup(client, current_version="2.0.0")
    assert result["status"] == "ahead_of_latest" and result["download_url"] is None


def test_REL_04_beta_isolation(client: TestClient) -> None:
    insert(client, "1.4.0-beta.1")
    assert lookup(client)["latest_version"] == "1.3.0"
    assert lookup(client, channel="beta")["latest_version"] == "1.4.0"


def test_REL_05_internal_isolation(client: TestClient) -> None:
    assert lookup(client, channel="internal")["latest_version"] == "1.5.0"
    assert lookup(client)["latest_version"] == "1.3.0"
    assert lookup(client, channel="beta")["latest_version"] == "1.4.0"
    with db(client).connect() as conn:
        conn.execute("DELETE FROM desktop_releases WHERE channel = 'beta'")
    assert lookup(client, channel="beta")["status"] == "no_compatible_release"


def test_REL_06_os(client: TestClient) -> None:
    assert lookup(client, os="macos")["status"] == "no_compatible_release"
    response = client.get("/v1/releases/latest", params=QUERY | {"os": "android"})
    assert response.status_code == 400 and response.json()["code"] == "invalid_os"


def test_REL_07_arch(client: TestClient) -> None:
    assert lookup(client, arch="arm64")["status"] == "no_compatible_release"
    response = client.get("/v1/releases/latest", params=QUERY | {"arch": "x86"})
    assert response.status_code == 400 and response.json()["code"] == "invalid_arch"


def test_REL_08_revoked(client: TestClient) -> None:
    assert lookup(client)["latest_version"] == "1.3.0"
    result = lookup(client, current_version="1.3.1")
    assert result["status"] == "ahead_of_latest" and result["download_url"] is None
    insert(client, "8.0.0", revoked_at="2026-12-18T00:00:00Z")
    assert lookup(client)["latest_version"] == "1.3.0"


def test_REL_09_unpublished(client: TestClient) -> None:
    insert(client, "9.0.0", published_at="2999-01-01T00:00:00Z")
    assert lookup(client)["latest_version"] == "1.3.0"
    with db(client).connect() as conn:
        conn.execute("UPDATE desktop_releases SET status = 'draft' WHERE version = '1.3.0'")
    assert lookup(client)["status"] == "up_to_date"


def test_REL_10_numeric_semver(client: TestClient) -> None:
    insert(client, "1.9.0")
    insert(client, "1.10.0")
    result = lookup(client, current_version="1.9.0")
    assert result["status"] == "update_available" and result["latest_version"] == "1.10.0"
    assert lookup(client, current_version="1.10.0")["status"] == "up_to_date"


@pytest.mark.parametrize("version", ["", "1.2", "v1.2.0", "abc", "1.2.0.0", "1.3.0+build"])
def test_REL_11_invalid_version(client: TestClient, version: str) -> None:
    response = client.get("/v1/releases/latest", params=QUERY | {"current_version": version})
    assert response.status_code == 400 and response.json()["code"] == "invalid_version"


@pytest.mark.parametrize("channel", ["canary", "production", "demo", ""])
def test_REL_12_channel(client: TestClient, channel: str) -> None:
    for mode in ("demo", "production"):
        client.app.state.settings = replace(client.app.state.settings, service_mode=mode)  # type: ignore[union-attr]
        response = client.get("/v1/releases/latest", params=QUERY | {"channel": channel})
        assert response.status_code == 400 and response.json()["code"] == "invalid_channel"
        assert lookup(client)["latest_version"] == "1.3.0"


@pytest.mark.parametrize(
    "url",
    [
        "http://downloads.lexora.vn/a",
        "https://evil.example.com/a",
        "javascript:alert(1)",
        "https://downloads.lexora.vn.evil.com/a",
        "https://name@downloads.lexora.vn/a",
        "https://downloads.lexora.vn:444/a",
    ],
)
def test_REL_13_unsafe_urls(client: TestClient, url: str) -> None:
    insert(client, "9.0.0", download_url=url)
    result = lookup(client)
    assert result["latest_version"] == "1.3.0" and result["download_url"] != url


def test_REL_14_no_match(client: TestClient) -> None:
    result = lookup(client, os="linux", arch="arm64", current_version="1.0.0")
    assert result["status"] == "no_compatible_release"
    assert result["download_url"] is None and result["latest_version"] is None


def test_REL_15_highest_and_failure(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    for version in ("1.8.0", "1.10.0", "1.9.0"):
        insert(client, version)
    before = db(client).list_releases()
    result = lookup(client)
    assert result["latest_version"] == "1.10.0"
    assert not client.cookies
    assert db(client).list_releases() == before
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        assert client.request(method, "/v1/releases/latest", params=QUERY).status_code == 405

    def broken(**kwargs: Any) -> list[ReleaseRecord]:
        raise sqlite3.OperationalError("QA injected database outage")

    monkeypatch.setattr(db(client), "list_releases", broken)
    response = client.get("/v1/releases/latest", params=QUERY)
    assert response.status_code == 503 and response.json()["code"] == "service_unavailable"
    assert "QA injected" not in response.text
