from copy import deepcopy

import pymupdf as fitz
import pytest

from songngu.pdf.comparison_marks import recover


@pytest.fixture
def page():
    with fitz.open() as doc:
        yield doc.new_page()


def fixture_line(page, text="Pressure < 20 mmHg", *, extra=0, offset=1, color=(0, 0, 0)):
    page.insert_text((20, 45), text, fontsize=10)
    span = page.get_text("rawdict")["blocks"][0]["lines"][0]["spans"][0]
    mark = next(c for c in span["chars"] if c["c"] in "<>")
    left, _, right, _ = mark["bbox"]
    y = mark["origin"][1] + offset
    page.draw_line((left, y), (right + extra, y), width=.5, color=color)
    return [{"text": text, "rows": [[*span["bbox"], 45]]}]


@pytest.mark.parametrize("sign,expected", [("<", "≤"), (">", "≥")])
def test_recovers_only_underlined_glyph_and_keeps_cache_intact(page, sign, expected):
    blocks = fixture_line(page, f"Pressure {sign} 20 mmHg and heart rate < 90")
    page.draw_line((20, 80), (200, 80), width=.5)
    translations = [f"Áp lực {sign}20 mmHg và nhịp tim < 90"]
    original = deepcopy((blocks, translations))
    result, vi = recover(page, blocks, translations)
    assert result[0]["text"] == f"Pressure {expected} 20 mmHg and heart rate < 90"
    assert vi == [f"Áp lực {expected}20 mmHg và nhịp tim < 90"]
    assert recover(page, result, vi) == (result, vi)
    assert (blocks, translations) == original
    assert recover(page, blocks) == (result, None)
    assert recover(page, blocks, translations, edited=[0]) == original
    (box,) = result[0]["comparison_lines"]
    assert box[3] - box[1] < .6
    page.add_redact_annot(fitz.Rect(box), fill=False, cross_out=False)
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE,
                          graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
                          text=fitz.PDF_REDACT_TEXT_NONE)
    assert page.get_text().strip() == blocks[0]["text"]
    assert [p["rect"].y0 for p in page.get_drawings()] == [80]


@pytest.mark.parametrize("bad", [
    {"extra": 5}, {"offset": 4}, {"offset": -1}, {"color": (0, 1, 0)},
    {"text": "Formula x < 20"}, {"text": "Range 10 < 20"}, {"text": "Value < 20 + x"},
    {"text": "Value < 20 or < 20"}, {"text": "Value < 20e3"},
])
def test_unrelated_strokes_and_formulas_are_not_rewritten(page, bad):
    blocks = fixture_line(page, **bad)
    assert recover(page, blocks) == (blocks, None)


@pytest.mark.parametrize("translation", [
    "Áp lực < 20, < 20", "Áp lực > 20", "Áp lực < 200", "Áp lực < 20,5", "Áp lực ≤ 20",
])
def test_ambiguous_or_changed_number_is_not_inferred(page, translation):
    blocks = fixture_line(page)
    source, vi = recover(page, blocks, [translation])
    assert "≤ 20" in source[0]["text"]
    assert vi == [translation]


def test_overlapping_rules_and_ocr_do_not_qualify(page):
    blocks = fixture_line(page)
    ocr = [dict(blocks[0], ocr=True)]
    assert recover(page, ocr) == (ocr, None)
    box = page.get_drawings()[0]["rect"]
    page.draw_line((box.x0, 46.5), (box.x1, 46.5), width=.5)
    assert recover(page, blocks) == (blocks, None)
