"""Exercise the rendered PDF, including font subsetting on export."""

import pymupdf as fitz
import pytest

from songngu.pdf import layout
from songngu.pdf import pages


@pytest.mark.parametrize("font,source,target", [
    ("hebo", "Review all of the test results.", "✓ Xem lại các kết quả."),
    ("tibo", "Do not discard these records.", "✗ Không bỏ hồ sơ này."),
    ("tiro", "The values range from 5 to 8 with an upper limit of 20.",
     "Giá trị 5→8 và giới hạn ≤20."),
    ("helv", "X-ray image of the chest.", "X-quang lồng ngực."),
])
def test_symbols_in_translated_native_text_survive_export(font, source, target):
    with fitz.open() as doc:
        page = doc.new_page(width=540, height=160)
        page.insert_text((40, 75), source, fontname=font, fontsize=12)
        blocks = layout.extract(page)
        assert [block["text"] for block in blocks] == [source]
        assert not blocks[0]["ocr"]
        assert layout.typeset(page, blocks, [target]) == []
        doc.subset_fonts()
        exported = doc.tobytes(garbage=4, deflate=True)

    with fitz.open(stream=exported, filetype="pdf") as reopened:
        assert " ".join(reopened[0].get_text().split()) == target


def _list_page(doc):
    page = doc.new_page(width=510, height=250)
    page.insert_text((28, 72), "X", fontsize=22, fontname="hebo", color=(1, 0, 0))
    page.insert_text((48, 70), "Check these tests. ", fontname="hebo", fontsize=12)
    page.insert_text((158, 70), "Follow the", fontsize=12)
    page.insert_text((48, 84), "recommended steps.", fontsize=12)
    return page


def test_list_item_keeps_colored_marker_and_only_bolds_the_introduction():
    with fitz.open() as doc:
        page = _list_page(doc)
        blocks = layout.extract(page)
        assert [b["text"] for b in blocks] == ["Check these tests. Follow the recommended steps."]
        assert blocks[0]["marker"] == "X"
        assert blocks[0]["bbox"][0] == pytest.approx(48)
        target = "✗ Đọc kỹ. Hãy làm theo hướng dẫn."
        assert layout.typeset(page, blocks, [target]) == []
        spans = [s for b in page.get_text("dict")["blocks"] for l in b["lines"] for s in l["spans"]]
        assert [s["color"] for s in spans if s["text"] == "X"] == [0xff0000]
        assert "✗" not in page.get_text()
        assert any("Đọc kỹ." in s["text"] and s["flags"] & 16 for s in spans)
        assert any("Hãy" in s["text"] and not s["flags"] & 16 for s in spans)


def test_previous_split_cache_reflows_without_retranslation_or_changing_ids(tmp_path):
    with fitz.open() as doc:
        page = _list_page(doc)
        first, rest = layout._lines(page.get_text("dict", flags=layout._FLAGS), False)
        head = layout._make_block([first])
        head["text"] = "X \x07" + head["text"]
        del head["marker"]
        head["rows"][0][0] = head["bbox"][0] = 28
        record = {"blocks": [head, layout._make_block([rest])],
                  "vi": ["✗ Đọc kỹ", ". Hãy làm theo hướng dẫn."], "edited": [1], "version": 4}
        doc.save(tmp_path / "source.pdf")
    path = tmp_path / "1.json"
    pages.write_json(path, record)
    before = path.read_bytes()
    assert pages.image(tmp_path, 1, "vi", 800).startswith(b"\x89PNG")
    pages.export(tmp_path, tmp_path / "pair.pdf", "both", [1], {"title": "Test", "toc": []})
    with fitz.open(tmp_path / "pair.pdf") as pair:
        text = " ".join(pair[0].get_text(clip=fitz.Rect(510, 0, 1020, 250)).split())
        assert text == "X Đọc kỹ. Hãy làm theo hướng dẫn."
    assert path.read_bytes() == before


def test_vector_check_is_not_duplicated_or_removed_by_text_redaction():
    with fitz.open() as doc:
        page = doc.new_page()
        page.draw_polyline([(30, 55), (35, 61), (44, 49)], color=(0, 1, 0))
        page.insert_text((48, 60), "Read the text.", fontsize=12)
        blocks = layout.extract(page)
        blocks[0]["marker"] = "vector"
        assert layout.typeset(page, blocks, ["✓ Đọc nội dung."]) == []
        assert page.get_text().strip() == "Đọc nội dung."
        assert len(page.get_drawings()) == 1


def test_unsupported_symbol_explains_that_the_original_remains(tmp_path):
    with fitz.open() as doc:
        page = doc.new_page()
        page.insert_text((20, 50), "Check the figure.")
        blocks = layout.extract(page)
        doc.save(tmp_path / "source.pdf")
    checked = pages.assess(tmp_path, 1, {"blocks": blocks, "vi": ["Xem hình \U0001fae8"]})
    assert "vẫn hiển thị chữ gốc" in checked["issues"][0]
