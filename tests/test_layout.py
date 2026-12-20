import json
from pathlib import Path

import pymupdf as fitz
import pytest

from songngu.pdf import layout, source_fonts


@pytest.fixture
def page():
    with fitz.open() as document:
        yield document.new_page(width=600, height=800)


def _spans(page):
    return [s for b in page.get_text("dict", flags=layout._FLAGS)["blocks"]
            for l in b.get("lines", []) for s in l["spans"]]


@pytest.mark.parametrize("font,bold,italic", [("helv", False, False), ("hebi", True, True)])
def test_translation_without_installed_fonts(page, monkeypatch, tmp_path, font, bold, italic):
    monkeypatch.setattr(layout, "_FONT_DIR", tmp_path)
    monkeypatch.setattr(source_fonts, "_installed", lambda: {})
    page.insert_text((40, 75), "The farmers meet at the market to sell vegetables.", fontname=font)
    translated = "Nông dân họp chợ để bán rau."
    skipped = set()
    assert layout.typeset(page, layout.extract(page), [translated], skipped=skipped) == []
    assert not skipped

    with fitz.open(stream=page.parent.tobytes()) as reopened:
        [span] = _spans(reopened[0])
        assert span["text"].strip() == translated
        assert "Montserrat" in span["font"]
        assert bool(span["flags"] & fitz.TEXT_FONT_BOLD) is bold
        assert bool(span["flags"] & fitz.TEXT_FONT_ITALIC) is italic


def test_split_headings_columns_and_join_words(page):
    page.insert_text((40, 40), "CHAPTER 1", fontsize=15)
    page.insert_text((40, 65), "Introduction", fontsize=24, fontname="hebo")
    for pos, text in [
        ((40, 110), "A prism splits a beam of incom-"),
        ((320, 110), "This is an example of an X-"),
        ((40, 124), "ing sunlight into several colors."),
        ((320, 124), "ray image of the chest."),
    ]:
        page.insert_text(pos, text, fontsize=12, fontname="tiro")
    page.insert_text((510, 760), "14")
    blocks = json.loads(json.dumps(layout.extract(page)))
    assert [b["text"] for b in blocks] == [
        "CHAPTER 1", "Introduction",
        "A prism splits a beam of incoming sunlight into several colors.",
        "This is an example of an X-ray image of the chest.",
    ]
    assert blocks[2]["bbox"][2] < blocks[3]["bbox"][0]
    assert blocks[1]["flags"] & fitz.TEXT_FONT_BOLD


