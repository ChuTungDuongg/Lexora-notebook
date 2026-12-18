"""Regenerate the English economics fixture from fictional data, without external assets."""

from pathlib import Path

import pymupdf as pdf

DEST = Path(__file__).resolve().parents[1] / "docs" / "samples" / "market-days.pdf"
NAVY = (0.07, 0.19, 0.28)
TEAL = (0, 0.43, 0.41)
LIGHT = (0.90, 0.96, 0.95)
MUTED = (0.28, 0.38, 0.45)
WHITE = (1, 1, 1)


def create_sample() -> bytes:
    with pdf.open() as document:
        document.set_metadata({"title": "Market Days", "author": "Lexora", "subject": "Fictional sales data"})
        page = document.new_page(width=595, height=842)

        def label(x, y, text, size=12, color=NAVY, font="helv"):
            page.insert_text((x, y), text, fontsize=size, color=color, fontname=font)

        page.draw_rect((0, 0, 595, 179), color=None, fill=NAVY)
        page.draw_rect((0, 0, 10, 179), color=None, fill=TEAL)
        label(
            48,
            49,
            "LEXORA     /     FIELD NOTES                                   ECONOMICS     01",
            11,
            WHITE,
            "hebo",
        )
        label(48, 111, "Market Days", 40, WHITE, "hebo")
        label(48, 146, "What changed at a street market in April?", 17, WHITE)
        label(48, 231, "Two months at one stall", 21, TEAL, "hebo")
        label(48, 264, "A vendor sold 120 baskets in March and 150 baskets in April.", 16, NAVY, "tiro")
        label(48, 289, "The price stayed at 10 dollars per basket in both months.", 16, NAVY, "tiro")
        label(48, 348, "TABLE 1    /    SALES BEFORE EXPENSES", 11, TEAL, "hebo")
        rows = [
            ("Month", "Baskets sold", "Sales in dollars"),
            ("March", "120", "1,200"),
            ("April", "150", "1,500"),
        ]
        for i, row in enumerate(rows):
            top = 365 + 44 * i
            page.draw_rect((48, top, 547, top + 44), color=None, fill=[NAVY, LIGHT, WHITE][i])
            for x, value in zip((63, 211, 385), row, strict=True):
                label(x, top + 27, value, 13, WHITE if i == 0 else NAVY, "hebo" if i == 0 else "helv")
        page.draw_line((48, 497), (547, 497), color=TEAL)
        label(48, 546, "What the figures can tell us", 21, TEAL, "hebo")
        label(48, 583, "The vendor sold 30 more baskets in April than in March.", 16, NAVY, "tiro")
        label(48, 608, "That was a 25% increase in the number of baskets sold.", 16, NAVY, "tiro")
        label(48, 651, "The vendor did not record any costs. Sales alone cannot tell us", 16, NAVY, "tiro")
        label(48, 676, "how much profit the stall earned.", 16, NAVY, "tiro")
        page.draw_line((48, 765), (547, 765), color=MUTED, width=0.5)
        label(48, 790, "Fictional data for testing the bilingual reader.", 11, MUTED)
        label(520, 790, "01", 11, TEAL, "hebo")
        return document.tobytes(garbage=4, deflate=True, no_new_id=True)


if __name__ == "__main__":
    DEST.parent.mkdir(parents=True, exist_ok=True)
    DEST.write_bytes(create_sample())
