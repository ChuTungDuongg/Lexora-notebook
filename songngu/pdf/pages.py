"""The PDF executor is single-threaded. Never share a MuPDF object with another thread."""
from __future__ import annotations
import math
import re
from pathlib import Path
from typing import cast

import pymupdf as pdf
from songngu.pdf import layout
from songngu.pdf import chart_labels
from songngu.pdf import comparison_marks
from songngu.books.catalog import PageDraft, PageRecord, PdfBlock, Section
from songngu.translation.medical_quality import check_translation
from songngu.books.storage import get_json as get_json, write_json as write_json

LAYOUT_VERSION = 2


def inspect(path):
    try:
        opened = pdf.open(path, filetype="pdf")
    except (pdf.FileDataError, RuntimeError):
        # Release the parser traceback and its file handle before unlinking on Windows.
        opened = None
    if opened is None:
        raise ValueError("Dữ liệu PDF bị hỏng hoặc chưa đầy đủ.")
    with opened as doc:
        if doc.needs_pass:
            raise ValueError("PDF có mật khẩu. Hãy mở khóa và lưu bản PDF mới trước khi nhập.")
        if not doc.is_pdf or not doc.page_count:
            raise ValueError("Không tìm thấy trang PDF nào.")
        toc = [[level, title.strip(), num] for level, title, num in doc.get_toc()
               if 1 <= num <= len(doc) and title.strip()]
        return dict(pages=len(doc), toc=toc)


def extract(folder: Path, number: int) -> list[PdfBlock]:
    with pdf.open(folder / "source.pdf") as doc:
        page = doc[number-1]
        blocks = layout.extract(page)
        return cast(list[PdfBlock], blocks + chart_labels.supplement(page, blocks))


def visible_area(page):
    """Estimate document margins from a low-resolution rendering, including figures."""
    from PIL import Image
    zoom = 500 / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pdf.Matrix(zoom, zoom), colorspace=pdf.csGRAY, alpha=False)
    image = Image.frombytes("L", (pix.width, pix.height), pix.samples)
    box = image.point(lambda c: 255 if c < 238 else 0).getbbox()
    if box:
        x, y, r, b = box
        # A small text fragment alone should not suddenly fill the viewport.
        xpad = min(x/pix.width, 1-r/pix.width, .135)
        ypad = min(y/pix.height, 1-b/pix.height, .125)
        return [max(0, xpad-.014), max(0, ypad-.012)]
    return [0, 0]


def normalize(page, box):
    rect = pdf.Rect(box) * page.rotation_matrix
    return [max(0, min(1, v)) for v in (
        rect.x0 / page.rect.width, rect.y0 / page.rect.height,
        rect.x1 / page.rect.width, rect.y1 / page.rect.height)]


def compare(text, translation):
    warnings = check_translation(text, translation)
    if warnings:
        return " · ".join(warnings)
    # Allow bibliographic titles and abbreviations. Probe the body for copied
    # phrases even when the sentences on either side were translated.
    body = re.split(r"\((?:Modified from|From|Adapted from)\s", text, flags=re.I)[0]
    body = re.sub(r"\((?:dyne|mm Hg|mL/|mg/)[^()]*\)", "", body)
    def phrases(s):
        words = re.findall(r"[^\W\d_]+", s.casefold())
        return {tuple(words[i:i+4]) for i in range(len(words)-3)
                if any(len(w)>3 and w.isascii() for w in words[i:i+4])}
    if re.search(r"\bdoi:|et al\.|(?:19|20)\d\d *; *\d+", body, re.I):
        return ""
    if (body.casefold().strip() == translation.casefold().strip()
            and re.search(r"[a-zA-Z]{3,}", body)
            and not re.fullmatch(r"[A-Z\d₀-₉]{1,6}|(?:https?://|www\.)\S+", body)) or (
            phrases(body) & phrases(translation)):
        return "Còn chữ tiếng Anh cần đối chiếu"
    return ""


def _content(page, record):
    if record.get("layout_version") == LAYOUT_VERSION:
        return record["blocks"], record["vi"]
    return comparison_marks.recover(page, record["blocks"], record["vi"], record.get("edited", ()))


def assess(folder: Path, number: int, draft: PageDraft) -> PageRecord:
    record = cast(PageRecord, draft)
    with pdf.open(folder / "source.pdf") as doc:
        page = doc[number - 1]
        blocks, vi = _content(page, record)
        record.update(blocks=blocks, vi=vi, layout_version=LAYOUT_VERSION)
        record["crop"] = visible_area(page)
        record["boxes"] = [normalize(page, b["bbox"]) for b in blocks]
        skipped = set()
        flags = set(layout.typeset(page, blocks, vi, skipped=skipped)) if blocks else set()
        record["issues"] = [
            "Không dàn được bản dịch, trang vẫn hiển thị chữ gốc" if i in skipped else
            compare(block["text"], trans) or
            ("Đối chiếu chữ nhận dạng từ hình" if block.get("ocr") else
             "Kiểm tra bố cục và cỡ chữ" if i in flags else "")
            for i, (block, trans) in enumerate(zip(blocks, vi))]
        record["ocr"] = any(b.get("ocr") for b in blocks)
        record["version"] = record.get("version", 0) + 1
        return record


