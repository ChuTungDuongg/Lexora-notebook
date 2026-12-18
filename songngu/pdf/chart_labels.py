"""Conservative recovery of axis labels converted to vector outlines.

Keep numeric ticks, symbols and units exactly as drawn. Use OCR for the words
only; the paths themselves are the authority for position and baseline.
"""
from collections import Counter
import math
import os
import re
from statistics import median

import pymupdf as pdf

from songngu.pdf import layout


def _ink(line, glyphs):
    box = line["rect"]
    text = line["text"]
    if line["angle"] or not re.fullmatch(r"[A-Za-z]{3,}(?: [A-Za-z]+){0,4}", text):
        return None
    # Tesseract's box may include the neighboring row of ticks. Require
    # corroborating outlines with a shared baseline for every word.
    hits = [g for g in glyphs if box.intersects(g) and
            (g & box).get_area() > .65 * g.get_area()]
    letters = len(text.replace(" ", ""))
    if not letters - 1 <= len(hits) <= letters + 1:
        return None
    baseline = median(g.y1 for g in hits)
    height = median(g.height for g in hits)
    if sum(abs(g.y1 - baseline) < .18 * height for g in hits) < .65 * len(hits):
        return None
    bounds = pdf.Rect()
    for g in hits:
        bounds |= g
    if abs(bounds.width - box.width) > .5 * height or bounds.height > 2 * height:
        return None
    return bounds, baseline, text


def _center(rect):
    return (rect.x0 + rect.x1) / 2


def _group(rows):
    groups = []
    for r, base, word in sorted(rows, key=lambda row: row[1]):
        for candidate in groups[::-1]:
            last, prev, _ = candidate[-1]
            em = max(r.height, last.height)
            if (abs(_center(r) - _center(last)) < .65 * em
                    and .85 * em < base - prev < 1.85 * em
                    and r.y0 > last.y1 and word[0].islower()):
                candidate.append((r, base, word))
                break
        else:
            groups.append([(r, base, word)])
    return groups


def _boxed_words(page, blocks):
    """Read tiny isolated axis captions masked off from their tick lines."""
    seen = [pdf.Rect(b["bbox"]) for b in blocks if b.get("bbox")]
    drawings = page.get_cdrawings()
    attempts = 0
    for i, path in enumerate(drawings):
        if (path["type"] != "f" or path.get("fill") != (1., 1., 1.)
                or path.get("fill_opacity") != 1 or len(path["items"]) != 1
                or path["items"][0][0] != "re"):
            continue
        box = pdf.Rect(path["rect"])
        if (not (5 < box.height < 16 and box.height * 1.8 < box.width < 70)
                or any(box.intersects(r) for r in seen)):
            continue
        letters = [pdf.Rect(item["rect"]) for item in drawings[i + 1:]
                   if item.get("fill") == (0., 0., 0.) and box.contains(item["rect"])]
        if not 4 <= len(letters) <= 20:
            continue
        ink = pdf.Rect()
        for glyph in letters:
            ink |= glyph
        if not box.contains(ink + (-.8, -.5, .8, .5)):
            continue
        if attempts >= 5:
            return
        attempts += 1
        pix = page.get_pixmap(clip=box, dpi=360)
        tile = pdf.Pixmap(pdf.csRGB, pdf.IRect(0, 0, pix.width + 30, pix.height + 30), False)
        tile.clear_with(255)
        pix.set_origin(15, 15)
        tile.copy(pix, pix.irect)
        tile.set_dpi(360, 360)
        with pdf.open(stream=tile.pdfocr_tobytes(language="eng", tessdata=os.environ.get("TESSDATA_PREFIX")),
                      filetype="pdf") as recognized:
            word = recognized[0].get_text().strip()
        if re.fullmatch(r"[A-Za-z]+", word) and len(word) == len(letters):
            yield [(ink, median(r.y1 for r in letters), word)]


def supplement(page, blocks):
    """Return *additional* editable blocks, never replacing the native ones."""
    if not blocks or page.rotation or any(b.get("ocr") for b in blocks):
        return []
    marks = page.get_bboxlog()
    glyphs = [pdf.Rect(b) for k, b in marks if k == "fill-path"
              and .2 < b[2] - b[0] < 18 and 1 < b[3] - b[1] < 18]
    if not 20 <= len(glyphs) <= 1600:
        return []
    if sum(n >= 7 for n in Counter(round(g.y1) for g in glyphs).values()) < 2:
        return []
    dpi = min(240, int(72 * math.sqrt(12_000_000 / max(1, page.rect.get_area()))))
    if dpi < 150:
        return []
    try:
        tp = page.get_textpage_ocr(full=False, flags=layout._FLAGS, dpi=dpi, language="eng",
                                   tessdata=os.environ.get("TESSDATA_PREFIX"))
    except (RuntimeError, ValueError, OSError):
        return []
    data = tp.extractDICT()
    # Partial OCR also retains native text. Isolate the recognized spans.
    for b in data["blocks"]:
        for row in b.get("lines", []):
            row["spans"] = [s for s in row["spans"] if s["font"] == "GlyphLessFont"]
    rows = [candidate for line in layout._lines(data, True)
            if (candidate := _ink(line, glyphs))]
    if len(rows) < 2:
        return []
    obstacles = [pdf.Rect(b) for k, b in marks if k != "fill-path"]
    result = []
    groups = _group(rows)
    if len(marks) < 2000:
        try:
            groups.extend(_boxed_words(page, blocks))
        except (RuntimeError, ValueError, OSError):
            pass
    for group in groups:
        if len(group) > 5:
            continue
        bounds = pdf.Rect()
        for rect, _, _ in group:
            bounds |= rect
        padding = bounds + (-1.5, -.75, 1.5, .75)
        boxed = len(group) == 1 and group[0] not in rows
        if any(bounds.intersects(pdf.Rect(b["bbox"])) for b in result):
            continue
        if not boxed and (any(padding.intersects(b) for b in obstacles)
                          or any(padding.intersects(g) and not bounds.contains(g) for g in glyphs)):
            continue
        em = ((group[-1][1] - group[0][1]) / (len(group) - 1) / 1.18
              if len(group) > 1 else bounds.height / .75)
        draw_rows = [[*r, base + .1 * em] for r, base, _ in group]
        result.append(dict(text=" ".join(t for _, _, t in group), font="Arial", flags=0,
                           size=em, color=0, bbox=list(bounds), angle=0, skew=False,
                           ocr=True, chart_label=True, rows=draw_rows, marks=[], prefix=None))
    return result
