"""Extract independent text regions and typeset translated text in a disposable PDF copy.

All public coordinates are in the PDF's unrotated PyMuPDF coordinate system.
Each paragraph also has a local frame (x runs in the reading direction).
"""

from __future__ import annotations

import math
import os
import re
import unicodedata
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from statistics import median
from typing import NamedTuple

import pymupdf as fitz
from PIL import Image, ImageStat

from songngu.config import ROOT
from songngu.pdf import comparison_marks
from songngu.pdf.source_fonts import SourceFonts


_FLAGS = fitz.TEXTFLAGS_DICT & ~(
    fitz.TEXT_PRESERVE_IMAGES | fitz.TEXT_PRESERVE_LIGATURES | fitz.TEXT_CID_FOR_UNKNOWN_UNICODE
)
_BULLET = re.compile(r"^(?:[•▪●◦‣➤–—-]|\(?\d+[.)]|[A-Za-z][.)])\s+")
_ALPHA = re.compile(r"[A-Za-z]")
_RAISED = str.maketrans("0123456789+-", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻")
_LOWERED = str.maketrans("0123456789+-", "₀₁₂₃₄₅₆₇₈₉₊₋")
_TICKS = "✓✔☑✅"
_CROSSES = "✗✘✕✖❌"


def _clean(s):
    # Some TrueType cmaps map both hyphens to the same glyph, including in numbers.
    return " ".join(unicodedata.normalize("NFC", s).replace("\u00ad", "-").replace("\x07", " ").split())


def _paragraph_text(lines):
    result = ""
    for line in lines:
        token = line["text"]
        # Join broken words but retain medical compounds such as X-ray and T-cell.
        if token[:1].islower() and re.search(r"[a-z]{2}-$", result):
            result = result[:-1] + token
        elif result.endswith("-"):
            result += token
        else:
            result = (result + " " + token).strip()
    return result


def _style(span):
    return {k: span[k] for k in ("font", "size", "flags", "color")}


def _list_body(group):
    """Keep a separate native list sign outside the text replacement rectangle."""
    first = group[0][0]
    sign = first["text"].strip()
    start = int(len(sign) == 1 and sign in _CROSSES + _TICKS + "X")
    while start < len(group) and not _clean(group[start][0]["text"]):
        start += 1
    if not start or start == len(group):
        return group, None
    body, rect = group[start]
    if sign:
        # Never detach the X in ordinary text (X-ray, axis labels, etc.).
        if sign == "X" and not (first["size"] > 1.35 * body["size"]
                                and first["color"] != body["color"]):
            return group, None
        if group[0][1].x1 > rect.x0:
            return group, None
        return group[start:], sign
    # Some authoring tools emit an empty tab + BEL before a vector bullet.
    if any("\x07" in span["text"] for span, _ in group[:start]):
        return group[start:], "vector"
    return group, None


def _lines(data, scan):
    for block in data["blocks"]:
        if block["type"] != 0:
            continue
        for line in block["lines"]:
            dx, dy = line["dir"]
            degrees = math.degrees(math.atan2(-dy, dx))
            angle = round(degrees / 90) * 90
            frame = fitz.Matrix(angle)
            groups = []
            for span in line["spans"]:
                if not span["text"] or span["size"] < .2:
                    continue
                local = fitz.Rect(span["bbox"]) * frame
                if local.is_empty or local.is_infinite:
                    continue
                if local.height > 2.4 * span["size"]:
                    base = (fitz.Point(span["origin"]) * frame).y
                    local.y0, local.y1 = base - span["size"], base + .3 * span["size"]
                if not groups or local.x0 - groups[-1][-1][1].x1 > span["size"] * 1.25:
                    groups.append([])
                groups[-1].append((span, local))

            for group in groups:
                group, marker = (group, None) if scan else _list_body(group)
                spans = [s for s, _ in group if s["text"].strip()]
                if not spans:
                    continue
                main = max(spans, key=lambda s: len(s["text"].strip()))
                box = fitz.Rect()
                chunks = []
                marks = []
                base = (fitz.Point(main["origin"]) * frame).y
                for span, rect in group:
                    if chunks and rect.x0 - box.x1 > .16 * main["size"]:
                        chunks.append(" ")
                    chunk = span["text"]
                    if span["font"].split("+")[-1] == "Wingdings3" and chunk.strip() == "f":
                        chunk = "• "
                    offset = (fitz.Point(span["origin"]) * frame).y - base
                    if abs(offset) > .15 * main["size"] and span["size"] < main["size"] * .9:
                        if re.fullmatch(r"[\d+\- ]+", chunk):
                            chunk = chunk.translate(_RAISED if offset < 0 else _LOWERED)
                        marks.append(list(rect))
                    chunks.append(chunk)
                    box |= rect
                text = _clean("".join(chunks))
                if re.fullmatch(r"(?:[A-Z] ){3,}[A-Z]", text):
                    text = text.replace(" ", "")
                if not text:
                    continue
                ocr = scan or main.get("alpha", 255) == 0 or main["font"] == "GlyphLessFont"
                style = _style(main)
                if ocr:
                    heading = text.isupper() and len(text) > 2
                    style.update(size=box.height * (1.22 if heading else 1.03),
                                 font="Arial", flags=fitz.TEXT_FONT_BOLD if heading else 0)
                yield {
                    **style, "text": text, "rect": box, "base": base, "angle": angle % 360,
                    "ocr": ocr, "skew": abs(degrees - angle) > 2.5,
                    "src": block["number"], "marks": marks, "marker": marker,
                    "prefix": dict(_style(spans[0]), text=_clean(spans[0]["text"]))
                    if len(spans) > 1 and not ocr else None,
                }


def _continues(prev, cur):
    size = prev["size"]
    inline = (cur["text"].startswith("(") and prev["src"] == cur["src"]
              and prev["text"].endswith((",", " or", " and")))
    if (cur.get("marker") or cur["angle"] != prev["angle"] or cur["ocr"] != prev["ocr"]
            or cur["skew"] or prev["skew"] or (_BULLET.match(cur["text"]) and not inline)
            or (prev.get("cell") and cur.get("cell"))):
        return False
    if not .65 < (cur["base"] - prev["base"]) / size < (2.1 if cur["ocr"] else 1.57):
        return False
    if not cur["ocr"] and (abs(cur["size"] / size - 1) > .1 or cur["color"] != prev["color"]):
        return False
    if (prev.get("marker") and abs(prev["rect"].x0 - cur["rect"].x0) < size * .25
            and prev["rect"].width > 6 * size and not cur.get("cell")):
        return True
    if not cur["ocr"] and cur["flags"] & 16 != prev["flags"] & 16:
        return False
    if cur["ocr"] and abs(cur["size"] / size - 1) > .3:
        return False
    left, right = prev["rect"], cur["rect"]
    if prev.get("locator") or cur.get("locator"):
        return False
    if (prev["src"] == cur["src"] and cur["text"][:1].islower()
            and left.x0 == right.x0 and not prev["text"].endswith(".")):
        return True
    if abs(left.x0 - right.x0) > size * 2.1:
        return False
    if right.x0 - left.x0 > .65 * size and not _BULLET.match(prev["text"]):
        return False
    if _BULLET.match(prev["text"]) and right.x0 > left.x0 + .6 * size:
        return True
    if (left.x0 - right.x0 > .65 * size and left.width < .8 * right.width
            and cur["text"][:1].isupper()):
        return False
    # A new cell or a short standalone label should remain independently editable.
    if min(left.width, right.width) < size * 3 and not left.width > 11 * size:
        return False
    if prev["text"].endswith((".", ":", "!", "?")):
        if left.width < right.width * .86 or re.search(r",\s*(?:19|20)\d{2}\b", cur["text"]):
            return False
    if prev["src"] != cur["src"]:
        return (left.width > 12 * size and not prev["text"].endswith((".", ":", "!", "?"))
                and (cur["text"][:1].islower() or prev["text"].endswith("-")))
    return left.width > size * 6 or cur["text"][:1].islower()


def _make_block(group):
    first = group[0]
    frame = fitz.Matrix(first["angle"])
    rect = fitz.Rect()
    for line in group:
        rect |= line["rect"]
    style = _style(max(group, key=lambda l: len(l["text"])))
    prefix = first["prefix"]
    if first.get("marker") and first["flags"] & fitz.TEXT_FONT_BOLD:
        body = next((l for l in group[1:] if not l["flags"] & fitz.TEXT_FONT_BOLD), None)
        if body:
            style = _style(body)
            prefix = prefix or dict(_style(first), text=first["text"])
    style["size"] = median(l["size"] for l in group)
    if first["ocr"] and len(group) >= 3:
        style.update(font="Times", flags=fitz.TEXT_FONT_SERIFED)
    return {
        **style, "text": _paragraph_text(group), "bbox": list(rect * ~frame),
        "angle": first["angle"], "skew": first["skew"], "ocr": first["ocr"],
        "rows": [[*l["rect"], l["base"]] for l in group],
        "marks": [r for l in group for r in l["marks"]],
        "prefix": prefix,
        **({"marker": first["marker"]} if first.get("marker") else {}),
    }


def extract(page: fitz.Page) -> list[dict]:
    """Read paragraphs without copying image payloads, using local OCR for scans."""
    data = page.get_text("dict", flags=_FLAGS)
    lines = list(_lines(data, False))
    letters = sum(len(_ALPHA.findall(l["text"])) for l in lines)
    # A scanned page occasionally has a digital page stamp, watermark or running
    # header. Only prefer full-page OCR if it recovers substantially more text.
    sparse_scan = 0 < letters < 32 and page.get_images() and any(
        kind == "fill-image" and fitz.Rect(rect).get_area() > .7 * page.rect.get_area()
        for kind, rect in page.get_bboxlog()
    )
    if sparse_scan or (not letters and (page.get_images() or page.get_bboxlog())):
        # Limit memory on oversized posters while retaining adequate resolution for small print.
        dpi = max(1, min(240, int(72 * math.sqrt(14_000_000 / max(1, page.rect.get_area())))))
        tp = page.get_textpage_ocr(
            full=True, flags=_FLAGS, dpi=dpi, language="eng",
            tessdata=os.environ.get("TESSDATA_PREFIX"),
        )
        recognized = list(_lines(tp.extractDICT(), True))
        if not letters or sum(len(_ALPHA.findall(l["text"])) for l in recognized) > 2 * letters:
            lines = recognized

    # Never paint text hidden under a final image mask back above that mask.
    # This includes publisher footers covered by the document owner.
    covers = []
    for kind, bounds in reversed(page.get_bboxlog()):
        if "text" in kind:
            break
        if kind == "fill-image":
            covers.append(fitz.Rect(bounds))
    lines = [line for line in lines if line["ocr"] or not any(
        area.contains(line["rect"] * ~fitz.Matrix(line["angle"])) for area in covers
    )]
    for index, line in enumerate(lines):
        prefix = line["prefix"]
        line["locator"] = bool(prefix and re.search(r"\s\d{1,4}$", line["text"])
                               and prefix["text"] == line["text"].rsplit(" ", 1)[0])
        # Preserve printed numbers beside small diagram labels and translate
        # only the actual label. Measure the delimiter using original glyphs.
        lead = re.match(r"^\d+%[-–](?=[A-Za-z])", line["text"])
        if lead and not line["angle"] and not line["ocr"]:
            region = line["rect"]
            raw = page.get_text("rawdict", clip=region + (-1,-1,1,1), flags=_FLAGS)
            for part in raw["blocks"]:
                for row in part["lines"]:
                    chars = [c for s in row["spans"] for c in s["chars"]]
                    if "".join(c["c"] for c in chars).startswith(lead.string):
                        region.x0 = chars[lead.end()]["bbox"][0] + .05
                        line["text"] = lead.string[lead.end():]
                        if index + 1 < len(lines) and lines[index+1]["src"] == line["src"]:
                            next_rect = lines[index+1]["rect"]
                            if next_rect.x0 < region.x0 < next_rect.x1:
                                next_rect.x0 = region.x0

    # Repeated short entries on a shared baseline often form a table. Keep each
    # cell editable even if the PDF producer emitted column-major content.
    rows = {}
    for line in lines:
        if line["rect"].width < 15 * line["size"] and len(line["text"].split()) <= 4:
            rows.setdefault((line["angle"], round(line["base"])), []).append(line)
    for row in rows.values():
        if len(row) > 1:
            for line in row:
                line["cell"] = True
    groups = []
    seen = set()
    for line in lines:
        key = (line["text"], *(round(x, 1) for x in line["rect"]))
        if key in seen:
            continue
        seen.add(key)
        for group in reversed(groups[-8:]):
            last = group[-1]
            # Callouts may step to the right across a compact diagram.
            stepped = (last["size"] <= 9 and line["size"] == last["size"]
                       and line["font"] == last["font"] and not line["angle"]
                       and (line["text"] == "and" or last["text"] == "and")
                       and 0 < line["base"] - last["base"] < 1.2 * last["size"]
                       and 0 <= line["rect"].x0 - last["rect"].x0 < 2.5 * last["size"])
            if stepped or _continues(last, line):
                group.append(line)
                break
        else:
            groups.append([line])

    blocks = [_make_block(group) for group in groups
              if any(_ALPHA.search(line["text"]) for line in group)]
    blocks, _ = comparison_marks.recover(page, blocks)
    if not any(len(b["rows"]) >= 3 for b in blocks):
        return blocks
    # Content streams may paint a right-hand column before the chapter heading.
    # Separate horizontal bands at wide gaps, then read clear two-column bands
    # down the left column and down the right. Keep small diagram labels together.
    bands = []
    bottom = -math.inf
    for b in sorted(blocks, key=lambda b: b["bbox"][1]):
        if b["bbox"][1] > bottom + (10 if bottom < .08 * data["height"] else 18):
            bands.append([])
        bands[-1].append(b)
        bottom = max(bottom, b["bbox"][3])
    ordered = []
    mid = data["width"] / 2
    for band in bands:
        left = [b for b in band if b["bbox"][2] <= mid]
        right = [b for b in band if b["bbox"][0] >= mid]
        if left and right and len(left)+len(right) == len(band):
            band = left + right
        ordered.extend(band)
    return ordered


# Match installed family + weight + slant, checking the actual glyphs before embedding.
# PDF subsets often contain only the characters present in the English source.
_FAMILIES = {
    "times": ("times", "timesbd", "timesi", "timesbi"),
    "arial": ("arial", "arialbd", "ariali", "arialbi"),
    "segoe": ("segoeui", "segoeuib", "segoeuii", "segoeuiz"),
    "cambria": ("cambria.ttc", "cambriab", "cambriai", "cambriaz"),
    "consol": ("consola", "consolab", "consolai", "consolaz"),
    "tahoma": ("tahoma", "tahomabd", "tahoma", "tahomabd"),
    "trebuc": ("trebuc", "trebucbd", "trebucit", "trebucbi"),
    **{family: tuple(family + suffix for suffix in ("", "b", "i", "z"))
       for family in ("calibri", "verdana", "constan", "corbel", "candara", "georgia")},
}
_FONT_DIR = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"


@lru_cache(maxsize=32)
def _face(path):
    return fitz.Font(fontfile=str(path))


def _select(style, text, original=None):
    name = style["font"].split("+")[-1].lower()
    flags = style["flags"]
    bold = bool(flags & fitz.TEXT_FONT_BOLD or re.search("bold|black|demi|heavy", name))
    italic = bool(flags & fitz.TEXT_FONT_ITALIC or re.search("italic|oblique", name))
    idx = int(bold) + 2 * int(italic)
    weight = ("Regular", "Bold", "Italic", "BoldItalic")[idx]
    if original is not None:
        match = original.match(style, text)
        if not match:
            letters = "".join(c for c in text if c.isalnum())
            if letters and len(letters) < len(text):
                match = original.match(style, letters)
        if match:
            return match
    if name.startswith(("gotham", "montserrat")):
        mapped_weight = "Black" if "black" in name and not italic else weight
        path = ROOT / "fonts" / f"Montserrat{mapped_weight}.ttf"
        if path.is_file():
            return path, _face(path)
    if not italic and ("condensed" in name or name.endswith("cond") or "narrow" in name):
        filename = "RobotoCondensedBold.ttf" if bold else "RobotoCondensedRegular.ttf"
        path = ROOT / "fonts" / filename
        if path.is_file():
            return path, _face(path)
    default = ("consol" if flags & fitz.TEXT_FONT_MONOSPACED else
               "arial" if name.startswith(("univers", "helvetica", "frutiger", "myriad", "gotham")) else
               "times" if flags & fitz.TEXT_FONT_SERIFED else "arial")
    preferred = next((k for k in _FAMILIES if name.startswith(k)), default)
    chars = set(text)
    for family in dict.fromkeys((preferred, default, "arial", "segoe", "times")):
        filename = _FAMILIES[family][idx]
        path = _FONT_DIR / (filename if "." in filename else filename + ".ttf")
        if not path.is_file():
            continue
        face = _face(path)
        if all(face.has_glyph(ord(c)) for c in chars):
            return path, face
    # The web renderer also runs on hosts without the Windows font families.
    path = ROOT / "fonts" / f"Montserrat{weight}.ttf"
    if path.is_file():
        face = _face(path)
        if all(face.has_glyph(ord(c)) for c in chars):
            return path, face
    return None


@lru_cache(maxsize=512)
def _fallback(char):
    # Vietnamese faces do not necessarily contain dingbats and math symbols.
    for filename in ("seguisym.ttf", "segoeui.ttf", "arial.ttf", "times.ttf", "cambria.ttc"):
        path = _FONT_DIR / filename
        if path.is_file() and (face := _face(path)).has_glyph(ord(char)):
            return path, face
    return None


def _room(block, page_rect, obstacles):
    """Keep each column's width. Allow one extra line where the space is clear."""
    frame = fitz.Matrix(block["angle"])
    rect = fitz.Rect(block["bbox"]) * frame
    if block.get("chart_label"):
        return rect, True
    if len(obstacles) > 2000:
        return rect, False
    size = block["size"]
    page = page_rect * frame
    if not block["ocr"]:
        # Keep the left gutter clear when vector bullets share a text box
        # with leading spaces (common in flow charts).
        for kind, bounds in obstacles:
            if kind != "fill-path":
                continue
            icon = fitz.Rect(bounds) * frame
            if (abs(icon.x0 - rect.x0) < .15 * size
                    and .25 * size <= icon.width <= .7 * size
                    and .25 * size <= icon.height <= .7 * size
                    and icon.y0 >= rect.y0 and icon.y1 <= rect.y1):
                rect.x0 = max(rect.x0, icon.x1 + .2 * size)
                break
    if block.get("marker"):
        # Short list entries should be allowed to use the same column as
        # longer neighbours, but never grow through an adjacent cell.
        right = max((r.x1 for kind, bounds in obstacles if kind == "source"
                     and abs((r := fitz.Rect(bounds) * frame).x0 - rect.x0) < size * .3
                     and abs(r.y0 - rect.y0) < size * 12), default=rect.x1)
        right = min(right, rect.x1 + size * 3, page.x1 - size)
        for _, bounds in obstacles:
            item = fitz.Rect(bounds) * frame
            if item.x0 >= rect.x1 and item.y0 < rect.y1 and item.y1 > rect.y0:
                right = min(right, item.x0 - .6 * size)
        rect.x1 = max(rect.x1, right)
    if not block["ocr"] and not block["text"].isupper() and len(block["text"].split()) >= 7:
        bottom = page.y1
        for kind, bounds in obstacles:
            item = fitz.Rect(bounds) * frame
            if item.x1 < rect.x0 or item.x0 > rect.x1:
                continue
            if item.y0 > block["rows"][-1][-1] + .08 * size:
                bottom = min(bottom, item.y0)
            elif kind in ("fill-image", "fill-path") and item.contains(rect):
                bottom = min(bottom, item.y1)
        rect.y1 += max(0, min(1.28 * size, (bottom - rect.y1 - .5 * size) * .7))
    if len(block["rows"]) > 1:
        return rect, False
    center = (rect.x0 + rect.x1) / 2
    centered = not block.get("marker") and abs(center - (page.x0 + page.x1) / 2) < min(size, .016 * page.width)
    gap = min(size * .65, page.width * .03)
    margin = max(gap, page.width * .05)
    right, left = page.x1 - margin, page.x0 + margin
    panel = None
    for kind, bounds in obstacles:
        item = fitz.Rect(bounds) * frame
        if (kind == "fill-path" and centered and item.contains(rect)
                and rect.width > .7 * item.width and item.height < 2.5 * size
                and abs(item.x0 + item.x1 - 2 * center) < size):
            # Leave the original padding inside a colored title band.
            return rect, True
        if (kind == "fill-path" and item.width < .8 * page.width
                and item.height < .6 * page.height and item.y0 <= rect.y0 + .2 * size
                and item.y1 >= rect.y1 - .2 * size and item.x0 <= rect.x0
                and item.x1 >= rect.x1 - .2 * size
                and (panel is None or item.width < panel.width)):
            panel = item
        if (kind in ("fill-image", "fill-path")
                and (0 <= rect.y0 - item.y1 < 2.5 * size or item.contains(rect))
                and item.x0 <= rect.x0 and item.x1 >= rect.x1):
            right = min(right, item.x1)
        if item.y0 >= rect.y1 - .28 * size or item.y1 <= rect.y0 + .25 * size:
            continue
        if item.x0 > rect.x1 - .05:
            right = min(right, item.x0 - gap)
        if item.x1 < rect.x0 + .05:
            left = max(left, item.x1 + gap)
    if panel is not None:
        pad = min(.38 * size, .08 * panel.width)
        right = min(right, panel.x1 - pad)
        left = max(left, panel.x0 + pad)
        if abs(center - (panel.x0 + panel.x1) / 2) < .28 * size:
            centered = True
            room = min(right - center, center - left)
            if room > .4 * rect.width:
                rect.x0, rect.x1 = center - room, center + room
                return rect, True
        if right > rect.x0 + .85 * rect.width:
            rect.x1 = min(rect.x1, right)
    if (not centered and not block["ocr"] and block["text"].isupper()
            and len(block["text"]) <= 3 and rect.width < 2.5 * size and left < rect.x0):
        # A short label next to a diagram connector may have free space only on its left.
        rect.x0 -= min(max(0, 3.6 * size - rect.width - max(0, right - rect.x1)), rect.x0 - left)
    extra = min(right - rect.x1, max(rect.width * .65, 3.5 * size))
    if centered:
        extra = max(0, min(extra, rect.x0 - left))
        rect.x0 -= extra
    rect.x1 += max(0, extra)
    return rect, centered


def _prefix_count(block, target):
    """Preserve a recognizable caption prefix without guessing translated word order."""
    first = block.get("prefix")
    if not first or not first["text"] or first["text"] == block["text"]:
        return 0
    if target.casefold().startswith(first["text"].casefold() + " "):
        return len(first["text"].split())
    if block.get("marker") and first["flags"] & fitz.TEXT_FONT_BOLD:
        # A bold introduction can end midway through a physical line, or
        # continue onto the next one. Ignore decimal points inside numbers.
        intro = re.match(r"^.+?[.!?:](?=\s|$)", target)
        if intro:
            return len(intro[0].split())
    if re.match(r"(?i)^(figure|fig\.?|table|chapter|box|section)\s*\d", first["text"]):
        match = re.match(r"(?i)^((?:hình|bảng|chương|hộp|mục)\s*\d[\d.\-–:]*)\s", target)
        if match:
            return len(match[1].split())
    return 0


class _Word(NamedTuple):
    runs: list[tuple[int, str]]
    advance: float
    space: float


def _styled_words(block, target, original):
    """Measure words as unbreakable units, even when a glyph needs a different face."""
    prefix = _prefix_count(block, target)
    tokens = target.split()
    styles, words = [], []
    for style, parts in ((block.get("prefix"), tokens[:prefix]), (block, tokens[prefix:])):
        if not parts:
            continue
        selected = _select(style, " ".join(parts), original) or _select(style, "")
        if not selected:
            return None
        path, face = selected
        primary = len(styles)
        styles.append((path, face, style["color"]))
        glyphs = {}
        for text in parts:
            runs = []
            start, group = 0, primary
            for i, char in enumerate(text):
                if char not in glyphs:
                    if face.has_glyph(ord(char)):
                        glyphs[char] = primary
                    else:
                        fallback = _fallback(char)
                        if not fallback:
                            return None
                        item = (*fallback, style["color"])
                        if item not in styles:
                            styles.append(item)
                        glyphs[char] = styles.index(item)
                if group != glyphs[char]:
                    if start < i:
                        runs.append((group, text[start:i]))
                    start, group = i, glyphs[char]
            runs.append((group, text[start:]))
            width = sum(styles[g][1].text_length(s, fontsize=1) for g, s in runs)
            words.append(_Word(runs, width, styles[runs[0][0]][1].text_length(" ", fontsize=1)))
    return words, styles


def _wrap(words, width, limit):
    """Greedy wrapping using actual embedded glyph widths, measured in em."""
    lines = []
    row = []
    used = 0
    for word in words:
        advance, space = word.advance, word.space
        if advance > width:
            return None
        if row and (used + space + advance > width or word.runs[0][1] == "•"):
            lines.append((row, used))
            if len(lines) == limit:
                return None
            row, used = [], 0
        used += (space if row else 0) + advance
        row.append(word)
    lines.append((row, used))
    # Avoid leaving a short word alone on the last line of a paragraph.
    if len(lines) > 1 and len(row) == 1 and used < .32 * width:
        previous, advance = lines[-2]
        while len(previous) > 2 and used < .32 * width:
            word = previous[-1]
            new_width = used + word.advance + row[0].space
            if new_width > width or new_width > advance - word.advance - word.space:
                break
            advance -= word.advance + word.space
            row.insert(0, previous.pop())
            used = new_width
        lines[-2:] = [(previous, advance), (row, used)]
    return lines


def _fit(block, target, area, original=None):
    """Find the largest legible size within the paragraph, with modest condensing."""
    styled = _styled_words(block, target, original)
    if not styled:
        return None
    words, styles = styled

    source = block["rows"]
    # A short diagram callout can follow a diagonal leader rather than a
    # rectangular column. Keep each original baseline and horizontal offset.
    if (3 <= len(source) <= 6 and len(words) <= 12 and not block["angle"]
            and source[-1][0] - source[0][0] > 2 * block["size"]
            and all(a[0] <= b[0] for a,b in zip(source, source[1:]))):
        from itertools import combinations
        best = None
        for breaks in combinations(range(1,len(words)),len(source)-1):
            lines, size = [], block["size"]
            for row, start, end in zip(source,(0,)+breaks,breaks+(len(words),)):
                line = words[start:end]
                advance = sum(w.advance + w.space for w in line) - line[0].space
                size = min(size, (row[2]-row[0])/max(.01,advance))
                lines.append((line, advance))
            if not best or size > best[0]:
                best = (size,1,lines,styles)
        if best and best[0] > .65*block["size"]:
            return best
    distance = max(0, source[-1][4] - source[0][4])
    size = block["size"]
    height = distance + 1.13 * size + max(0, area.y1 - max(row[3] for row in source))
    # Slight horizontal compression is preferable to illegibly small labels.
    best = None
    for stretch in (1, .95, .9):
        lo, hi = 0, size
        chosen = None
        for trial in range(13):
            pt = hi if trial == 0 else (lo + hi) / 2
            limit = max(1, int((height / pt - 1.13) / 1.17 + 1.0001))
            wrapped = _wrap(words, area.width / (pt * stretch), limit)
            if wrapped:
                lo, chosen = pt, wrapped
                if pt == size:
                    break
            else:
                hi = pt
        if chosen and (best is None or lo * stretch**.5 > best[0] * best[1]**.5):
            best = lo, stretch, chosen, styles
        if lo == size:
            break
    return best


def _scan_image(page):
    scale = min(1.5, 1700 / max(page.rect.width, page.rect.height))
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csRGB, alpha=False)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples), scale


