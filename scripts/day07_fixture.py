"""Generate a synthetic two-page PDF for source-link and contextual translation QA."""

from __future__ import annotations

import argparse
from pathlib import Path

import pymupdf as pdf

REPEATED = "The result was unchanged."
EXAMPLES = (
    "The retriever achieved 92% recall. Recall@5 was 0.85.",
    "The manufacturer issued a recall of 120 devices.",
    "The dose must not exceed 5 mg. The gap was 12.5 mm.",
    "The gain was 3.5%. The formula is F = ma.",
    "Recall improved after we indexed the missing abstracts.",
    "The toy recall affected three factories.",
)


def make_fixture(path: Path) -> None:
    """Use fixed-width Courier at 12 pt (7.2 pt per character)."""
    with pdf.open() as doc:
        page = doc.new_page(width=600, height=800)
        page.insert_text((60, 80), "Reader sample", fontname="cobo", fontsize=16)
        page.insert_text((60, 125), f"{REPEATED} {REPEATED}", fontname="cour", fontsize=12)
        page.insert_text(
            (60, 180),
            "These findings were indepen-\ndently verified in another sample.",
            fontname="cour",
            fontsize=12,
            lineheight=1.25,
        )
        for i, text in enumerate(EXAMPLES):
            page.insert_text((60, 250 + 60 * i), text, fontname="cour", fontsize=12)

        page = doc.new_page(width=600, height=800)
        page.insert_text((120, 100), REPEATED, fontname="cour", fontsize=12)
        for x, heading in ((45, "Left"), (320, "Right")):
            page.insert_text(
                (x, 170),
                f"{heading} column reports\nthe baseline and the\nfinal measurements.",
                fontname="cour",
                fontsize=12,
                lineheight=1.25,
            )
        page.insert_text((45, 280), "Fig. 1: Measured gaps.", fontname="cour", fontsize=12)
        for y, row in ((330, ("Group", "Gap")), (355, ("Control", "12.5 mm")), (380, ("Trial", "5 mm"))):
            for x, cell in zip((45, 320), row, strict=True):
                page.insert_text((x, y), cell, fontname="cour", fontsize=12)
        with path.open("xb") as output:
            output.write(doc.tobytes(no_new_id=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New PDF path outside the repository")
    make_fixture(parser.parse_args().output)
