"""Read-only rendered translation pages. Only server-owned block IDs and geometry."""

import hashlib
import json
import os
import subprocess
import sys
from threading import BoundedSemaphore
from typing import Any

from fastapi import Request, Response

from backend.ingestion.extraction import ENGINE_VERSION, DesktopPdfExtractionAdapter, ExtractionError
from backend.security import AuthenticatedContext, get_current_context

from .service import reject

_SLOTS = BoundedSemaphore(2)


def _snapshot(
    request: Request, ctx: AuthenticatedContext, version: str, job_id: str, page: int
) -> tuple[Any, list[dict[str, Any]]]:
    state = request.app.state
    source = state.library.policy.authorize(request, ctx, "document_version", version)
    if page > source["page_count"]:
        reject("PAGE_OUT_OF_RANGE", "Trang không tồn tại.", 422)
    data = state.translation.read(ctx.user, version, job_id=job_id, page_number=page)
    job = data["job"]
    if not job or job["is_simulated"] or job["status"] not in ("completed", "partial") or not data["blocks"]:
        reject("LAYOUT_UNAVAILABLE", "Trang này chưa có bản dịch thật đã lưu.")
    with state.db.connect() as c:
        geometry = {
            r["id"]: r
            for r in c.execute(
                """SELECT b.id,b.block_index,b.block_type,p.engine_version FROM document_blocks b
                   JOIN document_pages p ON p.id=b.page_id AND p.document_version_id=b.document_version_id
                   WHERE b.document_version_id=%s AND b.page_number=%s AND b.owner_id=%s""",
                (version, page, source["owner_id"]),
            )
        }
    items = []
    for block in data["blocks"]:
        meta = geometry.get(block["block_id"])
        if (
            not meta
            or meta["engine_version"] not in (ENGINE_VERSION, ENGINE_VERSION + "+cells1")
            or block["is_simulated"]
        ):
            reject("LAYOUT_UNAVAILABLE", "Bố cục đã thay đổi. Hãy dùng chế độ văn bản.")
        items.append(
            dict(
                block_index=meta["block_index"],
                block_type=meta["block_type"],
                bbox=block["bbox"],
                source_text=block["source_text"],
                target_text=block["target_text"],
            )
        )
    return source, items


def translated_image(
    request: Request, ctx: AuthenticatedContext, version: str, job_id: str, page: int, width: int
) -> Response:
    source, items = _snapshot(request, ctx, version, job_id, page)
    if not _SLOTS.acquire(timeout=8):
        reject("LAYOUT_BUSY", "Máy chủ đang dàn trang. Vui lòng thử lại.", 503)
    try:
        adapter = DesktopPdfExtractionAdapter()
        with adapter.prepare_workspace(
            request.app.state.library.storage, source["storage_key"], "reader"
        ) as folder:
            with (folder / "source.pdf").open("rb") as pdf:
                if hashlib.file_digest(pdf, "sha256").hexdigest() != source["content_hash"]:
                    reject("SOURCE_CHANGED", "Phiên bản gốc đã thay đổi.")
            # Keep MuPDF out of the web thread pool and strip server credentials.
            allowed = {
                "SYSTEMROOT",
                "WINDIR",
                "PATH",
                "TEMP",
                "TMP",
                "HOME",
                "USERPROFILE",
                "LANG",
                "LOCALAPPDATA",
                "SYSTEMDRIVE",
            }
            subprocess.run(
                [sys.executable, "-m", "backend.translation.page_image", str(folder)],
                input=json.dumps(
                    {"page": page, "width": width, "blocks": items}, ensure_ascii=False
                ).encode(),
                env={k: v for k, v in os.environ.items() if k.upper() in allowed},
                check=True,
                timeout=30,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            png = (folder / "page.png").read_bytes()
            warnings = int((folder / "warnings").read_text(encoding="ascii"))
    except (OSError, ValueError, ExtractionError, subprocess.SubprocessError):
        reject("LAYOUT_UNAVAILABLE", "Không dàn được trang này. Hãy dùng chế độ văn bản.")
    finally:
        _SLOTS.release()
    # Do not return a stale page if an edit or permission change raced the render.
    current = get_current_context(request, request.app.state.db)
    updated, latest = _snapshot(request, current, version, job_id, page)
    if updated["content_hash"] != source["content_hash"] or items != latest:
        reject("SOURCE_CHANGED", "Bản dịch đã thay đổi. Vui lòng mở lại trang.")
    return Response(
        png,
        media_type="image/png",
        headers={
            "Cache-Control": "private, no-store",
            "X-Layout-Warnings": str(warnings),
        },
    )
