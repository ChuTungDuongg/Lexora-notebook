"""Local PDF library, translation scheduler and reader API."""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from hashlib import sha256
import logging
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time
from typing import Literal
from urllib.parse import unquote

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("SONGNGU_DATA", Path(os.environ["LOCALAPPDATA"]) / "SongNgu" / "library")).absolute()
# The Windows OCR runtime opens language files through a narrow-character
# path. Resolve the bundled data relative to a fixed process directory so
# Vietnamese installation paths work even when NTFS short names are disabled.
ASSETS_ROOT = ROOT
if getattr(sys, "frozen", False):
    os.chdir(ROOT)
    ASSETS_ROOT = Path(".")
os.environ["TESSDATA_PREFIX"] = str(ASSETS_ROOT / "tessdata")

import pages
import book_backup
from pages import get_json, write_json
import key_vault
from openai_luna import LunaClient, LunaError, MODEL
from medical_pipeline import TERMS, translate_medical

last_seen = time.monotonic()
log = logging.getLogger("songngu")
library = {}
preferred = None
working = None
exports = set()
edits = set()
translator = None
client = None
key_error = ""
MAX_SIZE = 1024**3
KEY_REQUIRED = "Kết nối lại OpenAI để tiếp tục bản GPT-6 Luna."


def busy():
    return bool(working or exports or edits or any(doc.pending() for doc in library.values()))


def pdf_job(func, *args):
    return asyncio.get_running_loop().run_in_executor(pdf_pool, func, *args)


def translate(texts, terms=None):
    global translator
    if not texts:
        return []
    if translator is None:
        from translator import Translator
        translator = Translator(ASSETS_ROOT / "models")
    result = translator.translate(texts, terms=terms)
    if len(result) != len(texts) or any(not x.strip() for x in result):
        raise ValueError("Incomplete translation")
    return result


def require_client():
    if client is None:
        raise HTTPException(403, KEY_REQUIRED)
    return client


def key_path():
    return DATA / ".openai.dpapi"


def suspend(doc, message):
    doc.meta.update(paused=True, problem=message)
    doc.save()


def suspend_jobs(message):
    for book in library.values():
        if book.cloud and len(book.done) < book.count:
            suspend(book, message)


class CancelledPage(Exception):
    pass


def remember(doc, number, record):
    """Update the translation review report together with the page cache."""
    write_json(doc.folder / f"{number}.json", record)
    doc.done.add(number)
    queue = doc.meta.get("rebuild", {})
    queue.pop(str(number), None)
    if not queue:
        doc.meta.pop("rebuild", None)
        if doc.meta.pop("pause_after_rebuild", False) and len(doc.done) < doc.count:
            doc.meta["paused"] = True
    if len(doc.done) == doc.count:
        doc.meta.pop("refreshing",None)
    doc.errors.discard(number)
    problems = [i for i, issue in enumerate(record["issues"]) if issue and i not in record["edited"]]
    doc.meta.setdefault("review", {})[str(number)] = problems if record["blocks"] else [-1]
    if not doc.meta["toc"]:
        doc.meta.setdefault("sections", {})[str(number)] = pages.inferred_headings(record["blocks"], record["vi"])
    else:
        for _, title, num in doc.meta["toc"]:
            if num == number:
                for i, b in enumerate(record["blocks"]):
                    if b["text"].casefold() == title.casefold():
                        doc.meta.setdefault("toc_vi", {})[title] = record["vi"][i]
    doc.save()


