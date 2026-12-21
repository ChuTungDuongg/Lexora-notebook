"""Render a saved translation in an isolated local process."""

import json
import sys
from pathlib import Path

import pymupdf as pdf

from .page_image import typeset_page


def render(folder: Path, paired: bool, rows_by_page: dict) -> None:
    with (
        pdf.open(folder / "source.pdf") as original,
        pdf.open(folder / "source.pdf") as translated,
        pdf.open() as output,
    ):
        for page in translated:
            rows = rows_by_page.get(str(page.number + 1), [])
            if any(row["block_type"] != "table_number" for row in rows):
                typeset_page(folder, page, rows)
            if page.rotation:
                page.remove_rotation()
                original[page.number].remove_rotation()
        # Import only page content, so annotations and document actions aren't copied.
        for number, page in enumerate(translated):
            w, h = page.rect.width, page.rect.height
            sheet = output.new_page(width=w * (2 if paired else 1), height=h)
            if paired and original[number].get_contents():
                sheet.show_pdf_page(pdf.Rect(0, 0, w, h), original, number)
            if page.get_contents():
                left = w if paired else 0
                sheet.show_pdf_page(pdf.Rect(left, 0, left + w, h), translated, number)
        output.set_metadata({"creator": "Lexora"})
        output.save(folder / "export.pdf", garbage=3, deflate=True)


if __name__ == "__main__":
    payload = json.load(sys.stdin.buffer)
    render(Path(sys.argv[1]), payload["paired"], payload["pages"])
