"""Portable, versioned backups of selected books. No account or global settings."""
from __future__ import annotations

from hashlib import sha256
import json
import math
from pathlib import Path
import re
import shutil
import stat
import zipfile
import zlib

from songngu.pdf.pages import inspect as inspect_pdf
from songngu.books.storage import get_json, write_json
from songngu.translation.openai_luna import MODEL


MAX_ARCHIVE = 16 * 1024**3
MAX_JSON = 64 * 1024**2
MAX_PDF = 1024**3
MAX_FILES = 100_000
FORMAT = "SongNgu"
VERSION = 1
ID = re.compile(r"[a-f0-9]{64}")
PAGE = re.compile(r"([1-9][0-9]{0,6})(\.before-refresh)?\.json")
BOOK_FIELDS = {
    "title", "pages", "engine", "sample", "pinned", "page", "modified", "toc", "toc_vi",
    "sections", "review", "state", "errors", "rebuild", "paused", "pause_after_rebuild", "refreshing",
}
STATE_FIELDS = {"notes", "bookmarks", "highlights", "mode", "zoom", "offset", "crop", "sync"}


class InvalidBackup(ValueError):
    pass


def _require(ok):
    if not ok:
        raise InvalidBackup("Bản sao lưu không hợp lệ hoặc đã hỏng. Thư viện vẫn được giữ nguyên.")


def _json(data):
    def unique(pairs):
        result = dict(pairs)
        _require(len(result) == len(pairs))
        return result
    obj = json.loads(data, object_pairs_hook=unique)
    _require(isinstance(obj, dict))
    return obj


def _encode(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def _copy(src, dest, limit):
    digest, size = sha256(), 0
    while chunk := src.read(1024 * 1024):
        size += len(chunk)
        _require(size <= limit)
        digest.update(chunk)
        dest.write(chunk)
    return digest.hexdigest()


def _allowed(name):
    return name in ("book.json", "source.pdf", "memory.json") or PAGE.fullmatch(name)


def _linked(path):
    # AppData virtualization can resolve a directory and its leaves differently.
    # Inspect the entry itself, including Windows junctions and reparse points.
    info = path.lstat()
    return stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT


def write_archive(path, folders):
    files = {}
    total = 0
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=4) as bundle:
        for folder in folders:
            _require(ID.fullmatch(folder.name) and not _linked(folder))
            names = {f.name for f in folder.iterdir() if _allowed(f.name)}
            _require({"source.pdf", "book.json"} <= names)
            for name in sorted(names):
                source = folder / name
                _require(not _linked(source) and source.is_file())
                member = f"books/{folder.name}/{name}"
                size = source.stat().st_size
                limit = MAX_PDF if name == "source.pdf" else MAX_JSON
                total += size
                _require(0 < size <= limit and len(files) < MAX_FILES and total <= MAX_ARCHIVE)
                if name == "book.json":
                    # Strip transient status messages and unknown settings from older versions.
                    meta = {k: v for k, v in get_json(source).items() if k in BOOK_FIELDS}
                    if "state" in meta:
                        meta["state"] = {k: v for k, v in meta["state"].items() if k in STATE_FIELDS}
                    payload = _encode(meta)
                    files[member] = sha256(payload).hexdigest()
                    bundle.writestr(member, payload)
                else:
                    with source.open("rb") as src, bundle.open(member, "w") as dst:
                        files[member] = _copy(src, dst, limit)
        manifest = {"format": FORMAT, "version": VERSION, "books": [f.name for f in folders], "files": files}
        payload = _encode(manifest)
        _require(total + len(payload) <= MAX_ARCHIVE and len(payload) <= MAX_JSON)
        bundle.writestr("manifest.json", payload)
    if path.stat().st_size > MAX_ARCHIVE:
        raise InvalidBackup("Bản sao lưu quá lớn. Hãy chia thành các nhóm sách nhỏ hơn.")


def _number(x):
    return type(x) in (int, float) and math.isfinite(x) and abs(x) < 10**12


def _coords(row, count):
    return isinstance(row, list) and len(row) == count and all(_number(x) for x in row)


def _style(style):
    return (isinstance(style, dict) and isinstance(style.get("text"), str)
            and isinstance(style.get("font"), str) and type(style.get("flags")) is int
            and _number(style.get("size")) and 0 < style["size"] < 100_000
            and type(style.get("color")) is int)


def _check_page(record):
    blocks = record["blocks"]
    _require(isinstance(blocks, list) and type(record["version"]) is int
             and type(record["ocr"]) is bool and _coords(record["crop"], 2))
    for key in ("vi", "issues", "boxes"):
        _require(isinstance(record[key], list) and len(record[key]) == len(blocks))
    _require(all(isinstance(t, str) for t in record["vi"] + record["issues"])
             and all(_coords(box, 4) for box in record["boxes"])
             and isinstance(record["edited"], list)
             and all(type(i) is int and 0 <= i < len(blocks) for i in record["edited"]))
    for block in blocks:
        _require(_style(block) and block["angle"] in (0, 90, 180, 270)
                 and type(block["skew"]) is bool and type(block["ocr"]) is bool
                 and _coords(block["bbox"], 4) and block["rows"]
                 and all(_coords(row, 5) for row in block["rows"])
                 and all(_coords(box, 4) for k in ("marks", "comparison_lines") for box in block.get(k, ()))
                 and (block.get("prefix") is None or _style(block["prefix"])))