@dataclass
class Book:
    folder: Path
    meta: dict
    done: set = field(default_factory=set)
    errors: set = field(default_factory=set)
    focus: int = 1
    phase: str = ""
    ahead: tuple | None = None

    @property
    def cloud(self):
        return self.meta.get("engine") == MODEL and not self.meta.get("sample")

    def __post_init__(self):
        self.id = self.folder.name
        self.count = self.meta["pages"]
        self.done = {int(p.stem) for p in self.folder.glob("*.json") if p.stem.isdigit()}
        if self.meta.get("refreshing"):
            self.done.intersection_update(map(int,self.meta.get("review",{})))
        self.done.difference_update(map(int, self.meta.get("rebuild", {})))
        self.errors = set(self.meta.get("errors", [])) - self.done
        self.focus = self.meta.get("page", 1)

    def save(self):
        self.meta["errors"] = sorted(self.errors)
        write_json(self.folder / "book.json", self.meta)

    def pending(self):
        allowed = not self.cloud or client is not None
        return allowed and not self.meta.get("paused") and len(self.done) + len(self.errors) < self.count

    def next_page(self):
        queued = self.meta.get("rebuild", {})
        if queued:
            if str(self.focus) in queued and self.focus not in self.errors:
                return self.focus
            for page in queued:
                if int(page) not in self.errors:
                    return int(page)
        if self.focus not in self.done and self.focus not in self.errors:
            return self.focus
        return next(n for n in range(1, self.count+1) if n not in self.done and n not in self.errors)

    def check(self, page):
        if not 1 <= page <= self.count:
            raise HTTPException(404, "Số trang không hợp lệ.")

    def previous_available(self, page):
        return (str(page) in self.meta.get("rebuild", {}) and
                (self.folder / f"{page}.json").is_file())

    def summary(self):
        return dict(id=self.id, title=self.meta["title"], pages=self.count, done=len(self.done),
                    pinned=self.meta.get("pinned", False),
                    engine=MODEL if self.cloud else "offline",
                    phase=self.phase, problem=self.meta.get("problem", ""),
                    rebuilding=len(self.meta.get("rebuild", {})),
                    page=self.meta.get("page", 1), sample=self.meta.get("sample", False),
                    paused=self.meta.get("paused", False), errors=sorted(self.errors),
                    modified=self.meta.get("modified", 0), active=working[1] if working and working[0] == self.id else 0,
                    review={n:ids for n,ids in self.meta.get("review",{}).items() if ids},
                    toc_count=len(self.meta.get("toc_vi", {}))+len(self.meta.get("sections", {})))

    def details(self):
        return {**self.summary(), "state": self.meta.get("state", {}), "toc": [
            [level, self.meta.get("toc_vi", {}).get(title, title), num]
            for level, title, num in self.meta["toc"]] or [
            [level,title,int(num)] for num, sections in sorted(self.meta.get("sections",{}).items(),key=lambda e:int(e[0]))
            for level,title in sections]}


def book_for(key):
    if key not in library:
        raise HTTPException(404, "Không tìm thấy tài liệu trong thư viện.")
    return library[key]


def select(doc):
    global preferred
    preferred = doc.id
    doc.meta["modified"] = time.time()
    doc.save()
    wake.set()