def inferred_headings(blocks: list[PdfBlock], values: list[str]) -> list[Section]:
    """Offer navigable headings for books without a PDF outline."""
    from statistics import median
    sizes = [b["size"] for b in blocks if len(b["text"]) > 75]
    if not sizes:
        return []
    normal = median(sizes)
    headings = []
    for b, title in zip(blocks, values):
        ratio = b["size"]/normal
        if (b["angle"] or b.get("ocr") or not 4 <= len(b["text"]) <= 115
                or b["text"].endswith((".", ":", ",")) or b["text"] == "OUTLINE"):
            continue
        if ratio >= 1.45 or (ratio >= 1.045 and (b["flags"] & 16)):
            headings.append((1 if ratio >= 1.25 else 2, title))
    return headings


def remove_obscured_text(page):
    """Exclude hidden runs under final image masks even from PDF text selection."""
    if any(page.annots(types=(pdf.PDF_ANNOT_REDACT,))):
        return
    masks = []
    for kind, box in reversed(page.get_bboxlog()):
        if "text" in kind:
            break
        if kind == "fill-image":
            masks.append(pdf.Rect(box))
    if not masks or len(masks)>20:
        return
    changed = False
    for line in layout._lines(page.get_text("dict", flags=layout._FLAGS), False):
        box = line["rect"] * ~pdf.Matrix(line["angle"])
        if not line["ocr"] and any(r.contains(box) for r in masks):
            mid = (box.y0 + box.y1)/2
            page.add_redact_annot(pdf.Rect(box.x0,mid-.1,box.x1,mid+.1), fill=False, cross_out=False)
            changed = True
    if changed:
        page.apply_redactions(images=pdf.PDF_REDACT_IMAGE_NONE, graphics=pdf.PDF_REDACT_LINE_ART_NONE)


def image(folder, number, lang, width):
    with pdf.open(folder / "source.pdf") as doc:
        page = doc[number-1]
        if lang == "vi":
            data = get_json(folder / f"{number}.json")
            if not data:
                raise FileNotFoundError()
            if data["blocks"]:
                layout.typeset(page, *_content(page, data))
        w, h = page.rect.width, page.rect.height
        zoom = min(width / w, math.sqrt(16_000_000 / (w*h)), 8192/h)
        pix = page.get_pixmap(matrix=pdf.Matrix(zoom, zoom), alpha=False)
        return pix.tobytes(output="png")


def export(folder: Path, target: Path, lang, numbers, meta):
    """Rebuild a new PDF from page content. No JavaScript, form actions or attachments."""
    with pdf.open(folder / "source.pdf") as en, pdf.open(folder / "source.pdf") as vi, pdf.open() as result:
        # A MuPDF graft map records the source xref limit on the first copy.
        # Finish adding every font, mask and transformed resource before copying.
        for num in numbers:
            rec = get_json(folder / f"{num}.json")
            if not rec:
                raise ValueError("Cần dịch xong trước khi xuất.")
            translated = vi[num-1]
            remove_obscured_text(translated)
            if lang == "both":
                remove_obscured_text(en[num-1])
            if rec["blocks"]:
                layout.typeset(translated, *_content(translated, rec))
            src = en[num-1]
            if src.rotation:
                src.remove_rotation()
                translated.remove_rotation()
        for num in numbers:
            src = en[num-1]
            translated = vi[num-1]
            w, h = src.rect.width, src.rect.height
            pair = lang == "both"
            sheet = result.new_page(width=w*(2 if pair else 1), height=h)
            if pair and src.get_contents():
                sheet.show_pdf_page(pdf.Rect(0, 0, w, h), en, num-1)
            if translated.get_contents():
                a = w if pair else 0
                sheet.show_pdf_page(pdf.Rect(a, 0, a+w, h), vi, num-1)
        if len(numbers) == len(en) and meta["toc"]:
            localized = meta.get("toc_vi", {})
            toc = []
            for level, title, num in meta["toc"]:
                prev = toc[-1][0] if toc else 0
                toc.append([min(max(level, 1), prev+1), localized.get(title, title), num])
            result.set_toc(toc)
        result.set_metadata({"title": meta["title"], "creator": "Song Ngữ"})
        try:
            result.subset_fonts()
        except Exception:
            # Unsupported subset formats can be kept embedded at full size.
            pass
        result.save(target, garbage=3, deflate=True)
