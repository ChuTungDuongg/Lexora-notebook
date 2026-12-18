"""Resolve exact, embeddable PDF faces before choosing a translated substitute."""
from __future__ import annotations

import hashlib
import os
import re
from functools import lru_cache
from io import BytesIO
from itertools import islice
from pathlib import Path

import pymupdf as fitz
from fontTools.ttLib import TTFont


_MAX_SIZE = 12 * 1024 * 1024


def _name(value):
    # Publishers often prefix a subset tag. Keep the complete style suffix.
    return "".join(c for c in value.split("+")[-1].casefold() if c.isalnum()).removesuffix("regular")


def _faces(source):
    with TTFont(source, lazy=True) as font:
        # Exports are editable and subsetted. Accept installable or editable
        # embedding only. A standalone CFF stream has no Unicode sfnt tables.
        if font["OS/2"].fsType not in (0, 8) or "fvar" in font:
            return set()
        if not any(table.isUnicode() for table in font["cmap"].tables):
            return set()
        names = font["name"]
        return {_name(value) for n in (4, 6) if (value := names.getDebugName(n))}


def _directories():
    if "LOCALAPPDATA" in os.environ:
        yield Path(os.environ["LOCALAPPDATA"]) / "Microsoft/Windows/Fonts"
    yield Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"


@lru_cache(maxsize=1)
def _installed():
    index = {}
    for directory in _directories():
        for path in islice(directory.glob("*"), 2048):
            if path.suffix.lower() not in (".ttf", ".otf"):
                continue
            try:
                if path.stat().st_size <= _MAX_SIZE:
                    for name in _faces(path):
                        index.setdefault(name, []).append(path)
            except Exception:
                continue  # One unreadable font must not affect the other faces.
    return index


@lru_cache(maxsize=12)
def _local_face(path):
    return fitz.Font(fontfile=str(path))


def _lookup(name):
    # A PDF BaseFont may use the full name while the span uses PostScript
    # (e.g. Times New Roman Bold and TimesNewRomanPS-BoldMT). Always verify
    # the actual font's name table before embedding.
    return re.sub(r"ps(?=bold|italic|$)", "", name.removesuffix("mt"))


class SourceFonts:
    """Per-page resource lookup, never persisted in paragraph JSON."""

    def __init__(self, page):
        self.page = page
        self.cache = {}
        self.resources = {}
        self.remaining = 32 * 1024 * 1024
        for xref, ext, _, name, *_ in page.get_fonts()[:64]:
            if xref and ext in ("ttf", "otf"):
                self.resources.setdefault(_lookup(_name(name)), []).append(xref)

    def _embedded(self, xref, name):
        if self.remaining <= 0:
            return None
        try:
            data = self.page.parent.extract_font(xref)[3]
            self.remaining -= len(data)
            if self.remaining < 0 or not 0 < len(data) <= _MAX_SIZE or name not in _faces(BytesIO(data)):
                return None
            suffix = ".otf" if data.startswith(b"OTTO") else ".ttf"
            path = Path("Embedded" + hashlib.sha256(data).hexdigest()[:24] + suffix)
            return path, fitz.Font(fontbuffer=data)
        except Exception:
            return None  # Damaged or nonstandard subsets use the installed copy.

    def match(self, style: dict, text: str) -> tuple[Path, fitz.Font] | None:
        name = _name(style["font"])
        if not name or not text or style.get("ocr"):
            return None
        flags = style.get("flags", 0)
        chars = set(map(ord, text))

        def usable(face):
            if flags & fitz.TEXT_FONT_BOLD and not (face.flags["bold"] or "black" in name):
                return False
            if flags & fitz.TEXT_FONT_ITALIC and not face.flags["italic"]:
                return False
            return all(face.has_glyph(c) for c in chars)

        # A page can carry several subsets with the same family and style.
        for xref in self.resources.get(_lookup(name), ())[:8]:
            key = xref, name
            if key not in self.cache:
                self.cache[key] = self._embedded(xref, name)
            candidate = self.cache[key]
            if candidate and usable(candidate[1]):
                return candidate
        for path in _installed().get(name, ()):
            try:
                face = _local_face(path)
                if usable(face):
                    return path, face
            except Exception:
                continue
        return None