async def translate_page(doc, number, active):
    loop = asyncio.get_running_loop()
    def stage(name):
        if library.get(doc.id) is not doc or doc.meta.get("paused") or active is not client:
            raise CancelledPage()
        doc.phase = name

    doc.phase = "extract"
    if doc.ahead and doc.ahead[0] == number:
        blocks = doc.ahead[1]
    else:
        blocks = await pdf_job(pages.extract, doc.folder, number)
    doc.ahead = None
    if library.get(doc.id) is not doc:
        return
    old = get_json(doc.folder / f"{number}.json", {})
    rebuilding = str(number) in doc.meta.get("rebuild", {})
    replace_edits = doc.meta.get("rebuild", {}).get(str(number), False)
    if old.get("blocks") and not blocks and rebuilding:
        raise ValueError("Empty page after extraction")
    # A layout update can combine old split rows. Keep existing paragraph IDs
    # for highlighted or manually corrected pages when recompiling them.
    if rebuilding and old.get("blocks") and any("\x07" in b["text"] for b in old["blocks"]):
        marked = doc.meta.get("state", {}).get("highlights", [])
        if (old.get("edited") and not replace_edits) or any(
                str(mark).startswith(f"{number}-") for mark in (marked if isinstance(marked, list) else [])):
            blocks = old["blocks"]
    prior = {(old["blocks"][i]["text"], tuple(old["blocks"][i]["bbox"])):old["vi"][i]
             for i in old.get("edited", []) if not replace_edits}
    edited = []
    known = doc.meta.setdefault("toc_vi", {})
    memory = {} if replace_edits else get_json(doc.folder / "memory.json", {})
    terms = get_json(DATA / "terms.json", {})
    values = [prior.get((b["text"], tuple(b["bbox"])), memory.get(b["text"])) for b in blocks]
    todo = [i for i,v in enumerate(values) if not v]
    if not doc.cloud:
        doc.phase = "draft"
        translated = await loop.run_in_executor(model_pool, translate,
                                                [blocks[i]["text"] for i in todo], terms)
        for i, value in zip(todo, translated, strict=True):
            values[i] = value
    else:
        if not active:
            raise CancelledPage()
        stage("extract")
        headings = [title[:160] for _, title, num in doc.meta["toc"] if num <= number]
        context = {"section": headings[-2:]}
        if todo:
            previous = get_json(doc.folder / f"{number-1}.json", {})
            if previous.get("blocks"):
                context["preceding"] = previous["blocks"][-1]["text"][-450:]
                if len(previous["blocks"])-1 not in previous["edited"]:
                    context["preceding_vi"] = previous["vi"][-1][-500:]
            if number < doc.count:
                try:
                    following = await pdf_job(pages.extract, doc.folder, number+1)
                    doc.ahead = (number+1, following)
                    if following:
                        context["following"] = following[0]["text"][:450]
                except Exception:
                    pass  # A damaged adjacent page must not block the current page.
            translated = await loop.run_in_executor(model_pool, lambda: translate_medical(
                active, [blocks[i] for i in todo], terms, context=context, on_stage=stage))
            for i, value in zip(todo, translated, strict=True):
                values[i] = value
        stage("layout")

    for i, b in enumerate(blocks):
        key = b["text"], tuple(b["bbox"])
        if key in prior:
            values[i] = prior[key]
            edited.append(i)
    lookup = {b["text"].casefold(): t for b, t in zip(blocks, values)}
    outline = {}
    for _, title, target in doc.meta["toc"]:
        if target == number and title.casefold() in lookup:
            outline[title] = lookup[title.casefold()]
    missing = list(dict.fromkeys(title for _, title, target in doc.meta["toc"]
                                 if target == number and title not in outline and
                                 (rebuilding or title not in known)))
    if missing and doc.cloud:
        labels = await loop.run_in_executor(model_pool, lambda: translate_medical(
            active, [{"text": title} for title in missing], terms,
            context={"type": "Mục lục", "section": headings[-2:]}, on_stage=stage))
        outline.update(zip(missing, labels, strict=True))
    elif missing:
        labels = await loop.run_in_executor(model_pool, translate, missing, terms)
        outline.update(zip(missing, labels, strict=True))
    doc.phase = "layout"
    record = await pdf_job(pages.assess, doc.folder, number,
                           {"blocks": blocks, "vi": values, "edited": edited,
                            "version":old.get("version",0)})
    if library.get(doc.id) is doc:
        if replace_edits and old.get("edited"):
            # Keep the previous manual version locally. Never remove the only
            # readable copy during extraction, translation or layout.
            write_json(doc.folder / f"{number}.before-refresh.json", old)
            stored = get_json(doc.folder / "memory.json", {})
            for i in old["edited"]:
                source = old["blocks"][i]["text"]
                if stored.get(source) == old["vi"][i]:
                    stored.pop(source)
            write_json(doc.folder / "memory.json", stored)
        known.update(outline)
        remember(doc, number, record)


async def worker():
    global working, client, key_error
    while True:
        ordered = sorted(library.values(), key=lambda d: (d.id == preferred, d.meta.get("modified", 0)), reverse=True)
        doc = next((d for d in ordered if d.pending()), None)
        if doc is None:
            wake.clear()
            await wake.wait()
            continue
        number = doc.next_page()
        working = doc.id, number
        active = client
        try:
            await translate_page(doc, number, active)
        except CancelledPage:
            pass
        except LunaError as exc:
            if active is client:
                if exc.code in {"invalid_key", "access_denied", "model_unavailable"}:
                    client = None
                    key_error = str(exc)
                if exc.code in {"incomplete", "invalid_response", "refused", "bad_request"}:
                    if library.get(doc.id) is doc:
                        suspend(doc, str(exc))
                else:
                    suspend_jobs(str(exc))
        except Exception as e:
            log.warning("Translation failed on page %d (%s)", number, type(e).__name__)
            if library.get(doc.id) is doc and number not in doc.done:
                doc.errors.add(number)
                if len(doc.errors) >= 3:
                    doc.meta["paused"] = True
                doc.save()
        finally:
            working = None
            active = None
            doc.phase = ""
            await asyncio.sleep(0.015)


