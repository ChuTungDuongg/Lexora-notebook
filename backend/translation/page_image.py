"""One single-threaded SongNgu renderer. No database, credentials, or provider calls."""

import json
import math
import sys
from pathlib import Path
from typing import Any

import pymupdf as pdf

from songngu.pdf import layout, pages


def render(folder: Path, page_number: int, width: int, rows: list[dict[str, Any]]) -> tuple[bytes, int]:
    # Recover the original styles, baselines and font runs from the exact PDF.
    # The Web index appends numeric table cells, so do not zip the two lists.
    blocks = [dict(b) for b in pages.extract(folder, page_number) if b["text"].strip()]
    with pdf.open(folder / "source.pdf") as doc:
        page = doc[page_number - 1]
        translations = [str(b["text"]) for b in blocks]
        seen: set[int] = set()
        for row in rows:
            if row["block_type"] == "table_number":
                # Retain original numerals, separators, alignment and typography.
                continue
            i = row["block_index"]
            if i < 0 or i >= len(blocks) or i in seen:
                raise ValueError("Layout block no longer matches")
            block = blocks[i]
            expected = [round(v, 6) for v in pages.normalize(page, block["bbox"])]
            if expected != row["bbox"] or block["text"].strip() != row["source_text"]:
                raise ValueError("Layout geometry no longer matches")
            translations[i] = row["target_text"]
            seen.add(i)
        if not seen:
            raise ValueError("No typesettable translation")
        skipped: set[int] = set()
        warnings = layout.typeset(page, blocks, translations, skipped=skipped)
        if skipped:
            raise ValueError("Text does not fit the original layout")
        w, h = page.rect.width, page.rect.height
        scale = min(width / w, math.sqrt(16_000_000 / (w * h)), 8192 / h)
        pixels = page.get_pixmap(matrix=pdf.Matrix(scale, scale), alpha=False)
        return pixels.tobytes(output="png"), len(warnings)


if __name__ == "__main__":
    source = Path(sys.argv[1])
    request = json.load(sys.stdin.buffer)
    image, count = render(source, request["page"], request["width"], request["blocks"])
    (source / "page.png").write_bytes(image)
    (source / "warnings").write_text(str(count), encoding="ascii")
