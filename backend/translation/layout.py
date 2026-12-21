"""Read-only rendered translation pages. Only server-owned block IDs and geometry."""

import hashlib
import json
import os
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from threading import BoundedSemaphore
from typing import Any
from urllib.parse import quote

from fastapi import Request, Response

from backend.ingestion.extraction import ENGINE_VERSION, DesktopPdfExtractionAdapter, ExtractionError
from backend.security import AuthenticatedContext, get_current_context

from .service import reject

_SLOTS = BoundedSemaphore(2)
_RENDER_ENV = {
    "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "HOME", "USERPROFILE",
    "LANG", "LOCALAPPDATA", "SYSTEMDRIVE",
}


def _render(module: str, folder: Path, payload: dict, *, timeout: int) -> None:
    subprocess.run(
        [sys.executable, "-m", module, str(folder)],
        input=json.dumps(payload, ensure_ascii=False).encode(),
        env={k: v for k, v in os.environ.items() if k.upper() in _RENDER_ENV},
        check=True,
        timeout=timeout,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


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
            _render("backend.translation.page_image", folder, {"page": page, "width": width, "blocks": items}, timeout=30)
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


def _export_snapshot(request: Request, ctx: AuthenticatedContext, version: str, job_id: str | None):
    state = request.app.state
    source = state.library.policy.authorize(request, ctx, "document_version", version)
    data = state.translation.read(ctx.user, version, job_id=job_id)
    job = data["job"]
    if (not job or job["status"] != "completed" or job["is_simulated"]
        or job["scope"] != "full_document" or job["target_language"] != "vi"
        or not data["blocks"] or data["needs_ocr_pages"]):
        reject("TRANSLATION_NOT_READY", "Cần bản dịch tiếng Việt toàn tài liệu đã hoàn tất.")
    with state.db.connect() as c:
        geometry = {r["id"]: r for r in c.execute(
            """SELECT b.id,b.block_index,b.block_type,p.engine_version FROM document_blocks b
               JOIN document_pages p ON p.id=b.page_id AND p.document_version_id=b.document_version_id
               WHERE b.document_version_id=%s AND b.owner_id=%s""", (version, source["owner_id"])
        )}
    pages = defaultdict(list)
    for block in data["blocks"]:
        meta = geometry.get(block["block_id"])
        if (not meta or meta["engine_version"] not in (ENGINE_VERSION, ENGINE_VERSION + "+cells1")
            or block["is_simulated"]):
            reject("LAYOUT_UNAVAILABLE", "Bố cục bản dịch không còn khớp với bản gốc.")
        pages[block["page_number"]].append({
            **{key: block[key] for key in ("bbox", "source_text", "target_text")},
            "block_index": meta["block_index"], "block_type": meta["block_type"],
        })
    return source, job["id"], dict(pages)


def export_pdf(request: Request, ctx: AuthenticatedContext, version: str, job_id: str | None, paired: bool) -> Response:
    source, selected, pages = _export_snapshot(request, ctx, version, job_id)
    if not _SLOTS.acquire(timeout=8):
        reject("LAYOUT_BUSY", "Máy chủ đang dàn trang. Vui lòng thử lại.", 503)
    try:
        adapter = DesktopPdfExtractionAdapter()
        with adapter.prepare_workspace(request.app.state.library.storage, source["storage_key"], "reader") as folder:
            with (folder / "source.pdf").open("rb") as original:
                if hashlib.file_digest(original, "sha256").hexdigest() != source["content_hash"]:
                    reject("SOURCE_CHANGED", "Phiên bản gốc đã thay đổi.")
            _render("backend.translation.pdf_export", folder, {"paired": paired, "pages": pages}, timeout=120)
            output = folder / "export.pdf"
            if output.stat().st_size > 64 * 1024 * 1024:
                reject("LAYOUT_UNAVAILABLE", "PDF xuất vượt kích thước hỗ trợ.")
            content = output.read_bytes()
    except subprocess.TimeoutExpired:
        reject("LAYOUT_BUSY", "Dàn trang quá thời gian. Vui lòng thử lại.", 503)
    except (OSError, ValueError, ExtractionError, subprocess.SubprocessError):
        reject("LAYOUT_UNAVAILABLE", "Không thể dàn trang PDF mà giữ đầy đủ nội dung.")
    finally:
        _SLOTS.release()
    current = get_current_context(request, request.app.state.db)
    latest, current_job, updated = _export_snapshot(request, current, version, job_id)
    if latest["content_hash"] != source["content_hash"] or current_job != selected or updated != pages:
        reject("SOURCE_CHANGED", "Bản dịch đã thay đổi. Vui lòng tải lại.")
    doc = request.app.state.library.policy.authorize(request, current, "document", source["document_id"])
    filename = Path(doc["original_filename"]).stem + ("-EN-VI.pdf" if paired else "-VI.pdf")
    return Response(content, media_type="application/pdf", headers={
        "Cache-Control": "private, no-store",
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
    })