@asynccontextmanager
async def lifespan(app):
    global pdf_pool, model_pool, wake, preferred, client, key_error, key_lock
    DATA.mkdir(parents=True, exist_ok=True)
    pdf_pool = ThreadPoolExecutor(1, "PDF")
    model_pool = ThreadPoolExecutor(1, "EN-VI")
    wake = asyncio.Event()
    key_lock = asyncio.Lock()
    client = None
    key_error = ""
    try:
        saved = key_vault.load_key(key_path())
        if saved:
            client = LunaClient(saved)
        del saved
    except (key_vault.VaultError, LunaError) as exc:
        key_error = str(exc)
    library.clear()
    preferred = None
    for file in DATA.glob("*/book.json"):
        try:
            if (file.parent/"source.pdf").is_file() and re.fullmatch("[a-f0-9]{64}", file.parent.name):
                doc = Book(file.parent, get_json(file))
                library[doc.id] = doc
                if doc.cloud and len(doc.done) < doc.count and not client:
                    suspend(doc, key_error or KEY_REQUIRED)
        except (ValueError, KeyError, OSError):
            log.warning("Cannot open a library entry")
    task = asyncio.create_task(worker())
    try:
        yield
    finally:
        client = None
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        for pool in (model_pool, pdf_pool):
            pool.shutdown(wait=True, cancel_futures=True)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def local_only(request: Request, call_next):
    global last_seen
    host = request.headers.get("host", "")
    if (not re.fullmatch(r"127\.0\.0\.1(?::\d+)?", host)
            or request.headers.get("origin", f"http://{host}") != f"http://{host}"
            or (request.method != "GET" and request.headers.get("x-songngu") != "1")
            or request.headers.get("sec-fetch-site") == "cross-site"):
        return Response(status_code=403)
    last_seen = time.monotonic()
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
        "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.get("/api/books")
async def books():
    return [d.summary() for d in sorted(library.values(), key=lambda d: d.meta.get("modified", 0), reverse=True)]


class BackupSelection(BaseModel, extra="forbid"):
    ids: list[str] = Field(min_length=1, max_length=2000)


class BackupDownload(FileResponse):
    """Release the temporary archive even if the reader cancels the download."""

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            Path(self.path).unlink(missing_ok=True)


@app.post("/api/backups/export")
async def backup_books(selection: BackupSelection):
    keys = set(selection.ids)
    if len(keys) != len(selection.ids):
        raise HTTPException(400, "Mỗi cuốn sách chỉ được chọn một lần.")
    docs = [book_for(key) for key in selection.ids]
    if (keys & exports or any(k in keys for k, _ in edits) or (working and working[0] in keys)
            or any(doc.pending() for doc in docs)):
        raise HTTPException(409, "Hãy tạm dừng dịch và đợi thao tác hiện tại hoàn tất trước khi sao lưu.")
    exports.update(keys)
    path = None
    try:
        with tempfile.NamedTemporaryFile(dir=DATA, suffix=".zip", delete=False) as file:
            path = Path(file.name)
        await asyncio.to_thread(book_backup.write_archive, path, [doc.folder for doc in docs])
        response = BackupDownload(path, filename=time.strftime("SongNgu-%Y-%m-%d.zip"),
                                  media_type="application/zip")
        path = None  # The response now owns the temporary ZIP.
        return response
    except book_backup.InvalidBackup as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError:
        raise HTTPException(507, "Không tạo được tệp sao lưu. Hãy kiểm tra dung lượng ổ đĩa.") from None
    finally:
        exports.difference_update(keys)
        if path is not None:
            path.unlink(missing_ok=True)


