"""Local classification and bounded, single-region PyMuPDF rasterization."""

import hashlib
import json
from typing import Any

import pymupdf as pdf

REVISION = "pymupdf-region-v1"
Row = dict[str, Any]


def digest(*values: Any) -> str:
    return hashlib.sha256(json.dumps(values, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def proposals(page: pdf.Page, threshold: float = 0.65, *, figures: bool = False) -> list[Row]:
    bounds = page.rect
    area = bounds.get_area()
    if area <= 0:
        return []
    text = page.get_text("text").strip()
    useful = sum(c.isalnum() for c in text)
    broken = sum(c == "�" or 0xE000 <= ord(c) <= 0xF8FF for c in text)
    images = []
    for item in page.get_image_info():
        rect = pdf.Rect(item["bbox"]) * page.rotation_matrix & bounds
        if rect.get_area() >= 0.08 * area and min(item["width"], item["height"]) >= 64:
            images.append(rect)
    # Merge overlaps and strips before considering a whole-page scan.
    merged: list[Any] = []
    for rect in images:
        for old in merged.copy():
            if (rect + (-1, -1, 1, 1)).intersects(old):
                rect |= old
                merged.remove(old)
        merged.append(rect)
    largest = max((r.get_area() / area for r in merged), default=0)
    scan = largest >= threshold and (useful < 48 or len(text.split()) <= 4)
    proposals = []
    if scan or (broken >= 3 and broken > useful * 0.12):
        proposals = [("vision_ocr", "scan_or_watermark" if scan else "damaged_text", bounds)]
    else:
        for rect in sorted(merged, key=lambda r: -r.get_area())[:4]:
            nearby = pdf.Rect(rect.x0, max(0, rect.y0 - 55), rect.x1, min(bounds.y1, rect.y1 + 30))
            caption = page.get_text("text", clip=nearby * page.derotation_matrix).casefold()
            if "table " in caption or "bảng " in caption:
                proposals.append(("table_extraction", "image_table", nearby))
            elif not useful:
                proposals.append(("vision_ocr", "image_only", rect))
            elif figures:
                proposals.append(("figure_understanding", "selected_figure", rect))
    regions: list[Row] = []
    accepted: list[Any] = []
    for purpose, reason, rect in proposals:
        if any(rect.intersects(old) for old in accepted):
            continue
        accepted.append(rect)
        crop = [round(v / d, 6) for v, d in zip(rect, [bounds.width, bounds.height] * 2, strict=True)]
        clip = (
            pdf.Rect(*[x * d for x, d in zip(crop, [bounds.width, bounds.height] * 2, strict=True)]) & bounds
        )
        scale = min(2.0, 1800 / max(clip.width, clip.height))
        pixels = (clip * pdf.Matrix(scale, scale)).irect
        info = dict(
            page_number=page.number + 1,
            crop_rect=crop,
            purpose=purpose,
            reason=reason,
            rotation=page.rotation,
            revision=REVISION,
            native_text=bool(text),
            width=pixels.width,
            height=pixels.height,
            precision="page" if rect == bounds else "region",
        )
        regions.append(dict(info, region_id=digest(info)))
    return regions


def render(page: pdf.Page, region: Row) -> bytes:
    box = page.rect
    clip = (
        pdf.Rect(*[x * y for x, y in zip(region["crop_rect"], [box.width, box.height] * 2, strict=True)])
        & box
    )
    scale = min(2.0, 1800 / max(clip.width, clip.height))
    if region["width"] * region["height"] > 3_300_000 or page.rotation != region["rotation"]:
        raise ValueError("Invalid crop")
    pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=clip, alpha=False, annots=False)
    if pix.width > region["width"] or pix.height > region["height"]:
        raise ValueError("Unexpected image size")
    data: bytes = pix.tobytes("png")
    if len(data) > 6_000_000:
        raise ValueError("Image too large")
    return data
