"""Explicit, read-only Desktop update check. No startup dependency or installer execution."""

from __future__ import annotations

import http.client
import json
import os
import platform
import re
import sys
from urllib.parse import urlencode, urlsplit

from songngu.build_metadata import CHANNEL, VERSION

DOWNLOAD_HOSTS = ("downloads.lexora.vn", "releases.lexora.vn", "github.com")


def metadata():
    machine = platform.machine().lower()
    system = platform.system().lower()
    return {
        "current_version": VERSION,
        "channel": CHANNEL,
        "os": "macos" if system == "darwin" else system,
        "arch": "arm64" if machine in {"arm64", "aarch64"} else "x64",
        "build_source": "packaged" if getattr(sys, "frozen", False) else "source",
        "allowed_download_hosts": list(DOWNLOAD_HOSTS),
    }


def version_key(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?", value
    ):
        raise ValueError("Invalid version")
    release, _, pre = value.partition("-")
    identifiers = tuple((0, int(i)) if i.isdigit() else (1, i) for i in pre.split(".")) if pre else ()
    if any(i.isdigit() and len(i) > 1 and i.startswith("0") for i in pre.split(".")):
        raise ValueError("Invalid prerelease")
    return (*map(int, release.split(".")), not bool(pre), identifiers)


def allowed_download(url):
    if not isinstance(url, str) or any(ord(c) <= 32 for c in url) or "\\" in url:
        return False
    try:
        p = urlsplit(url)
        return (
            url.startswith("https://")
            and p.hostname in DOWNLOAD_HOSTS
            and p.port in (None, 443)
            and not p.username
            and not p.password
            and p.netloc.split(":")[0] == p.hostname
        )
    except ValueError:
        return False


def validate_release(data, current=None):
    info = current or metadata()
    if not isinstance(data, dict) or any(
        data.get(k) != info[k] for k in ("os", "arch", "channel", "current_version")
    ):
        raise ValueError("Incompatible release response")
    result = {
        **info,
        "status": "no_compatible_release",
        "latest_version": None,
        "release_notes": "",
        "download_url": None,
        "message": "Chưa có phiên bản tương thích.",
    }
    latest = data.get("latest_version")
    if latest is None and data.get("status") == "no_compatible_release":
        return result
    key, current_key = version_key(latest), version_key(info["current_version"])
    if info["channel"] == "stable" and not key[3]:
        raise ValueError("Stable cannot receive prerelease")
    if not allowed_download(data.get("download_url")) and data.get("status") == "update_available":
        raise ValueError("Unapproved download address")
    if key > current_key:
        if data.get("status") != "update_available":
            raise ValueError("Inconsistent release state")
        result.update(
            status="update_available",
            latest_version=latest,
            download_url=data["download_url"],
            message="Đã có phiên bản mới. Bạn chủ động mở trang tải chính thức.",
        )
    else:
        result.update(
            status="up_to_date" if key == current_key else "ahead_of_latest",
            latest_version=latest,
            message="Bạn đang dùng phiên bản mới nhất."
            if key == current_key
            else "Bản đang chạy mới hơn kênh phát hành.",
        )
    notes = data.get("release_notes") or ""
    if not isinstance(notes, str) or len(notes) > 16000:
        raise ValueError("Invalid release notes")
    result["release_notes"] = notes
    return result


def _fetch(query):
    origin = os.environ.get("LEXORA_DESKTOP_RELEASE_API", "https://api.lexora.vn")
    p = urlsplit(origin)
    local_dev = not getattr(sys, "frozen", False) and p.scheme == "http" and p.hostname == "127.0.0.1"
    if (p.scheme != "https" and not local_dev) or p.username or p.password or p.query or p.fragment:
        raise ValueError("Invalid release API configuration")
    connection_type = http.client.HTTPConnection if local_dev else http.client.HTTPSConnection
    conn = connection_type(p.hostname, p.port, timeout=5)
    try:
        conn.request(
            "GET",
            p.path.rstrip("/") + "/v1/releases/latest?" + urlencode(query),
            headers={"Accept": "application/json"},
        )
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("Release service unavailable")
        raw = response.read(65537)
        if len(raw) > 65536:
            raise ValueError("Release response too large")
        return json.loads(raw)
    finally:
        conn.close()


def check_update(fetch=None):
    current = metadata()
    query = {k: current[k] for k in ("os", "arch", "channel", "current_version")}
    try:
        return validate_release((fetch or _fetch)(query), current)
    except (ValueError, OSError, http.client.HTTPException, TypeError, KeyError):
        return {
            **current,
            "status": "unavailable",
            "latest_version": None,
            "release_notes": "",
            "download_url": None,
            "message": "Không kiểm tra được bản mới. Bạn vẫn có thể đọc sách cục bộ; hãy thử lại khi có mạng.",
        }