def install_books(staging, items):
    # No awaits during publication. Concurrent imports can only see complete books.
    new = {key: Book(staging / key, meta) for key, meta in items.items()
           if key not in library and not os.path.lexists(DATA / key)}
    moved = []
    try:
        for doc in new.values():
            doc.folder = doc.folder.rename(DATA / doc.id)
            moved.append(doc)
    except OSError:
        for doc in reversed(moved):
            doc.folder.rename(staging / doc.id)
        raise
    library.update(new)
    return {"imported": len(new), "skipped": len(items) - len(new),
            "paused": sum(bool(doc.meta["paused"]) for doc in new.values())}


@app.post("/api/backups/import")
async def restore_books(request: Request):
    try:
        with tempfile.TemporaryDirectory(dir=DATA, prefix=".restore-") as tmp:
            staging = Path(tmp)
            path = staging / "upload.zip"
            with path.open("xb") as file:
                async for chunk in request.stream():
                    if file.tell() + len(chunk) > book_backup.MAX_ARCHIVE:
                        raise HTTPException(413, "Tệp ZIP vượt giới hạn 16 GB.")
                    file.write(chunk)
            items = await pdf_job(book_backup.unpack_archive, path, staging)
            return install_books(staging, items)
    except book_backup.InvalidBackup as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError:
        raise HTTPException(507, "Không thể khôi phục. Hãy kiểm tra dung lượng và quyền ghi thư viện.") from None


@app.get("/api/ping")
async def ping():
    return {"app": "SongNgu"}


@app.get("/api/openai")
async def openai_status():
    return {"connected": client is not None, "persistent": key_path().is_file(),
            "model": MODEL, "problem": key_error}


@app.post("/api/openai")
async def configure(request: Request):
    global client, key_error
    # Do not put the secret in a validation exception, URL, access log or book metadata.
    try:
        if not 0 < int(request.headers.get("content-length", "0")) <= 4096:
            raise ValueError()
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, RecursionError):
        raise HTTPException(400, "Dữ liệu khóa API không hợp lệ.") from None
    async with key_lock:
        try:
            if body.get("action") == "forget":
                key_vault.clear_key(key_path())
                client = None
                suspend_jobs(KEY_REQUIRED)
            elif body.get("action") == "connect":
                key = body.get("key")
                if not isinstance(key, str) or not 12 <= len(key.strip()) <= 2048:
                    raise LunaError("invalid_key")
                new = LunaClient(key.strip())
                await asyncio.to_thread(new.check)
                if body.get("remember") is True:
                    key_vault.save_key(key_path(), key.strip())
                else:
                    key_vault.clear_key(key_path())
                if client is not None:
                    suspend_jobs("Đã thay khóa. Chọn tiếp tục để dùng khóa mới.")
                client = new
            else:
                raise HTTPException(400, "Thao tác không hợp lệ.")
        except (LunaError, key_vault.VaultError) as exc:
            raise HTTPException(400, str(exc)) from None
        key_error = ""
        return await openai_status()


@app.get("/api/terms")
async def list_terms():
    return {"default": TERMS, "custom":get_json(DATA/"terms.json", {})}


class Term(BaseModel):
    en: str = Field(min_length=1, max_length=128)
    vi: str = Field(max_length=260)


@app.post("/api/terms")
async def change_term(term: Term):
    en, vi = " ".join(term.en.lower().split()), " ".join(term.vi.split())
    if not re.search("[a-z]", en):
        raise HTTPException(400,"Hãy nhập thuật ngữ tiếng Anh.")
    terms = get_json(DATA/"terms.json", {})
    if vi:
        terms[en] = vi
    else:
        terms.pop(en,None)
    write_json(DATA/"terms.json",terms)
    return terms


class Recompile(BaseModel):
    page: int | None = Field(default=None, strict=True)
    include_edited: bool = Field(default=False, strict=True)


