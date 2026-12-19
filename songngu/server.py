"""Loopback HTTP API and composition root for the desktop reader."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import sys
import tempfile
import time
from contextlib import asynccontextmanager
from hashlib import sha256
from pathlib import Path
from typing import Annotated, Literal, cast
from urllib.parse import unquote

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from songngu.books import backup as book_backup
from songngu.books.catalog import Book, BookNotFound, BookRemoving, PageOutOfRange, PageRecord
from songngu.books.storage import get_json, write_json
from songngu.config import ROOT, Settings, configure_assets
from songngu.pdf import pages
from songngu.runtime import KEY_REQUIRED, CloudFactory, Runtime
from songngu.translation import key_vault
from songngu.translation.contracts import Glossary, TranslationProvider
from songngu.translation.openai_luna import MODEL, LunaClient, LunaError
from songngu.translation.providers import OfflineTranslation
from songngu.translation.terminology import TERMS

log = logging.getLogger("songngu")
router = APIRouter()


def get_runtime(request: Request) -> Runtime:
    return request.app.state.runtime


Session = Annotated[Runtime, Depends(get_runtime)]


def require_client(runtime: Runtime) -> None:
    if runtime.client is None:
        raise HTTPException(403, KEY_REQUIRED)


async def local_only(request: Request, call_next):
    host = request.headers.get("host", "")
    if (
        not re.fullmatch(r"127\.0\.0\.1(?::\d+)?", host)
        or request.headers.get("origin", f"http://{host}") != f"http://{host}"
        or (request.method != "GET" and request.headers.get("x-songngu") != "1")
        or request.headers.get("sec-fetch-site") == "cross-site"
    ):
        return Response(status_code=403)
    get_runtime(request).last_seen = time.monotonic()
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
        "frame-ancestors 'none'; object-src 'none'; base-uri 'none'"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@router.get("/api/books")
async def books(runtime: Session):
    ordered = sorted(
        runtime.library.books.values(), key=lambda book: book.meta.get("modified", 0), reverse=True
    )
    return [book.summary(runtime.active_page(book)) for book in ordered]


@router.get("/api/desktop/about")
async def desktop_about():
    from songngu.desktop_updates import metadata

    return metadata()


@router.post("/api/desktop/check-update")
async def desktop_check_update():
    from songngu.desktop_updates import check_update

    return await asyncio.to_thread(check_update)


class BackupSelection(BaseModel, extra="forbid"):
    ids: list[str] = Field(min_length=1, max_length=2000)


class BackupDownload(FileResponse):
    """Release the temporary archive even if the reader cancels the download."""

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            Path(self.path).unlink(missing_ok=True)


@router.post("/api/backups/export")
async def backup_books(selection: BackupSelection, runtime: Session):
    keys = set(selection.ids)
    if len(keys) != len(selection.ids):
        raise HTTPException(400, "Mỗi cuốn sách chỉ được chọn một lần.")
    docs = [runtime.library.get(key) for key in selection.ids]
    if (
        keys & runtime.exports
        or any(k in keys for k, _ in runtime.edits)
        or (runtime.working and runtime.working[0] in keys)
        or any(doc.pending(runtime.client is not None) for doc in docs)
    ):
        raise HTTPException(409, "Hãy tạm dừng dịch và đợi thao tác hiện tại hoàn tất trước khi sao lưu.")
    runtime.exports.update(keys)
    path = None
    try:
        with tempfile.NamedTemporaryFile(dir=runtime.settings.data, suffix=".zip", delete=False) as file:
            path = Path(file.name)
        await asyncio.to_thread(book_backup.write_archive, path, [doc.folder for doc in docs])
        response = BackupDownload(
            path, filename=time.strftime("SongNgu-%Y-%m-%d.zip"), media_type="application/zip"
        )
        path = None  # The response now owns the temporary ZIP.
        return response
    except book_backup.InvalidBackup as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError:
        raise HTTPException(507, "Không tạo được tệp sao lưu. Hãy kiểm tra dung lượng ổ đĩa.") from None
    finally:
        runtime.exports.difference_update(keys)
        if path is not None:
            path.unlink(missing_ok=True)


@router.post("/api/backups/import")
async def restore_books(request: Request, runtime: Session):
    try:
        with tempfile.TemporaryDirectory(dir=runtime.settings.data, prefix=".restore-") as tmp:
            staging = Path(tmp)
            path = staging / "upload.zip"
            with path.open("xb") as file:
                async for chunk in request.stream():
                    if file.tell() + len(chunk) > book_backup.MAX_ARCHIVE:
                        raise HTTPException(413, "Tệp ZIP vượt giới hạn 16 GB.")
                    file.write(chunk)
            items = await runtime.pdf.run(book_backup.unpack_archive, path, staging)
            return runtime.library.install_restored(staging, items)
    except book_backup.InvalidBackup as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError:
        raise HTTPException(
            507, "Không thể khôi phục. Hãy kiểm tra dung lượng và quyền ghi thư viện."
        ) from None


@router.get("/api/ping")
async def ping():
    return {"app": "SongNgu"}


@router.get("/api/openai")
async def openai_status(runtime: Session):
    return {
        "connected": runtime.client is not None,
        "persistent": runtime.settings.key_path.is_file(),
        "model": MODEL,
        "problem": runtime.key_error,
    }


@router.post("/api/openai")
async def configure(request: Request, runtime: Session):
    # Do not put the secret in a validation exception, URL, access log or book metadata.
    try:
        if not 0 < int(request.headers.get("content-length", "0")) <= 4096:
            raise ValueError()
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, RecursionError):
        raise HTTPException(400, "Dữ liệu khóa API không hợp lệ.") from None
    async with runtime.key_lock:
        try:
            if body.get("action") == "forget":
                runtime.disconnect()
            elif body.get("action") == "connect":
                key = body.get("key")
                if not isinstance(key, str) or not 12 <= len(key.strip()) <= 2048:
                    raise LunaError("invalid_key")
                await runtime.connect(key.strip(), remember=body.get("remember") is True)
            else:
                raise HTTPException(400, "Thao tác không hợp lệ.")
        except (LunaError, key_vault.VaultError) as exc:
            raise HTTPException(400, str(exc)) from None
        runtime.key_error = ""
        return await openai_status(runtime)


@router.get("/api/terms")
async def list_terms(runtime: Session):
    return {"default": TERMS, "custom": get_json(runtime.settings.data / "terms.json", Glossary())}


class Term(BaseModel):
    en: str = Field(min_length=1, max_length=128)
    vi: str = Field(max_length=260)


@router.post("/api/terms")
async def change_term(term: Term, runtime: Session):
    en, vi = " ".join(term.en.lower().split()), " ".join(term.vi.split())
    if not re.search("[a-z]", en):
        raise HTTPException(400, "Hãy nhập thuật ngữ tiếng Anh.")
    terms = get_json(runtime.settings.data / "terms.json", Glossary())
    if vi:
        terms[en] = vi
    else:
        terms.pop(en, None)
    write_json(runtime.settings.data / "terms.json", terms)
    return terms


class Recompile(BaseModel):
    page: int | None = Field(default=None, strict=True)
    include_edited: bool = Field(default=False, strict=True)


@router.post("/api/books/{key}/refresh")
async def refresh(key: str, runtime: Session, options: Recompile | None = None):
    doc = runtime.library.get(key)
    options = options or Recompile()
    target = options.page
    if target is not None:
        doc.check(target)
    if doc.cloud:
        require_client(runtime)
    if (
        key in runtime.exports
        or any(k == key for k, _ in runtime.edits)
        or (
            runtime.working and runtime.working[0] == key and (target is None or runtime.working[1] == target)
        )
    ):
        raise HTTPException(409, "Hãy đợi trang đang xử lý hoàn tất rồi thử lại.")
    if doc.meta.get("rebuild") and not (doc.meta.get("paused") or doc.errors):
        raise HTTPException(409, "App đang dịch lại. Hãy đợi hoàn tất.")
    doc.queue_refresh(target, options.include_edited)
    runtime.select(doc)
    return runtime.details(doc)


def luna_copy_id(key):
    return sha256(("luna:" + key).encode()).hexdigest()


@router.post("/api/books/{key}/luna")
async def luna_copy(key: str, runtime: Session):
    """Translate the original, leaving a legacy book and its corrections intact."""
    doc = runtime.library.get(key)
    require_client(runtime)
    if doc.cloud or doc.meta.get("sample"):
        raise HTTPException(409, "Hãy mở một bản ngoại tuyến trong thư viện.")
    new_id = luna_copy_id(key)
    runtime.library.check_available(new_id)
    if new_id not in runtime.library.books:
        folder = runtime.settings.data / new_id
        folder.mkdir(exist_ok=True)
        try:
            os.link(doc.folder / "source.pdf", folder / "source.pdf")
        except OSError:
            if not (folder / "source.pdf").exists():
                shutil.copyfile(doc.folder / "source.pdf", folder / "source.pdf")
        runtime.library.books[new_id] = Book(
            folder,
            dict(
                title=doc.meta["title"] + " · Lexora AI", pages=doc.count, toc=doc.meta["toc"], engine=MODEL
            ),
        )
    copy = runtime.library.books[new_id]
    runtime.select(copy)
    return runtime.details(copy)


@router.post("/api/import")
async def upload(request: Request, runtime: Session, sample: bool = False):
    digest = sha256()
    if sample:
        path = ROOT / "sample.pdf"
        digest.update(path.read_bytes())
        title = "Light and Color"
    else:
        active = runtime.client
        selected = request.headers.get("x-engine")
        if selected and selected != (MODEL if active else "offline"):
            raise HTTPException(409, "Chế độ dịch đã đổi. Hãy kiểm tra nút OpenAI rồi mở lại PDF.")
        title = Path(unquote(request.headers.get("X-Name", "Tai-lieu.pdf"))).stem.strip()[:240] or "Tài liệu"
        with tempfile.NamedTemporaryFile(dir=runtime.settings.data, suffix=".pdf", delete=False) as f:
            path = Path(f.name)
    try:
        if not sample:
            with path.open("wb") as file:
                async for chunk in request.stream():
                    if file.tell() + len(chunk) > runtime.settings.max_pdf_bytes:
                        raise HTTPException(413, "Tệp vượt quá 1 GB. Hãy tách thành các phần nhỏ hơn.")
                    digest.update(chunk)
                    file.write(chunk)
            with path.open("rb") as f:
                if b"%PDF-" not in f.read(1024):
                    raise HTTPException(400, "Hãy chọn một tệp PDF hợp lệ.")
        key = digest.hexdigest()
        if not sample and active:
            key = luna_copy_id(key)
        runtime.library.check_available(key)
        if key not in runtime.library.books:
            try:
                info = await runtime.pdf.run(pages.inspect, path)
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from None
            except Exception as exc:
                log.warning("Cannot inspect PDF (%s)", type(exc).__name__)
                raise HTTPException(400, "Không mở được PDF. Hãy kiểm tra tệp gốc.") from None
            runtime.library.check_available(key)
            if key not in runtime.library.books:
                if not sample and active is not runtime.client:
                    raise HTTPException(409, "Khóa API đã thay đổi. Vui lòng mở lại tệp.")
                folder = runtime.settings.data / key
                folder.mkdir(exist_ok=True)
                if sample:
                    shutil.copyfile(path, folder / "source.pdf")
                else:
                    path.replace(folder / "source.pdf")
                runtime.library.books[key] = Book(
                    folder,
                    dict(
                        **info,
                        title=title,
                        sample=sample,
                        engine=MODEL if not sample and active else "offline",
                    ),
                )
        doc = runtime.library.books[key]
        runtime.select(doc)
        return runtime.details(doc)
    finally:
        if not sample:
            path.unlink(missing_ok=True)


@router.post("/api/books/{key}/open")
async def reopen(key: str, runtime: Session):
    doc = runtime.library.get(key)
    runtime.select(doc)
    return runtime.details(doc)


@router.get("/api/books/{key}/status")
async def status(key: str, page: int, runtime: Session):
    doc = runtime.library.get(key)
    doc.check(page)
    doc.focus = page
    return {
        **doc.summary(runtime.active_page(doc)),
        "ready": page in doc.done,
        "previous": doc.previous_available(page),
    }


class ReaderState(BaseModel):
    page: int
    state: dict


@router.post("/api/books/{key}/state")
async def save(key: str, state: ReaderState, runtime: Session):
    doc = runtime.library.get(key)
    doc.check(state.page)
    doc.meta.update(state=state.state, page=state.page)
    doc.save()
    return {"ok": True}


class OrganizeBook(BaseModel, extra="forbid"):
    title: str | None = None
    pinned: bool | None = Field(default=None, strict=True)


@router.post("/api/books/{key}/organize")
async def organize(key: str, body: OrganizeBook, runtime: Session):
    doc = runtime.library.get(key)
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(400, "Hãy nhập tên tài liệu hoặc chọn ghim.")
    if body.title is not None:
        # Reserve room for language, page and extension in the exported filename.
        title = body.title.strip()
        if not title or len(title.encode("utf-16-le")) > 440:
            raise HTTPException(400, "Hãy nhập tên tài liệu từ 1 đến 220 ký tự.")
        if (
            re.search(r'[<>:"/\\|?*\x00-\x1f]', body.title)
            or title.endswith(".")
            or re.fullmatch(
                r"CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]",
                title.partition(".")[0].rstrip(),
                re.I,
            )
        ):
            raise HTTPException(400, "Tên tài liệu không hợp lệ để lưu tệp trên Windows.")
        changes["title"] = title
    doc.meta.update(changes)
    doc.save()
    return doc.summary(runtime.active_page(doc))


@router.post("/api/books/{key}/{action}")
async def action(key: str, action: Literal["pause", "resume", "retry", "remove"], runtime: Session):
    doc = runtime.library.get(key)
    if action in ("resume", "retry") and key in runtime.exports:
        raise HTTPException(409, "Hãy đợi xuất tệp xong trước khi tiếp tục dịch.")
    if action == "remove":
        if key in runtime.exports or any(k == key for k, _ in runtime.edits):
            raise HTTPException(409, "Hãy đợi app lưu thay đổi hoặc xuất tệp xong.")
        try:
            await runtime.remove(doc)
        except OSError:
            raise HTTPException(409, "Tệp đang được sử dụng. Hãy thử lại.") from None
        return {"ok": True}
    if action != "pause" and doc.cloud:
        require_client(runtime)
        doc.meta.pop("problem", None)
    doc.meta["paused"] = action == "pause"
    if action == "retry":
        doc.errors.clear()
    runtime.select(doc)
    return doc.summary(runtime.active_page(doc))


def presentation(record: PageRecord) -> dict[str, object]:
    return {
        "vi": record["vi"],
        "issues": record["issues"],
        "edited": record["edited"],
        "crop": record["crop"],
        "boxes": record["boxes"],
        "ocr": record["ocr"],
        "version": record["version"],
        "en": [b["text"] for b in record["blocks"]],
    }


@router.get("/api/books/{key}/page/{num}")
async def read_page(key: str, num: int, runtime: Session):
    doc = runtime.library.get(key)
    doc.check(num)
    if num not in doc.done and not doc.previous_available(num):
        raise HTTPException(409, "Trang đang được dịch.")
    path = doc.page_path(num)
    record = cast(PageRecord, get_json(path))
    if (
        record.get("layout_version") != pages.LAYOUT_VERSION
        and num in doc.done
        and (key, num) not in runtime.edits
        and key not in runtime.exports
    ):
        # Refresh obsolete layout warnings locally. Never queue a translation,
        # revive a paused job, or overwrite a concurrent edit/recompile.
        version = record["version"]
        checked = await runtime.pdf.assess(doc.folder, num, record.copy())
        if runtime.library.books.get(key) is not doc:
            raise HTTPException(404, "Tài liệu không còn trong thư viện.")
        record = cast(PageRecord, get_json(path))
        if (
            num in doc.done
            and (key, num) not in runtime.edits
            and key not in runtime.exports
            and record["version"] == version
        ):
            write_json(path, checked)
            doc.update_review(num, checked)
            doc.save()
            record = checked
    return presentation(record)


@router.get("/api/books/{key}/image/{num}/{lang}")
async def render(key: str, num: int, lang: Literal["en", "vi"], runtime: Session, width: int = 1350):
    doc = runtime.library.get(key)
    doc.check(num)
    if lang == "vi" and num not in doc.done and not doc.previous_available(num):
        raise HTTPException(409, "Trang đang được dịch.")
    try:
        data = await runtime.pdf.run(pages.image, doc.folder, num, lang, min(3750, max(width, 128)))
    except Exception as exc:
        log.warning("Cannot render PDF page (%s)", type(exc).__name__)
        raise HTTPException(422, "Không dựng được trang PDF này.") from None
    return Response(content=data, media_type="image/png")


class Correction(BaseModel):
    index: int = Field(ge=0)
    translation: str = Field(min_length=1, max_length=40000)
    version: int


@router.post("/api/books/{key}/page/{num}/edit")
async def edit(key: str, num: int, body: Correction, runtime: Session):
    doc = runtime.library.get(key)
    doc.check(num)
    path = doc.page_path(num)
    record = cast(PageRecord, get_json(path))
    if not record or body.index >= len(record["vi"]) or not body.translation.strip():
        raise HTTPException(400, "Chọn một đoạn và nhập bản dịch.")
    if (
        num not in doc.done
        or (key, num) in runtime.edits
        or record["version"] != body.version
        or key in runtime.exports
    ):
        raise HTTPException(409, "Trang đang được cập nhật hoặc xuất. Vui lòng mở lại trang.")
    runtime.edits.add((key, num))
    try:
        record["vi"][body.index] = body.translation.strip()
        if body.index not in record["edited"]:
            record["edited"].append(body.index)
        record = await runtime.pdf.assess(doc.folder, num, record)
        memory = get_json(doc.memory_path, Glossary())
        memory[record["blocks"][body.index]["text"]] = body.translation.strip()
        write_json(doc.memory_path, memory)
        runtime.workflow.remember(doc, num, record)
        return presentation(record)
    finally:
        runtime.edits.remove((key, num))


@router.get("/api/books/{key}/export/{lang}")
async def export(key: str, lang: Literal["vi", "both"], runtime: Session, page: int | None = None):
    doc = runtime.library.get(key)
    if page is not None:
        doc.check(page)
    numbers = [page] if page is not None else list(range(1, doc.count + 1))
    if not doc.done.issuperset(numbers):
        raise HTTPException(409, "Hãy đợi dịch xong hoặc chọn xuất trang hiện tại.")
    if key in runtime.exports or any(k == key for k, _ in runtime.edits):
        raise HTTPException(409, "Vui lòng chờ thao tác trước hoàn tất.")
    runtime.exports.add(key)
    path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=runtime.settings.data) as file:
            path = Path(file.name)
        meta = dict(doc.meta)
        if not meta["toc"]:
            meta["toc"] = doc.outline()
        await runtime.pdf.run(pages.export, doc.folder, path, lang, numbers, meta)
        name = doc.meta["title"] + (" - EN VI" if lang == "both" else " - VI")
        if page:
            name += f" - {page}"
        return FileResponse(
            path,
            filename=name + ".pdf",
            media_type="application/pdf",
            background=BackgroundTask(path.unlink, missing_ok=True),
        )

    except Exception as exc:
        if path is not None:
            path.unlink(missing_ok=True)
        log.warning("Cannot export PDF (%s)", type(exc).__name__)
        raise HTTPException(500, "Không thể xuất PDF. Hãy thử xuất riêng trang hiện tại.") from None
    finally:
        runtime.exports.remove(key)


def create_app(
    settings: Settings | None = None,
    *,
    offline: TranslationProvider | None = None,
    cloud_factory: CloudFactory = LunaClient,
) -> FastAPI:
    settings = Settings.from_environment() if settings is None else settings
    assets = configure_assets()

    def load_offline():
        from songngu.translation.translator import Translator

        return Translator(assets / "models")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        runtime = Runtime(
            settings, offline if offline is not None else OfflineTranslation(load_offline), cloud_factory
        )
        app.state.runtime = runtime
        async with runtime.serve():
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.middleware("http")(local_only)
    app.include_router(router)

    @app.exception_handler(BookNotFound)
    async def book_not_found(request: Request, exc: BookNotFound):
        return JSONResponse({"detail": "Không tìm thấy tài liệu trong thư viện."}, status_code=404)

    @app.exception_handler(PageOutOfRange)
    async def invalid_page(request: Request, exc: PageOutOfRange):
        return JSONResponse({"detail": "Số trang không hợp lệ."}, status_code=404)

    @app.exception_handler(BookRemoving)
    async def removing(request: Request, exc: BookRemoving):
        return JSONResponse({"detail": "Tệp đang được sử dụng. Hãy thử lại."}, status_code=409)

    if getattr(sys, "frozen", False):
        from songngu.reader_assets import ASSETS

        @app.get("/{filename:path}")
        async def bundled_reader(filename: str):
            asset = ASSETS.get(filename or "index.html")
            if asset is None:
                raise HTTPException(404)
            media_type, content = asset
            return Response(content=content, media_type=media_type)
    else:
        app.mount("/", StaticFiles(directory=ROOT / "frontend" / "desktop", html=True), name="web")
    return app


app = create_app()
