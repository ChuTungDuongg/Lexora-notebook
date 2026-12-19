"""U03 Desktop client tests: metadata, version/channel fencing, offline and no auto-install."""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from songngu import desktop_updates as updates
from songngu import server
from songngu.build_metadata import VERSION


def response(**changes):
    return {
        **updates.metadata(),
        "status": "update_available",
        "latest_version": "1.3.0",
        "release_notes": "Ghi chú dạng text <script>không chạy</script>",
        "download_url": "https://downloads.lexora.vn/desktop/stable/1.3.0/",
        **changes,
    }


def test_metadata_is_build_metadata_and_matches_installer():
    assert updates.metadata()["current_version"] == VERSION
    installer = Path("installer/SongNgu.iss").read_text(encoding="utf-8")
    assert re.search(r'#define ReleaseVersion "([^"]+)"', installer)[1] == VERSION


@pytest.mark.parametrize(
    "url",
    [
        "http://downloads.lexora.vn/a",
        "https://evil.test/a",
        "https://downloads.lexora.vn.evil.test/a",
        "https://downloads.lexora.vn@evil.test/a",
        "https://user@downloads.lexora.vn/a",
        "https://downloads.lexora.vn:444/a",
        "https://downloads.lexora.vn\\@evil.test/a",
        "https://downloads.lexora.vn/a\n",
        "file:///C:/setup.exe",
        "javascript:alert(1)",
    ],
)
def test_download_allowlist_rechecked_on_client(url):
    assert not updates.allowed_download(url)
    assert updates.check_update(lambda _: response(download_url=url))["status"] == "unavailable"


@pytest.mark.parametrize(
    "changes",
    [
        {"channel": "beta"},
        {"latest_version": "1.4.0-beta.1"},
        {"arch": "invalid"},
        {"os": "other"},
        {"current_version": "1.1.0"},
        {"latest_version": "invalid"},
        {"status": "up_to_date"},
        {"release_notes": ["not text"]},
    ],
)
def test_reject_mismatched_platform_channel_and_response(changes):
    assert updates.check_update(lambda _: response(**changes))["status"] == "unavailable"


def test_numeric_versions_same_version_downgrade():
    for latest, status in [
        ("1.2.0", "up_to_date"),
        ("1.1.9", "ahead_of_latest"),
        ("1.10.0", "update_available"),
    ]:
        result = updates.check_update(lambda _, latest=latest: response(latest_version=latest))
        assert result["status"] == status
        assert bool(result["download_url"]) == (status == "update_available")
    assert updates.version_key("1.10.0") > updates.version_key("1.9.0")


def test_offline_does_not_block_local_reader_or_startup(tmp_path, monkeypatch):
    calls = []

    def offline(query):
        calls.append(query)
        raise TimeoutError("upstream secret must not escape")

    monkeypatch.setattr(updates, "_fetch", offline)
    with TestClient(
        server.create_app(server.Settings(tmp_path)),
        base_url="http://127.0.0.1:9999",
        headers={"X-SongNgu": "1"},
    ) as client:
        assert client.get("/").status_code == 200
        assert client.get("/api/desktop/about").json()["current_version"] == VERSION
        assert calls == []
        result = client.post("/api/desktop/check-update", json={})
        assert result.status_code == 200
        assert result.json()["status"] == "unavailable"
        assert "secret" not in result.text
        assert client.get("/api/books").status_code == 200
        assert client.get("/api/sample").status_code != 500
        assert len(calls) == 1


def test_latest_endpoint_parameters_and_text_notes():
    calls = []

    def fetch(query):
        calls.append(query)
        return response()

    result = updates.check_update(fetch)
    assert result["status"] == "update_available"
    assert calls == [{k: updates.metadata()[k] for k in ("os", "arch", "channel", "current_version")}]
    assert result["release_notes"] == response()["release_notes"]