@app.post("/api/books/{key}/refresh")
async def refresh(key: str, options: Recompile | None = None):
    doc = book_for(key)
    options = options or Recompile()
    target = options.page
    if target is not None:
        doc.check(target)
    if doc.cloud:
        require_client()
    if key in exports or any(k == key for k, _ in edits) or (
            working and working[0] == key and (target is None or working[1] == target)):
        raise HTTPException(409, "Hãy đợi trang đang xử lý hoàn tất rồi thử lại.")
    if doc.meta.get("rebuild") and not (doc.meta.get("paused") or doc.errors):
        raise HTTPException(409, "App đang dịch lại. Hãy đợi hoàn tất.")
    numbers = [target] if target is not None else range(1, doc.count + 1)
    # A separate persisted queue keeps the previous page and its review
    # available until replacement, even after an interrupted application run.
    if target is not None and doc.meta.get("paused") and len(doc.done) < doc.count:
        doc.meta["pause_after_rebuild"] = True
    if target is None:
        doc.meta.pop("pause_after_rebuild", None)
    doc.meta.setdefault("rebuild", {}).update({str(n): options.include_edited for n in numbers})
    doc.done.difference_update(numbers)
    doc.errors.difference_update(numbers)
    doc.meta.update(paused=False, problem="")
    doc.ahead = None
    doc.focus = target or doc.meta.get("page", 1)
    select(doc)
    return doc.details()


def luna_copy_id(key):
    return sha256(("luna:" + key).encode()).hexdigest()


@app.post("/api/books/{key}/luna")
async def luna_copy(key: str):
    """Translate the original, leaving a legacy book and its corrections intact."""
    doc = book_for(key)
    require_client()
    if doc.cloud or doc.meta.get("sample"):
        raise HTTPException(409, "Hãy mở một bản ngoại tuyến trong thư viện.")
    new_id = luna_copy_id(key)
    if new_id not in library:
        folder = DATA / new_id
        folder.mkdir(exist_ok=True)
        try:
            os.link(doc.folder / "source.pdf", folder / "source.pdf")
        except OSError:
            if not (folder / "source.pdf").exists():
                shutil.copyfile(doc.folder / "source.pdf", folder / "source.pdf")
        library[new_id] = Book(folder, dict(title=doc.meta["title"] + " · GPT-6 Luna",
                                            pages=doc.count, toc=doc.meta["toc"], engine=MODEL))
    copy = library[new_id]
    select(copy)
    return copy.details()


@app.post("/api/import")
async def upload(request: Request, sample: bool = False):
    digest = sha256()
    if sample:
        path = ROOT / "sample.pdf"
        digest.update(path.read_bytes())
        title = "Light and Color"
    else:
        active = client
        selected = request.headers.get("x-engine")
        if selected and selected != (MODEL if active else "offline"):
            raise HTTPException(409, "Chế độ dịch đã đổi. Hãy kiểm tra nút OpenAI rồi mở lại PDF.")
        title = Path(unquote(request.headers.get("X-Name", "Tai-lieu.pdf"))).stem.strip()[:240] or "Tài liệu"
        with tempfile.NamedTemporaryFile(dir=DATA, suffix=".pdf", delete=False) as f:
            path = Path(f.name)
    try:
        if not sample:
            with path.open("wb") as file:
                async for chunk in request.stream():
                    if file.tell() + len(chunk) > MAX_SIZE:
                        raise HTTPException(413, "Tệp vượt quá 1 GB. Hãy tách thành các phần nhỏ hơn.")
                    digest.update(chunk)
                    file.write(chunk)
            with path.open("rb") as f:
                if b"%PDF-" not in f.read(1024):
                    raise HTTPException(400, "Hãy chọn một tệp PDF hợp lệ.")
        key = digest.hexdigest()
        if not sample and active:
            key = luna_copy_id(key)
        if key not in library:
            try:
                info = await pdf_job(pages.inspect, path)
            except ValueError as e:
                raise HTTPException(400, str(e))
            except Exception:
                raise HTTPException(400, "Không mở được PDF. Hãy kiểm tra tệp gốc.")
            if key not in library:
                if not sample and active is not client:
                    raise HTTPException(409, "Khóa API đã thay đổi. Vui lòng mở lại tệp.")
                folder = DATA / key
                folder.mkdir(exist_ok=True)
                if sample:
                    shutil.copyfile(path, folder / "source.pdf")
                else:
                    path.replace(folder / "source.pdf")
                library[key] = Book(folder, dict(**info, title=title, sample=sample,
                                                  engine=MODEL if not sample and active else "offline"))
        doc = library[key]
        select(doc)
        return doc.details()
    finally:
        if not sample:
            path.unlink(missing_ok=True)


