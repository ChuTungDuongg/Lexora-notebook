"""Build new authored Reader PDFs. Frozen copies are the evaluation assets."""

import argparse
import json
import os
from pathlib import Path

import pymupdf

SOURCE = Path("eval/reader/v1/fixtures.json")


def generate(folder: Path) -> None:
    data = json.loads(SOURCE.read_bytes())
    alternate = json.loads(json.dumps(data["lab"]))
    alternate["title"] += " · Bản 2"
    alternate["chapters"][2][1] = alternate["chapters"][2][1].replace(
        "Giấy A giữ 8 gam, giấy B giữ 6 gam", "Giấy A giữ 5 gam, giấy B giữ 9 gam"
    )
    alternate["chapters"][4][1] = alternate["chapters"][4][1].replace("giấy A", "giấy B")
    data["lab2"] = alternate
    folder.mkdir(parents=True, exist_ok=True)
    font = str(Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / "arial.ttf")
    if any((folder / f"{key}.pdf").exists() for key in data):
        raise FileExistsError("Choose an empty output directory")
    for key, item in data.items():
        with pymupdf.open() as pdf:
            pdf.set_metadata(
                dict(title=item["title"], subject="Lexora evaluation fixture, original fictional data")
            )
            for index, (heading, *paragraphs) in enumerate(item["chapters"], 1):
                page = pdf.new_page()
                page.insert_font(fontname="ReaderSans", fontfile=font)
                ink = (0.08, 0.19, 0.33)
                page.insert_text((48, 55), item["title"], fontsize=20, fontname="ReaderSans", color=ink)
                page.draw_line((48, 71), (547, 71), color=(0.2, 0.5, 0.65))
                page.insert_text((48, 104), heading, fontsize=17, fontname="ReaderSans", color=ink)
                for n, paragraph in enumerate(paragraphs):
                    x = 315 if key == "survey" and n else 48
                    y = 131 if key == "survey" else 131 + n * 85
                    right = (280 if n == 0 else 547) if key == "survey" else 547
                    written = page.insert_textbox(
                        pymupdf.Rect(x, y, right, y + 100),
                        paragraph,
                        fontname="ReaderSans",
                        fontsize=13,
                    )
                    if written < 0:
                        raise ValueError(f"Text overflow: {key} page {index}")
                samples = {
                    ("water", 5): [("Thứ hai", "80 L"), ("Thứ tư", "120 L"), ("Thứ sáu", "60 L")],
                    ("survey", 3): [("Entrance", "60 dBA"), ("Reading room", "44 dBA")],
                    ("lab", 3): [("A", "8 g"), ("B", "6 g"), ("C", "7 g")],
                    ("lab2", 3): [("A", "5 g"), ("B", "9 g"), ("C", "7 g")],
                }.get((key, index), [])
                for n, (label, amount) in enumerate(samples):
                    y = 395 + n * 34
                    page.draw_rect(pymupdf.Rect(48, y, 410, y + 34), color=ink, fill=(0.94, 0.97, 0.99))
                    page.insert_text((60, y + 22), label, fontname="ReaderSans", fontsize=13)
                    page.insert_text((290, y + 22), amount, fontname="ReaderSans", fontsize=13)
                page.insert_text(
                    (48, 790),
                    f"Lexora Reader · {index}/{len(item['chapters'])}",
                    fontname="ReaderSans",
                    fontsize=10,
                )
            pdf.subset_fonts()
            pdf.save(folder / f"{key}.pdf", deflate=True, no_new_id=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("destination", type=Path)
    generate(parser.parse_args().destination)