def test_table_cells_are_not_paragraphs(page):
    cells = ["Name of procedure", "Magnetic resonance", "X-ray examination",
             "Duration", "Twenty minutes", "One minute"]
    for i, text in enumerate(cells):
        page.insert_text((60 + 180 * (i // 3), 60 + 14 * (i % 3)), text, fontsize=12)
    assert [b["text"] for b in layout.extract(page)] == cells


def test_translated_text_survives_font_subsetting_and_reopening(page):
    page.draw_rect(fitz.Rect(0, 0, 600, 85), fill=(1, .6, .3), color=None)
    page.insert_text((40, 52), "Medical imaging", fontsize=20, fontname="tibi", color=(.5, .1, 0))
    page.insert_text((40, 130), "This is a sample caption.", fontsize=11)
    image = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 160, 160), False)
    image.clear_with(112)
    page.insert_image(fitz.Rect(40, 150, 200, 310), pixmap=image)
    page.insert_text((50, 190), "Example in a figure.")
    blocks = layout.extract(page)
    translated = ["Chẩn đoán hình ảnh", "Chú thích hình 1-1.", "Minh họa trong hình."]
    assert layout.typeset(page, blocks, translated) == []
    doc = page.parent
    doc.subset_fonts()
    with fitz.open(stream=doc.tobytes(garbage=4, deflate=True)) as reopened:
        p = reopened[0]
        text = p.get_text()
        for expected in translated:
            assert expected in text
        assert "Medical" not in text
        assert "Example" not in text
        title = _spans(p)[0]
        assert title["color"] == blocks[0]["color"]
        assert title["flags"] & fitz.TEXT_FONT_BOLD
        assert title["flags"] & fitz.TEXT_FONT_ITALIC
        assert "Times" in title["font"]
        pix = p.get_pixmap()
        assert pix.pixel(42, 37) == pytest.approx((255, 153, 76), abs=1)
        assert pix.pixel(45, 175) == (112, 112, 112)
        assert len(p.get_images()) == 1


def test_caption_with_color_prefix_and_untouched_neighbor(page):
    page.insert_text((20, 60), "Figure 1-1", fontname="hebo", fontsize=12, color=(.5, 0, 0))
    page.insert_text((80, 60), "Chest image.", fontsize=12)
    page.insert_text((20, 72), "Smith, 1995", fontsize=12)
    blocks = layout.extract(page)
    assert [b["text"] for b in blocks] == ["Figure 1-1 Chest image.", "Smith, 1995"]
    assert layout.typeset(page, blocks, ["Hình 1-1 Ảnh lồng ngực.", "Smith, 1995"]) == []
    spans = _spans(page)
    assert any(s["text"] == "Smith, 1995" for s in spans)
    assert any(s["text"].startswith("Hình 1-1") and s["color"] != 0 for s in spans)
    assert any("Ảnh lồng ngực." in s["text"] and s["color"] == 0 for s in spans)


@pytest.mark.parametrize("angle", [0, 90, 180, 270])
def test_orthogonal_labels_and_rotated_crop(page, angle):
    page.insert_text((300, 400), "Example label", rotate=angle)
    page.set_cropbox(fitz.Rect(50, 50, 550, 750))
    page.set_rotation(90)
    blocks = layout.extract(page)
    assert blocks[0]["angle"] == angle
    assert layout.typeset(page, blocks, ["Nhãn minh họa"]) == []
    assert page.rotation == 90
    assert page.get_text().strip() == "Nhãn minh họa"
    assert fitz.Rect(blocks[0]["bbox"]).intersects(fitz.Rect(_spans(page)[0]["bbox"]))


def test_rejected_or_empty_translation_does_not_erase_original(page):
    page.insert_text((40, 80), "Original heading")
    blocks = layout.extract(page)
    before = page.read_contents()
    assert layout.typeset(page, blocks, ["Original heading"]) == []
    assert layout.typeset(page, blocks, [""]) == [0]
    assert layout.typeset(page, blocks, ["\U0001fae8"]) == [0]
    with pytest.raises(ValueError):
        layout.typeset(page, blocks, [])
    assert page.read_contents() == before


def test_flags_severe_shrinkage_but_keeps_every_word(page):
    page.insert_text((10, 80), "Word")
    translated = "Một bản dịch rất dài được kiểm tra xem có bị mất chữ hay không."
    assert layout.typeset(page, layout.extract(page), [translated]) == [0]
    assert " ".join(page.get_text().split()) == translated


def test_grows_into_free_space_only(page):
    page.insert_text((40, 50), "The first line of an English paragraph", fontsize=12)
    page.insert_text((40, 64), "continues here.", fontsize=12)
    page.insert_text((40, 150), "The first line of an English paragraph", fontsize=12)
    page.insert_text((40, 164), "continues here.", fontsize=12)
    page.draw_rect(fitz.Rect(40, 169, 380, 210), fill=(.2, .6, .9))
    text = "Đây là đoạn văn bản gồm nhiều từ hơn và cần thêm một dòng để trình bày cho rõ ràng."
    blocks = layout.extract(page)
    assert len(blocks) == 2
    layout.typeset(page, blocks, [text, text])
    lines = _spans(page)
    assert lines[0]["size"] == pytest.approx(12, abs=.01)
    assert lines[-1]["size"] < lines[0]["size"]
    assert max(s["bbox"][3] for s in lines) <= 169


def test_raised_numeral_keeps_its_meaning(page):
    page.insert_text((40, 40), "A concentration of 10", fontsize=12)
    page.insert_text((153.4, 35), "3", fontsize=7)
    page.insert_text((157.4, 40), " particles", fontsize=12)
    blocks = layout.extract(page)
    assert blocks[0]["text"] == "A concentration of 10³ particles"
    assert layout.typeset(page, blocks, ["Nồng độ 10³ hạt"]) == []
    assert page.get_text().strip() == "Nồng độ 10³ hạt"


@pytest.mark.parametrize("stamp", [False, True])
def test_ocr_and_native_overlay(page, monkeypatch, stamp):
    data = Path(__file__).resolve().parents[1] / "tessdata"
    if not (data / "eng.traineddata").is_file():
        pytest.skip("Local OCR data not installed")
    monkeypatch.setenv("TESSDATA_PREFIX", str(data))
    with fitz.open() as source:
        original = source.new_page(width=600, height=800)
        original.insert_text((60, 100), "Imaging with visible light", fontsize=25)
        original.draw_rect(fitz.Rect(70, 150, 350, 430), fill=(.7, .6, .5))
        page.insert_image(page.rect, pixmap=original.get_pixmap(dpi=180))
    if stamp:
        page.insert_text((500, 760), "Page 1", fontsize=11)
    blocks = layout.extract(page)
    idx = next(i for i, b in enumerate(blocks) if "visible light" in b["text"])
    assert blocks[idx]["ocr"]
    target = [b["text"] for b in blocks]
    target[idx] = "Ảnh dưới ánh sáng nhìn thấy"
    assert layout.typeset(page, blocks, target) == [idx]
    assert "Ảnh dưới ánh sáng nhìn thấy" in page.get_text()
    assert page.get_pixmap().pixel(90, 170) == pytest.approx((178, 153, 127), abs=2)
