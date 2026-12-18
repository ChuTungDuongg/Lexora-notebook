"""Public U02 read-only Desktop release lookup endpoint. No private data required."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from lexora_web.releases_service import lookup_latest_release, parse_semver
from lexora_web.security import DbDep, SettingsDep

releases_router = APIRouter(prefix="/v1/releases", tags=["releases"])


@releases_router.get("/latest")
def latest_release(
    db: DbDep,
    settings: SettingsDep,
    os: str = "",
    arch: str = "",
    channel: str = "",
    current_version: str = "",
) -> Any:
    values = {"os": os.lower(), "arch": arch.lower(), "channel": channel.lower()}
    for name, allowed in (
        ("os", {"windows", "macos", "linux"}),
        ("arch", {"x64", "arm64"}),
        ("channel", {"stable", "beta", "internal"}),
    ):
        if values[name] not in allowed:
            return JSONResponse(
                status_code=400,
                content={
                    "code": f"invalid_{name}",
                    "message": f"Giá trị {name} không hợp lệ.",
                },
            )
    try:
        parse_semver(current_version)
    except ValueError as exc:
        return JSONResponse(
            status_code=400,
            content={"code": "invalid_version", "message": str(exc)},
        )
    try:
        return lookup_latest_release(
            db,
            settings,
            os=values["os"],
            arch=values["arch"],
            channel=values["channel"],
            current_version=current_version,
        )
    except Exception:
        logging.getLogger(__name__).exception("Release lookup unavailable")
        return JSONResponse(
            status_code=503,
            content={
                "status": "service_unavailable",
                "code": "service_unavailable",
                "message": "Dịch vụ tra cứu phiên bản tạm thời không khả dụng.",
            },
        )