@app.post("/api/books/{key}/open")
async def reopen(key: str):
    doc = book_for(key)
    select(doc)
    return doc.details()


@app.get("/api/books/{key}/status")
async def status(key: str, page: int):
    doc = book_for(key)
    doc.check(page)
    doc.focus = page
    return {**doc.summary(), "ready": page in doc.done, "previous": doc.previous_available(page)}


class ReaderState(BaseModel):
    page: int
    state: dict


@app.post("/api/books/{key}/state")
async def save(key: str, state: ReaderState):
    doc = book_for(key)
    doc.check(state.page)
    doc.meta.update(state=state.state, page=state.page)
    doc.save()
    return {"ok": True}


class OrganizeBook(BaseModel, extra="forbid"):
    title: str | None = None
    pinned: bool | None = Field(default=None, strict=True)


@app.post("/api/books/{key}/organize")
async def organize(key: str, body: OrganizeBook):
    doc = book_for(key)
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(400, "Hãy nhập tên tài liệu hoặc chọn ghim.")
    if body.title is not None:
        # Reserve room for language, page and extension in the exported filename.
        title = body.title.strip()
        if not title or len(title.encode("utf-16-le")) > 440:
            raise HTTPException(400, "Hãy nhập tên tài liệu từ 1 đến 220 ký tự.")
        if (re.search(r'[<>:"/\\|?*\x00-\x1f]', body.title)
                or title.endswith(".")
                or re.fullmatch(r"CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]",
                                title.partition(".")[0].rstrip(), re.I)):
            raise HTTPException(400, "Tên tài liệu không hợp lệ để lưu tệp trên Windows.")
        changes["title"] = title
    doc.meta.update(changes)
    doc.save()
    return doc.summary()


@app.post("/api/books/{key}/{action}")
async def action(key: str, action: Literal["pause", "resume", "retry", "remove"]):
    doc = book_for(key)
    if action in ("resume", "retry") and key in exports:
        raise HTTPException(409, "Hãy đợi xuất tệp xong trước khi tiếp tục dịch.")
    if action == "remove":
        if key in exports or any(k == key for k, _ in edits):
            raise HTTPException(409, "Hãy đợi app lưu thay đổi hoặc xuất tệp xong.")
        library.pop(key)
        try:
            await pdf_job(shutil.rmtree, doc.folder)
        except OSError:
            library[key] = doc
            raise HTTPException(409, "Tệp đang được sử dụng. Hãy thử lại.")
        return {"ok": True}
    if action != "pause" and doc.cloud:
        require_client()
        doc.meta.pop("problem", None)
    doc.meta["paused"] = action == "pause"
    if action == "retry":
        doc.errors.clear()
    select(doc)
    return doc.summary()


def presentation(record):
    return {**{k: record[k] for k in ["vi", "issues", "edited", "crop", "boxes", "ocr", "version"]},
            "en": [b["text"] for b in record["blocks"]]}


@app.get("/api/books/{key}/page/{num}")
async def read_page(key: str, num: int):
    doc = book_for(key)
    doc.check(num)
    if num not in doc.done and not doc.previous_available(num):
        raise HTTPException(409, "Trang đang được dịch.")
    path = doc.folder / f"{num}.json"
    record = get_json(path)
    if (record.get("layout_version") != pages.LAYOUT_VERSION and num in doc.done
            and (key, num) not in edits and key not in exports):
        # Refresh obsolete layout warnings locally. Never queue a translation,
        # revive a paused job, or overwrite a concurrent edit/recompile.
        version = record["version"]
        checked = await pdf_job(pages.assess, doc.folder, num, record.copy())
        if library.get(key) is not doc:
            raise HTTPException(404, "Tài liệu không còn trong thư viện.")
        record = get_json(path)
        if (num in doc.done and (key, num) not in edits and key not in exports
                and record["version"] == version):
            write_json(path, checked)
            problems = [i for i, issue in enumerate(checked["issues"])
                        if issue and i not in checked["edited"]]
            doc.meta.setdefault("review", {})[str(num)] = problems if checked["blocks"] else [-1]
            doc.save()
            record = checked
    return presentation(record)


