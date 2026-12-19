"""Thin adapter connecting Lexora Web ingestion to the existing Desktop PDF extraction engine.

Reuses songngu.pdf.pages.extract and songngu.pdf.pages.normalize directly without duplicating
Desktop layout heuristics. Each extraction runs in a single-threaded, job-scoped temporary
directory so MuPDF handles are never shared across threads or users.
"""

from __future__ import annotations

import re
import shutil
import tempfile
import unicodedata
from bisect import bisect_left, bisect_right
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from operator import itemgetter
from pathlib import Path
from typing import Any

import pymupdf as pdf

from backend.translation.sentences import block_sentences, valid_rect
from songngu.pdf import pages as desktop_pages

ENGINE_VERSION = f"songngu-layout-v{desktop_pages.LAYOUT_VERSION}"


class ExtractionError(RuntimeError):
    """Structured extraction failure carrying retryability classification."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True)
class ExtractedBlock:
    block_index: int
    text: str
    bbox: tuple[float, float, float, float]
    normalized_bbox: tuple[float, float, float, float]
    block_type: str
    font_size: float
    flags: int
    angle: float
    sentences: tuple[dict[str, Any], ...] = ()

    row_links: tuple[int, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "block_index": self.block_index,
            "text": self.text,
            "bbox": list(self.bbox),
            "normalized_bbox": list(self.normalized_bbox),
            "block_type": self.block_type,
            "font_size": self.font_size,
            "flags": self.flags,
            "angle": self.angle,
            "sentences": list(self.sentences),
            "row_links": list(self.row_links) or None,
        }


@dataclass(frozen=True)
class ExtractedPageResult:
    page_number: int
    width: float
    height: float
    rotation: int
    extraction_status: str  # 'extracted' | 'empty' | 'needs_ocr'
    engine_version: str
    blocks: tuple[ExtractedBlock, ...]

    def page_dict(self) -> dict[str, Any]:
        return {
            "page_number": self.page_number,
            "width": self.width,
            "height": self.height,
            "rotation": self.rotation,
            "extraction_status": self.extraction_status,
            "block_count": len(self.blocks),
            "engine_version": self.engine_version,
        }


_Box = tuple[float, float, float, float]


def _union(a: _Box, b: _Box) -> _Box:
    # Keep native rawdict coordinates until the final rotation. Constructing a
    # MuPDF rectangle for every glyph dominates extraction on dense text pages.
    return min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])


class _PageGlyphs:
    """Index the text layer once. Never look up a sentence by its contents."""

    def __init__(self, page: pdf.Page) -> None:
        self.page = page
        # Mirror Desktop layout's ligature expansion. Avoid decoding image payloads.
        flags = pdf.TEXTFLAGS_RAWDICT & ~(
            pdf.TEXT_PRESERVE_IMAGES | pdf.TEXT_PRESERVE_LIGATURES | pdf.TEXT_CID_FOR_UNKNOWN_UNICODE
        )
        self.glyphs: list[tuple[float, int, float, str, _Box]] = []
        for block in page.get_text("rawdict", flags=flags)["blocks"]:
            for line in block.get("lines", ()):
                for span in line["spans"]:
                    for char in span["chars"]:
                        value = _compact(char["c"])
                        box = char["bbox"]
                        if value and box[0] < box[2] and box[1] < box[3]:
                            x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
                            self.glyphs.append((y, len(self.glyphs), x, value, box))
        self.glyphs.sort()

    def _row(self, bounds: pdf.Rect) -> list[tuple[str, _Box]]:
        """Restore the PDF stream order inside this specific Desktop line/cell."""
        first = bisect_left(self.glyphs, bounds.y0, key=itemgetter(0))
        last = bisect_right(self.glyphs, bounds.y1, key=itemgetter(0))
        hits = sorted(
            (order, value, box)
            for _, order, x, value, box in self.glyphs[first:last]
            if bounds.x0 <= x <= bounds.x1
        )
        return [(ch, box) for _, value, box in hits for ch in value]

    def locate(
        self, block: Mapping[str, Any], text: str, normalized_bbox: Sequence[float]
    ) -> list[dict[str, Any]]:
        sentences = block_sentences(text, normalized_bbox)
        if block.get("ocr") or block.get("skew") or not block.get("rows"):
            return sentences

        # Desktop stores line boxes in each paragraph's reading frame and joins
        # split words. Keep the actual printed hyphen in the preceding glyph box.
        inverse = ~pdf.Matrix(block.get("angle", 0))
        glyphs: list[tuple[str, int, _Box]] = []
        for line, row in enumerate(block["rows"]):
            chars = self._row(pdf.Rect(row[:4]) * inverse)
            if not chars:
                return sentences
            if (
                chars[0][0].islower()
                and len(glyphs) >= 3
                and glyphs[-1][0] == "-"
                and glyphs[-2][0].islower()
                and glyphs[-3][0].islower()
            ):
                _, _, hyphen = glyphs.pop()
                ch, previous, box = glyphs.pop()
                glyphs.append((ch, previous, _union(box, hyphen)))
            glyphs.extend((ch, line, box) for ch, box in chars)

        # All or nothing. An omitted, duplicated or reordered span could shift
        # every subsequent occurrence, particularly on a page with overlays.
        if "".join(g[0] for g in glyphs) != _compact(text):
            return sentences
        offset = 0
        for sentence in sentences:
            end = offset + len(_compact(sentence["source_text"]))
            boxes: dict[int, _Box] = {}
            for _, row_number, box in glyphs[offset:end]:
                boxes[row_number] = _union(boxes[row_number], box) if row_number in boxes else box
            offset = end
            rects = [
                [round(float(v), 6) for v in desktop_pages.normalize(self.page, box)]
                for box in boxes.values()
            ]
            if rects and all(valid_rect(rect) for rect in rects):
                sentence.update(precision="sentence", rects=rects)
        return sentences


def _compact(value: str) -> str:
    """Align glyphs despite NFC composition, layout spaces and expanded ligatures."""
    value = value.replace("\u00ad", "-").replace("\x07", " ")
    return "".join(unicodedata.normalize("NFKD", value).split())


class DesktopPdfExtractionAdapter:
    """Isolated per-job workspace adapter over songngu.pdf.pages."""

    @contextmanager
    def prepare_workspace(self, storage: Any, storage_key: str, job_id: str) -> Iterator[Path]:
        """Materialize private PDF bytes into a job-exclusive temp dir containing source.pdf."""
        workdir = Path(tempfile.mkdtemp(prefix=f"lexora_job_{job_id[:16]}_"))
        source_path = workdir / "source.pdf"
        try:
            try:
                size = storage.size(storage_key)
                with source_path.open("wb") as handle:
                    if size > 0:
                        for chunk in storage.read_range(storage_key, 0, size - 1):
                            handle.write(chunk)
            except FileNotFoundError as exc:
                raise ExtractionError(
                    "SOURCE_MISSING",
                    "Không tìm thấy bản gốc PDF trong kho lưu trữ riêng tư.",
                    retryable=False,
                ) from exc
            except OSError as exc:
                raise ExtractionError(
                    "STORAGE_READ_ERROR",
                    "Tạm thời không thể đọc tệp từ kho lưu trữ.",
                    retryable=True,
                ) from exc
            yield workdir
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

    def extract_page(self, workdir: Path, page_number: int) -> ExtractedPageResult:
        """Extract text blocks and normalized bounding boxes for a single 1-indexed page."""
        source_path = workdir / "source.pdf"
        try:
            with pdf.open(source_path) as doc:
                if page_number < 1 or page_number > len(doc):
                    raise ExtractionError(
                        "PAGE_OUT_OF_RANGE",
                        f"Trang {page_number} nằm ngoài phạm vi tài liệu.",
                        retryable=False,
                    )
                page = doc[page_number - 1]
                width = float(page.rect.width)
                height = float(page.rect.height)
                rotation = int(page.rotation or 0)
                has_images = bool(page.get_images(full=False))
                has_drawings = bool(page.get_drawings())
                raw_text_present = bool(page.get_text("text").strip())

                # Per Day 04 P0 boundary: pages without an embedded text layer are classified as
                # 'needs_ocr' (when visual/image content exists) or 'empty' without invoking
                # Desktop Tesseract OCR or fabricating text.
                from backend.vision.pages import proposals
                if raw_text_present and any(r["reason"] == "scan_or_watermark" for r in proposals(page)):
                    return ExtractedPageResult(page_number, width, height, rotation, "needs_ocr", ENGINE_VERSION, ())
                if not raw_text_present:
                    return ExtractedPageResult(
                        page_number=page_number,
                        width=width,
                        height=height,
                        rotation=rotation,
                        extraction_status="needs_ocr" if (has_images or has_drawings) else "empty",
                        engine_version=ENGINE_VERSION,
                        blocks=(),
                    )

            try:
                raw_blocks = desktop_pages.extract(workdir, page_number)
            except RuntimeError as exc:
                # Desktop layout.extract can trigger sparse-scan OCR when a large image covers a
                # page with minimal watermark text; if Tesseract is unavailable, report needs_ocr.
                if "tess" in str(exc).lower() or "ocr" in str(exc).lower():
                    return ExtractedPageResult(
                        page_number=page_number,
                        width=width,
                        height=height,
                        rotation=rotation,
                        extraction_status="needs_ocr",
                        engine_version=ENGINE_VERSION,
                        blocks=(),
                    )
                raise

            with pdf.open(source_path) as doc:
                page = doc[page_number - 1]
                glyphs = _PageGlyphs(page)
                blocks: list[ExtractedBlock] = []
                for blk in raw_blocks:
                    text = str(blk.get("text", "")).strip()
                    if not text:
                        continue
                    raw_box = blk.get("bbox", [0.0, 0.0, 0.0, 0.0])
                    bbox = (
                        float(raw_box[0]),
                        float(raw_box[1]),
                        float(raw_box[2]),
                        float(raw_box[3]),
                    )
                    norm = desktop_pages.normalize(page, bbox)
                    norm_bbox = (
                        round(float(norm[0]), 6),
                        round(float(norm[1]), 6),
                        round(float(norm[2]), 6),
                        round(float(norm[3]), 6),
                    )
                    size = float(blk.get("size", 0.0))
                    flags = int(blk.get("flags", 0))
                    angle = float(blk.get("angle", 0.0))
                    block_type = (
                        "ocr" if blk.get("ocr") else ("heading" if (flags & 16 and size >= 13) else "text")
                    )
                    blocks.append(
                        ExtractedBlock(
                            block_index=len(blocks),
                            text=text,
                            bbox=bbox,
                            normalized_bbox=norm_bbox,
                            block_type=block_type,
                            font_size=size,
                            flags=flags,
                            angle=angle,
                            sentences=tuple(glyphs.locate(blk, text, norm_bbox)),
                        )
                    )
                _recover_table_cells(page, blocks)
        except ExtractionError:
            raise
        except (pdf.FileDataError, RuntimeError) as exc:
            raise ExtractionError(
                "CORRUPTED_PDF",
                "Không thể giải mã trang PDF do tệp bị hỏng.",
                retryable=False,
            ) from exc
        except OSError as exc:
            raise ExtractionError(
                "EXTRACTION_IO_ERROR",
                "Lỗi đọc tạm thời khi trích xuất trang PDF.",
                retryable=True,
            ) from exc

        if blocks:
            status = "extracted"
        elif has_images or has_drawings:
            status = "needs_ocr"
        else:
            status = "empty"

        return ExtractedPageResult(
            page_number=page_number,
            width=width,
            height=height,
            rotation=rotation,
            extraction_status=status,
            engine_version=ENGINE_VERSION + ("+cells1" if any(b.row_links for b in blocks) else ""),
            blocks=tuple(blocks),
        )


def _recover_table_cells(page: pdf.Page, blocks: list[ExtractedBlock]) -> None:
    """Restore numeric-only words omitted from translation layout. Require a complete,
    unambiguous left-aligned grid below a common header baseline. Never join prose."""
    if page.rotation or not blocks:
        return
    headers = [b for b in blocks if b.block_type == "heading" and not b.angle]
    if len(headers) < 2:
        return
    words = [w for w in page.get_text("words", sort=True) if re.fullmatch(r"[-+−]?\d[\d.,]*%?", w[4])]
    original = blocks.copy()
    for label in original:
        x, y, right, bottom = label.bbox
        height = bottom - y
        if label.angle or label.block_type != "text" or height <= 0 or len(label.text) > 60:
            continue
        cells = sorted(
            (
                w
                for w in words
                if w[0] > right + height
                and abs(w[1] - y) < height * 0.25
                and abs(w[3] - bottom) < height * 0.25
            ),
            key=itemgetter(0),
        )
        if not cells or len(cells) > 15:
            continue
        above = [h for h in headers if abs(h.bbox[0] - x) < height * 0.4 and 0 < y - h.bbox[3] < height * 12]
        if not above:
            continue
        head = max(above, key=lambda h: h.bbox[1])
        cols = sorted(
            [h for h in headers if abs(h.bbox[1] - head.bbox[1]) < height * 0.25], key=lambda h: h.bbox[0]
        )
        if len(cols) != len(cells) + 1 or cols[0] != head:
            continue
        if any(abs(w[0] - h.bbox[0]) > height * 0.4 for w, h in zip(cells, cols[1:], strict=True)):
            continue
        if any(pdf.Rect(w[:4]).intersects(pdf.Rect(b.bbox)) for w in cells for b in blocks):
            continue
        values: list[ExtractedBlock] = []
        for w in cells:
            x0, y0, x1, y1 = desktop_pages.normalize(page, w[:4])
            norm = (round(x0, 6), round(y0, 6), round(x1, 6), round(y1, 6))
            if not valid_rect(norm):
                break
            values.append(
                ExtractedBlock(
                    len(blocks) + len(values),
                    w[4],
                    tuple(w[:4]),
                    norm,
                    "table_number",
                    label.font_size,
                    0,
                    0,
                    tuple(block_sentences(w[4], norm)),
                )
            )
        if len(values) == len(cells):
            blocks.extend(values)
            blocks[label.block_index] = replace(label, row_links=tuple(b.block_index for b in cols + values))
