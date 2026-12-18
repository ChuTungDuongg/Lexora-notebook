"""Read-only, channel-isolated Desktop release selection."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase, ReleaseRecord

SEMVER = re.compile(
    r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
)

SemVerKey = tuple[int, int, int, bool, tuple[tuple[int, int | str], ...]]


def parse_semver(value: str) -> SemVerKey:
    """Return a comparable SemVer precedence key; reject noncanonical versions."""
    match = SEMVER.fullmatch(value)
    if not match:
        raise ValueError("Phiên bản phải theo định dạng MAJOR.MINOR.PATCH.")
    major, minor, patch, pre = match.groups()
    identifiers: list[tuple[int, int | str]] = []
    for item in pre.split(".") if pre else []:
        if item.isdigit():
            if len(item) > 1 and item.startswith("0"):
                raise ValueError("Định danh số không được có số 0 ở đầu.")
            identifiers.append((0, int(item)))
        else:
            identifiers.append((1, item))
    return (int(major), int(minor), int(patch), pre is None, tuple(identifiers))


def is_allowed_download_url(url: str, allowed_hosts: tuple[str, ...]) -> bool:
    """Require HTTPS, an exact lowercase DNS hostname and no user information."""
    try:
        if any(ord(c) <= 32 for c in url) or "\\" in url:
            return False
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        labels = host.split(".")
        return bool(
            url.startswith("https://")
            and parsed.scheme == "https"
            and parsed.username is None
            and parsed.password is None
            and parsed.netloc.split(":")[0] == host
            and host in allowed_hosts
            and len(host) <= 253
            and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", p) for p in labels)
            and parsed.port in (None, 443)
        )
    except (ValueError, TypeError):
        return False


def _is_future_published(published_at: str | None, now_utc: datetime) -> bool:
    if not published_at:
        return False
    try:
        parsed = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed > now_utc
    except ValueError:
        return True


def lookup_latest_release(
    db: LexoraDatabase,
    settings: WebSettings,
    *,
    os: str,
    arch: str,
    channel: str,
    current_version: str,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    current = parse_semver(current_version)
    ts = now_utc or datetime.now(UTC)
    result: dict[str, Any] = {
        "status": "no_compatible_release",
        "current_version": current_version,
        "latest_version": None,
        "minimum_supported_version": None,
        "is_current_supported": None,
        "channel": channel,
        "os": os,
        "arch": arch,
        "update_policy": None,
        "release_notes": None,
        "download_url": None,
        "published_at": None,
        "checked_at": ts.isoformat(),
        "message": "Chưa có phiên bản tương thích được phát hành.",
    }
    candidates: list[tuple[SemVerKey, str, ReleaseRecord, SemVerKey]] = []
    for release in db.list_releases(os_name=os, arch=arch, channel=channel, status="published"):
        if (release.os.lower(), release.arch.lower(), release.channel.lower()) != (os, arch, channel):
            continue
        if release.status.lower() != "published" or release.revoked_at is not None:
            continue
        if _is_future_published(release.published_at, ts):
            continue
        if not is_allowed_download_url(release.download_url, settings.allowed_download_hosts):
            continue
        try:
            key = parse_semver(release.version)
            minimum = parse_semver(release.minimum_supported_version)
        except ValueError:
            continue
        # Stable channel must never deliver prerelease builds even if mislabeled in storage.
        if channel == "stable" and not key[3]:
            continue
        if minimum > key or release.update_policy not in {"optional", "recommended", "required"}:
            continue
        candidates.append((key, release.id, release, minimum))

    if not candidates:
        return result

    latest, _, release, minimum = max(candidates, key=lambda item: (item[0], item[1]))
    if latest > current:
        status, message = "update_available", "Đã có phiên bản mới để tải xuống."
    elif latest == current:
        status, message = "up_to_date", "Bạn đang dùng phiên bản mới nhất."
    else:
        status, message = (
            "ahead_of_latest",
            "Phiên bản hiện tại mới hơn bản phát hành trên kênh này.",
        )

    result.update(
        status=status,
        message=message,
        latest_version=release.version,
        minimum_supported_version=release.minimum_supported_version,
        is_current_supported=current >= minimum,
        update_policy=release.update_policy,
        release_notes=release.release_notes,
        published_at=release.published_at,
        download_url=release.download_url if latest > current else None,
    )
    return result
