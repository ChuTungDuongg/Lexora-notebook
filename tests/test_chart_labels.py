from pathlib import Path

import pymupdf as pdf
from PIL import Image, ImageChops

from songngu.pdf import chart_labels
from songngu.pdf import layout


def test_no_extra_labels_on_native_text_and_art(monkeypatch):
    def unexpected(*args, **kwargs):
        raise AssertionError("A sparse drawing should not trigger OCR")

    monkeypatch.setattr(pdf.Page, "get_textpage_ocr", unexpected)
    with pdf.open(Path(__file__).resolve().parents[1] / "sample.pdf") as doc:
        for page in doc:
            assert chart_labels.supplement(page, layout.extract(page)) == []


def test_outlined_axis_labels_require_geometric_evidence(monkeypatch):
    # Use a synthetic OCR result paired with one filled rectangle per character.
    # The tick values, units and unmatched OCR words must not be overlaid.
    with pdf.open() as doc:
        page = doc.new_page(width=220, height=260)
        page.insert_text((30, 25), "Example")
        lines = []
        labels = ["Average", "pressure", "(mmHg)", "120", "Example", "Weeks"]
        for number, name in enumerate(labels):
            x, y = 62 - len(name) * 2, 50 + number * 9
            if number != 4:
                for j in range(len(name)):
                    page.draw_rect(pdf.Rect(x + j*4, y, x + j*4 + 3, y + 6), fill=(0, 0, 0), color=None)
            lines.append(dict(angle=0, text=name, rect=pdf.Rect(x, y, x+len(name)*4-1, y+6)))

        class OCR:
            def extractDICT(self):
                return {"blocks": []}

        monkeypatch.setattr(pdf.Page, "get_textpage_ocr", lambda *a, **kw: OCR())
        monkeypatch.setattr(layout, "_lines", lambda *a: iter(lines))
        extra = chart_labels.supplement(page, [{"text": "Example"}])
        assert [b["text"] for b in extra] == ["Average pressure", "Weeks"]
        assert all(b["chart_label"] and b["ocr"] for b in extra)

        def render():
            pix = page.get_pixmap(dpi=144)
            return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)

        before = render()
        layout.typeset(page, extra, ["Áp lực trung bình", "Tuần"])
        after = render()
        assert ImageChops.difference(before, after).getbbox()
        for number in (2, 3):
            clip = tuple(round(2*v) for v in lines[number]["rect"])
            assert before.crop(clip).tobytes() == after.crop(clip).tobytes()
