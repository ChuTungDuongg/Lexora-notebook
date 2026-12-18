"""Recover numeric ≤/≥ signs drawn as two separate PDF objects."""
import re

import pymupdf as fitz


_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
_SIGN = re.compile(r"(?<![^\s(])([<>])\s*(\d+(?:[.,]\d+)?)(?!\d|[.,]\d)")
_INCLUSIVE = {"<": "≤", ">": "≥"}


def _positions(text):
    """Only unambiguous thresholds, never reconstruct mathematical expressions."""
    if "<" not in text and ">" not in text:
        return
    numbers = _NUMBER.findall(text)
    for match in _SIGN.finditer(text):
        before, after = text[:match.start()].rstrip(), text[match.end():].lstrip()
        if (numbers.count(match[2]) != 1 or re.search(r"(?:\b\w|\d|[=+*/^−×÷-])$", before)
                or re.match(r"[=+*/^−×÷-]|[eE][+-]?\d", after)):
            continue
        yield (match[1], match[2]), match.start()


def _underline(paths, char, span):
    """Require a single thin, matching-color rule covering just this glyph."""
    x0, _, x1, _ = char["bbox"]
    base, size = char["origin"][1], span["size"]
    color = fitz.sRGB_to_pdf(span["color"])
    near = []
    for path in paths:
        left, top, right, bottom = path["rect"]
        if (path["type"] == "s" and base < top < base + .2 * size
                and bottom - top < .02 * size and left < x1 + .1 * size and right > x0 - .1 * size):
            near.append(path)
    if len(near) != 1:
        return None
    path = near[0]
    left, top, right, bottom = path["rect"]
    thick = path["width"]
    if (len(path["items"]) != 1 or path["items"][0][0] != "l" or path["closePath"]
            or path["dashes"] != "[] 0" or path["stroke_opacity"] < .95
            or not 0 < thick <= .09 * size or abs(top - bottom) > .01
            or max(abs(left - x0), abs(right - x1)) > .035 * size
            or not path["color"] or max(abs(a - b) for a, b in zip(color, path["color"])) > .04):
        return None
    pad = thick / 2 + .02
    return [left - pad, top - pad, right + pad, bottom + pad]


def _marks(page, candidates):
    paths = page.get_cdrawings()
    if not paths or len(paths) > 3000:
        return
    data = page.get_text("rawdict", flags=fitz.TEXTFLAGS_RAWDICT & ~fitz.TEXT_PRESERVE_IMAGES)
    for part in data["blocks"]:
        for line in part.get("lines", []):
            if line["dir"] != (1, 0):
                continue
            chars = [(char, span) for span in line["spans"] for char in span["chars"]]
            raw = "".join(c["c"] for c, _ in chars)
            if len(raw) != len(chars):
                continue
            for key, pos in _positions(raw):
                if key not in candidates:
                    continue
                char, span = chars[pos]
                if span.get("alpha", 255) == 0 or span["font"] == "GlyphLessFont":
                    continue
                x, y = char["origin"]
                owners = [(i, offset) for i, offset, rows in candidates[key]
                          if any(x0 <= x < x1 and abs(y-base) < .2 for x0, _, x1, _, base in rows)]
                if len(owners) == 1 and (box := _underline(paths, char, span)):
                    i, offset = owners[0]
                    yield i, offset, key, box


def recover(page, blocks, translations=None, edited=()):
    """Return corrected copies. Stored translations and user edits stay intact."""
    result = list(blocks)
    values = None if translations is None else list(translations)
    candidates = {}
    for i, block in enumerate(blocks):
        if i in edited or block.get("ocr") or block.get("angle") or block.get("skew"):
            continue
        for key, offset in _positions(block["text"]):
            candidates.setdefault(key, []).append((i, offset, block["rows"]))
    if not candidates:
        return result, values
    for i, pos, key, box in _marks(page, candidates):
        block = result[i]
        text, sign = block["text"], _INCLUSIVE[key[0]]
        result[i] = dict(block, text=text[:pos] + sign + text[pos+1:],
                         comparison_lines=[*block.get("comparison_lines", []), box])
        if values is not None:
            target = values[i]
            offset = dict(_positions(target)).get(key)
            if offset is not None:
                values[i] = target[:offset] + sign + target[offset+1:]
    return result, values