@app.get("/api/books/{key}/image/{num}/{lang}")
async def render(key: str, num: int, lang: Literal["en", "vi"], width: int = 1350):
    doc = book_for(key)
    doc.check(num)
    if lang == "vi" and num not in doc.done and not doc.previous_available(num):
        raise HTTPException(409, "Trang đang được dịch.")
    try:
        data = await pdf_job(pages.image, doc.folder, num, lang, min(3750, max(width, 128)))
    except Exception:
        raise HTTPException(422, "Không dựng được trang PDF này.")
    return Response(content=data, media_type="image/png")


class Correction(BaseModel):
    index: int = Field(ge=0)
    translation: str = Field(min_length=1, max_length=40000)
    version: int


@app.post("/api/books/{key}/page/{num}/edit")
async def edit(key: str, num: int, body: Correction):
    doc = book_for(key)
    doc.check(num)
    path = doc.folder / f"{num}.json"
    record = get_json(path)
    if not record or body.index >= len(record["vi"]) or not body.translation.strip():
        raise HTTPException(400, "Chọn một đoạn và nhập bản dịch.")
    if num not in doc.done or (key, num) in edits or record["version"] != body.version or key in exports:
        raise HTTPException(409, "Trang đang được cập nhật hoặc xuất. Vui lòng mở lại trang.")
    edits.add((key, num))
    try:
        record["vi"][body.index] = body.translation.strip()
        if body.index not in record["edited"]:
            record["edited"].append(body.index)
        record = await pdf_job(pages.assess, doc.folder, num, record)
        memory = get_json(doc.folder/"memory.json", {})
        memory[record["blocks"][body.index]["text"]] = body.translation.strip()
        write_json(doc.folder/"memory.json",memory)
        remember(doc, num, record)
        return presentation(record)
    finally:
        edits.remove((key, num))


@app.get("/api/books/{key}/export/{lang}")
async def export(key: str, lang: Literal["vi", "both"], page: int | None = None):
    doc = book_for(key)
    if page is not None:
        doc.check(page)
    numbers = [page] if page is not None else list(range(1, doc.count+1))
    if not doc.done.issuperset(numbers):
        raise HTTPException(409, "Hãy đợi dịch xong hoặc chọn xuất trang hiện tại.")
    if key in exports or any(k == key for k, _ in edits):
        raise HTTPException(409, "Vui lòng chờ thao tác trước hoàn tất.")
    exports.add(key)
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=DATA) as file:
        path = Path(file.name)
    try:
        meta = dict(doc.meta)
        if not meta["toc"]:
            meta["toc"] = doc.details()["toc"]
        await pdf_job(pages.export, doc.folder, path, lang, numbers, meta)
        name = doc.meta["title"] + (" - EN VI" if lang == "both" else " - VI")
        if page:
            name += f" - {page}"
        return FileResponse(path, filename=name + ".pdf", media_type="application/pdf",
                            background=BackgroundTask(path.unlink, missing_ok=True))
    except Exception:
        path.unlink(missing_ok=True)
        raise HTTPException(500, "Không thể xuất PDF. Hãy thử xuất riêng trang hiện tại.")
    finally:
        exports.remove(key)


if getattr(sys, "frozen", False):
    # The Windows distribution serves only the bundled, minified reader assets.
    from reader_assets import ASSETS

    @app.get("/{filename:path}")
    async def bundled_reader(filename: str):
        asset = ASSETS.get(filename or "index.html")
        if asset is None:
            raise HTTPException(404)
        media_type, content = asset
        return Response(content=content, media_type=media_type)
else:
    app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="web")