def _mask(shape, block, image):
    """Sample the paper color beneath each OCR line. Never blank a whole figure."""
    bitmap, scale = image
    inks = []
    for row in block["rows"]:
        rect = fitz.Rect(row[:4]) * ~fitz.Matrix(block["angle"])
        bounds = (rect * fitz.Matrix(scale, scale)).irect & fitz.IRect(0, 0, *bitmap.size)
        if bounds.is_empty:
            continue
        # Glyphs can cover most of a heading's rectangle. Estimate the paper from
        # narrow neighboring strips and the ink from high-contrast interior pixels.
        x0, y0, x1, y1 = bounds
        d = max(2, min(5, (y1 - y0) // 4))
        strips = [bitmap.crop((x0, a, x1, b)) for a, b in (
            (max(0, y0 - d), y0), (y1, min(bitmap.height, y1 + d))) if b > a]
        if strips:
            rgb = tuple(median(channel) for channel in zip(*(ImageStat.Stat(s).median for s in strips)))
        else:
            rgb = ImageStat.Stat(bitmap.crop(tuple(bounds))).median
        patch = bitmap.crop(tuple(bounds))
        patch.thumbnail((220, 48))
        threshold = sorted(patch.convert("L").tobytes())
        light_bg = sum(rgb) > 3 * 128
        cutoff = threshold[len(threshold) // 12 if light_bg else -(len(threshold) // 12 + 1)]
        mask = patch.convert("L").point(lambda v: 255 if (v <= cutoff if light_bg else v >= cutoff) else 0)
        ink = ImageStat.Stat(patch, mask).median
        if abs(sum(ink) - sum(rgb)) < 3 * 50:
            ink = (0, 0, 0) if light_bg else (255, 255, 255)
        inks.append(ink)
        padding = min(1, block["size"] * .08)
        shape.draw_rect(rect + (-2 * padding, -padding, 2 * padding, padding))
        shape.finish(fill=tuple(c / 255 for c in rgb), color=None)
    return sum(int(median(channel)) << shift for channel, shift in zip(zip(*inks), (16, 8, 0)))


def _resource(path):
    # Real Windows font filenames can contain spaces, Unicode, or PDF delimiters.
    return "SNViet" + sha256(str(path).encode()).hexdigest()[:24]


def _embed(page, path, face):
    """Keep punctuation and spaces searchable when a font shares several glyphs."""
    name = _resource(path)
    doc = page.parent
    start = doc.xref_length()
    options = {"fontbuffer": face.buffer} if path.stem.startswith("Embedded") else {"fontfile": str(path)}
    xref = page.insert_font(fontname=name, **options)
    kind, key = doc.xref_get_key(xref, "ToUnicode")
    if kind != "xref" or int(key.split()[0]) < start:
        return
    cmap = int(key.split()[0])
    stream = original = doc.xref_stream(cmap)
    if (face.has_glyph(40) == face.has_glyph(0xFD3E)
            and face.has_glyph(41) == face.has_glyph(0xFD3F)):
        left, right = face.has_glyph(40), face.has_glyph(41)
        stream = re.sub(f"(?i)<{left:04x}> <{right:04x}> <fd3e>".encode(),
                        f"<{left:04x}> <{right:04x}> <0028>".encode(), stream)
    for char in " -":
        gid = face.has_glyph(ord(char))
        rule = f"(?im)^<{gid:04x}> <(?:00a0|00ad|2010)>$".encode()
        stream = re.sub(rule, f"<{gid:04x}> <{ord(char):04x}>".encode(), stream)
    if stream != original:
        doc.update_stream(cmap, stream)


def _paint(shape, block, area, centered, plan, ink=None):
    size, condense, lines, styles = plan
    rows = block["rows"]
    distance = rows[-1][4] - rows[0][4]
    extra = max(0, area.y1 - max(row[3] for row in rows))
    leading = min(1.32 * size, (distance + extra + 1.13 * (block["size"] - size))
                  / max(1, len(lines) - 1))
    if len(rows) == len(lines) and len(lines) > 1:
        leading = distance / (len(lines) - 1)
    shift = distance - leading * (len(lines) - 1)
    baseline = rows[0][4] + (shift if shift >= 0 else min(0, shift + extra)) / 2
    if centered and len(lines) == len(rows) == 1 and size < block["size"]:
        baseline -= .36 * (block["size"] - size)
    if block["ocr"]:
        baseline -= .1 * size
    inverse = ~fitz.Matrix(block["angle"])
    for i, (line, width) in enumerate(lines):
        x = area.x0 + ((area.width - width * size * condense) / 2 if centered else 0)
        y = baseline + i * leading
        if (len(rows) == len(lines) and 3 <= len(rows) <= 6 and not block["angle"]
                and rows[-1][0] - rows[0][0] > 2 * block["size"]
                and all(a[0] <= b[0] for a,b in zip(rows,rows[1:]))
                and all(w * size * condense <= r[2]-r[0]+.01 for (_,w),r in zip(lines,rows))):
            x, y = rows[i][0], rows[i][4]
        # Coalesce each run so selection and search work naturally in exported PDFs.
        runs = []
        for n, word in enumerate(line):
            for j, (group, part) in enumerate(word.runs):
                # Include inter-word spaces in the text stream. A positional
                # offset alone can disappear when copying across font changes.
                if n and not j:
                    part = " " + part
                if runs and runs[-1][0] == group:
                    runs[-1][1].append(part)
                else:
                    runs.append((group, [part]))
        for group, parts in runs:
            text = "".join(parts)
            path, font, color = styles[group]
            origin = fitz.Point(x, y) * inverse
            scale = (1, condense) if block["angle"] % 180 else (condense, 1)
            result = shape.insert_text(
                origin, text, fontname=_resource(path), fontsize=size,
                color=fitz.sRGB_to_pdf(color if ink is None else ink), rotate=block["angle"],
                morph=(origin, fitz.Matrix(*scale)) if condense != 1 else None,
            )
            if result != 1:
                raise ValueError("Không thể ghi đủ văn bản tiếng Việt lên trang.")
            x += font.text_length(text, fontsize=size) * condense


def _list_target(block, target, paths):
    """Suppress only an echoed marker that is already on the source page."""
    marker = block.get("marker")
    if not marker or len(target) < 2:
        return target
    if marker == "vector":
        x, _, _, _, baseline = block["rows"][0]
        size = block["size"]
        frame = fitz.Matrix(block["angle"])
        for path in paths:
            box = fitz.Rect(path["rect"]) * frame
            if (0 <= x - box.x1 < size and .4 * size < box.width < 3 * size
                    and .4 * size < box.height < 2.5 * size
                    and box.y0 <= baseline <= box.y1 + .3 * size):
                break
        else:
            return target
        echoed = _TICKS + _CROSSES
    else:
        echoed = _TICKS if marker in _TICKS else _CROSSES
        if marker == "X" and target.startswith("X "):
            echoed += "X"
    return target[1:].lstrip("\ufe0f ") if target[0] in echoed else target


def _paragraphs(page, changed):
    """Reflow old, split list entries without overwriting cached text or edit IDs."""
    def key(block):
        row = block["rows"][0]
        return block["angle"], round(row[4], 2), round(row[2], 2)

    legacy = {}
    if any(not b.get("marker") and not b["ocr"] and
           ("\x07" in b["text"] or (b.get("prefix") or {}).get("text") in
            (*_TICKS, *_CROSSES, "X")) for _, b, _ in changed):
        legacy = {key(b): b for b in extract(page) if b.get("marker")}
    pos = 0
    while pos < len(changed):
        i, block, target = changed[pos]
        pos += 1
        updated = legacy.get(key(block)) if legacy else None
        if updated and len(block["rows"]) == 1 and target:
            rows = updated["rows"][1:]
            if not rows:
                block = updated
            elif pos < len(changed):
                j, following, rest = changed[pos]
                if (j == i + 1 and following["rows"] == rows and rest
                        and following["angle"] == updated["angle"]):
                    space = "" if rest[0] in ".,;:!?" else " "
                    yield (i, j), updated, target + space + rest
                    pos += 1
                    continue
        yield (i,), block, target


def typeset(page: fitz.Page, blocks: list[dict], translations: list[str], *, skipped=None) -> list[int]:
    """Modify a fresh page, returning the zero-based indices needing human review."""
    if len(blocks) != len(translations):
        raise ValueError("Số đoạn dịch không khớp với trang gốc.")
    changed = [(i, b, _clean(t)) for i, (b, t) in enumerate(zip(blocks, translations))
               if b["text"] != _clean(t)]
    if not changed:
        return []
    # Never accidentally apply someone else's pending redactions.
    if skipped is None:
        skipped = set()
    if any(page.annots(types=(fitz.PDF_ANNOT_REDACT,))):
        skipped.update(i for i, _, _ in changed)
        return [i for i, _, _ in changed]
    warnings, ready = [], []
    rotation = page.rotation
    try:
        if rotation:
            page.set_rotation(0)
        obstacles = page.get_bboxlog()
        obstacles.extend(("source", b["bbox"]) for b in blocks)
        original = SourceFonts(page)
        vector_paths = None
        bullet_rows = None
        for indices, b, target in _paragraphs(page, changed):
            if b.get("marker") == "vector" and vector_paths is None:
                # Stroke bounding boxes in get_bboxlog include the PDF miter
                # limit, which can be wider than a checkmark itself.
                vector_paths = page.get_cdrawings()
            target = _list_target(b, target, vector_paths)
            if not b["angle"] and re.search(r"(?<!\S)f\s", target) and "f " in b["text"]:
                if bullet_rows is None:
                    bullet_rows = [(s["bbox"][0], s["origin"][1])
                                   for part in page.get_text("dict", flags=_FLAGS)["blocks"]
                                   for line in part.get("lines", []) for s in line["spans"]
                                   if s["font"].split("+")[-1] == "Wingdings3" and s["text"].strip() == "f"]
                count = sum(any(x0 <= x < x1 and abs(y - base) < .25 * b["size"]
                                for x0, _, x1, _, base in b["rows"]) for x, y in bullet_rows)
                if count and count == len(re.findall(r"(?<!\S)f\s", target)):
                    target = re.sub(r"(?<!\S)f(?=\s)", "•", target)
            if not target or b["skew"]:
                skipped.update(indices)
                warnings.extend(indices)
                continue
            area, centered = _room(b, page.rect, obstacles)
            plan = _fit(b, target, area, original)
            if not plan:
                skipped.update(indices)
                warnings.extend(indices)
                continue
            if b["ocr"] or plan[0] < min(b["size"], max(5.5, b["size"] * .73)):
                warnings.extend(indices)
            ready.append((b, area, centered, plan))
            obstacles.append(("translation", area * ~fitz.Matrix(b["angle"])))
        if ready:
            scan = _scan_image(page) if any(b["ocr"] for b, *_ in ready) else None
            rules = [box for b, *_ in ready for box in b.get("comparison_lines", ())]
            for box in rules:
                page.add_redact_annot(fitz.Rect(box), fill=False, cross_out=False)
            if rules:
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE,
                                      graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
                                      text=fitz.PDF_REDACT_TEXT_NONE)
            for b, *_ in ready:
                inverse = ~fitz.Matrix(b["angle"])
                for mark in b.get("marks", []):
                    box = fitz.Rect(mark)
                    mid = (box.y0 + box.y1) / 2
                    rect = fitz.Rect(box.x0, mid - .15, box.x1, mid + .15) * inverse
                    page.add_redact_annot(rect, fill=False, cross_out=False)
                for x0, y0, x1, y1, base in b["rows"]:
                    # Thin strips through the x-height prevent touching adjacent lines.
                    mid = min(y1, max(y0, base - .32 * b["size"]))
                    delta = min((y1 - y0) * .12, .09 * b["size"])
                    rect = fitz.Rect(x0, mid - delta, x1, mid + delta) * inverse
                    page.add_redact_annot(rect, fill=False, cross_out=False)
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE,
                                   graphics=fitz.PDF_REDACT_LINE_ART_NONE)
            fonts = {path: face for *_, plan in ready for path, face, _ in plan[3]}
            for path, face in fonts.items():
                _embed(page, path, face)
            shape = page.new_shape()
            colors = [_mask(shape, b, scan) if b["ocr"] else None for b, *_ in ready]
            for (b, area, centered, plan), ink in zip(ready, colors):
                _paint(shape, b, area, centered, plan, ink)
            shape.commit()
    finally:
        if rotation:
            page.set_rotation(rotation)
    return warnings