def _check_meta(meta, count):
    def page_num(n):
        return type(n) is int and 1 <= n <= count

    def page_key(k):
        return isinstance(k, str) and k.isdecimal() and str(int(k)) == k and page_num(int(k))

    def heading(row):
        return (isinstance(row, list) and len(row) == 2 and type(row[0]) is int
                and isinstance(row[1], str))

    _require(meta.keys() <= BOOK_FIELDS and meta["pages"] == count and type(meta["pages"]) is int
             and meta.get("engine") in (None, "offline", MODEL) and page_num(meta.get("page", 1))
             and isinstance(meta["title"], str) and 0 < len(meta["title"]) <= 512
             and _number(meta.get("modified", 0)) and isinstance(meta["toc"], list)
             and all(isinstance(row, list) and len(row) == 3 and heading(row[:2]) and page_num(row[2])
                     for row in meta["toc"]))
    for key in ("sample", "paused", "pinned", "refreshing", "pause_after_rebuild"):
        _require(type(meta.get(key, False)) is bool)
    _require(not (meta.get("sample") and meta.get("engine") == MODEL))
    _require(isinstance(meta.get("errors", []), list) and all(page_num(n) for n in meta.get("errors", []))
             and all(page_key(k) and type(v) is bool for k, v in meta.get("rebuild", {}).items())
             and all(isinstance(t, str) for t in meta.get("toc_vi", {}).values())
             and all(page_key(k) and isinstance(rows, list) and all(heading(r) for r in rows)
                     for k, rows in meta.get("sections", {}).items())
             and all(page_key(k) and isinstance(ids, list) and all(type(i) is int for i in ids)
                     for k, ids in meta.get("review", {}).items()))
    state = meta.get("state", {})
    _require(isinstance(state, dict) and state.keys() <= STATE_FIELDS
             and state.get("mode", "both") in ("both", "en", "vi")
             and _number(state.get("zoom", 100)) and 50 <= state.get("zoom", 100) <= 350
             and type(state.get("offset", 0)) is int and type(state.get("crop", False)) is bool
             and type(state.get("sync", True)) is bool
             and isinstance(state.get("bookmarks", []), list)
             and all(page_num(n) for n in state.get("bookmarks", []))
             and isinstance(state.get("highlights", []), list)
             and all(isinstance(mark, str) and re.fullmatch(r"\d+-\d+", mark)
                     for mark in state.get("highlights", []))
             and all(page_key(k) and isinstance(v, str) for k, v in state.get("notes", {}).items()))


def _validate_book(folder, source_digest):
    meta = _json((folder / "book.json").read_bytes())
    count = inspect_pdf(folder / "source.pdf")["pages"]
    _check_meta(meta, count)
    expected = sha256(("luna:" + source_digest).encode()).hexdigest() if meta.get("engine") == MODEL else source_digest
    _require(folder.name == expected)
    completed = set()
    for file in folder.iterdir():
        match = PAGE.fullmatch(file.name)
        if match:
            _require(int(match[1]) <= count)
            _check_page(_json(file.read_bytes()))
            if not match[2]:
                completed.add(match[1])
        elif file.name == "memory.json":
            _require(all(isinstance(v, str) for v in _json(file.read_bytes()).values()))
    if meta.get("refreshing"):
        completed.intersection_update(meta.get("review", {}))
    completed.difference_update(meta.get("rebuild", {}))
    # No restored PDF may start translation or consume credits without a click.
    meta["paused"] = len(completed) != count
    write_json(folder / "book.json", meta)
    return meta


def unpack_archive(path: Path, staging: Path):
    """Validate the whole selection in isolation before the library can see any of it."""
    try:
        with zipfile.ZipFile(path) as bundle:
            members = bundle.infolist()
            _require(1 < len(members) <= MAX_FILES + 1 and len(members) == len(set(bundle.namelist())))
            total = sum(f.file_size for f in members)
            _require(total <= MAX_ARCHIVE and bundle.getinfo("manifest.json").file_size <= MAX_JSON)
            if total > shutil.disk_usage(staging).free:
                raise InvalidBackup("Không đủ dung lượng trống để khôi phục nhóm sách này.")
            for entry in members:
                _require(entry.orig_filename == entry.filename and not entry.flag_bits & 1
                         and not stat.S_ISLNK(entry.external_attr >> 16)
                         and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            info = _json(bundle.read("manifest.json"))
            if info.get("format") != FORMAT or info.get("version") != VERSION:
                raise InvalidBackup("Hãy chọn tệp ZIP sao lưu từ Song Ngữ có phiên bản được hỗ trợ.")
            ids, files = info["books"], info["files"]
            _require(isinstance(ids, list) and ids and all(isinstance(k, str) and ID.fullmatch(k) for k in ids)
                     and len(ids) == len(set(ids)) and isinstance(files, dict)
                     and set(files) == set(bundle.namelist()) - {"manifest.json"})
            for key in ids:
                (staging / key).mkdir()
            keys = set(ids)
            for name, digest in files.items():
                # Never extract a ZIP path verbatim. Construct only allowed leaf files.
                prefix, key, leaf = name.split("/")
                _require(prefix == "books" and key in keys and _allowed(leaf))
                limit = MAX_PDF if leaf == "source.pdf" else MAX_JSON
                _require(0 < bundle.getinfo(name).file_size <= limit)
                with bundle.open(name) as src, (staging / key / leaf).open("xb") as dst:
                    _require(_copy(src, dst, limit) == digest)
            result = {}
            for key in ids:
                _require(all(f"books/{key}/{leaf}" in files for leaf in ("book.json", "source.pdf")))
                result[key] = _validate_book(staging / key, files[f"books/{key}/source.pdf"])
            return result
    except InvalidBackup:
        raise
    except (KeyError, TypeError, AttributeError, ValueError, IndexError, OverflowError, RuntimeError,
            RecursionError, EOFError, zipfile.BadZipFile, zlib.error):
        raise InvalidBackup("Không đọc được bản sao lưu. Hãy kiểm tra tệp ZIP của Song Ngữ.") from None
