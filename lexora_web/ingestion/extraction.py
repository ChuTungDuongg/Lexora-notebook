"""Thin adapter connecting Lexora Web ingestion to the existing Desktop PDF extraction engine.

Reuses songngu.pdf.pages.extract and songngu.pdf.pages.normalize directly without duplicating
Desktop layout heuristics. Each extraction runs in a single-threaded, job-scoped temporary
directory so MuPDF handles are never shared across threads or users.
"""

from __future__ import annotations

import shutil
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

import pymupdf as pdf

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
                        "ocr"
                        if blk.get("ocr")
                        else ("heading" if (flags & 16 and size >= 13) else "text")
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
                        )
                    )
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
            engine_version=ENGINE_VERSION,
            blocks=tuple(blocks),
        )
