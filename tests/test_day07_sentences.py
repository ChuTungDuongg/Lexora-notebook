"""Backend-only ground truth for PDF source links and review warnings."""

from pathlib import Path

import pymupdf as pdf
import pytest

from lexora_web.ingestion.extraction import DesktopPdfExtractionAdapter
from lexora_web.translation.quality import quality_warnings
from lexora_web.translation.sentences import source_sentences, split_sentences
from scripts.day07_fixture import REPEATED, make_fixture
from songngu.pdf import pages


def test_sentence_boundaries() -> None:
    text = "  Dr. Nguyễn et al. used 12.5 mm, e.g. at Fig. 2.\n“Did it work?” Yes!  Café。Có.  "
    assert [text[a:b] for a, b in split_sentences(text)] == [
        "Dr. Nguyễn et al. used 12.5 mm, e.g. at Fig. 2.",
        "“Did it work?”",
        "Yes!",
        "Café。",
        "Có.",
    ]
    assert split_sentences("   ") == []
    assert split_sentences("un-\nfinished 🙂") == [(0, 14)]


def _box(x: float, baseline: float, text: str) -> tuple[float, ...]:
    """Independent Courier 12 metrics from the fixture, in PDF points."""
    return x, baseline - 11.184, x + 7.2 * len(text), baseline + 3.804


def test_printed_coordinates_and_ids(tmp_path: Path) -> None:
    make_fixture(tmp_path / "source.pdf")
    engine = DesktopPdfExtractionAdapter()
    # Compare all four edges to the printed locations within 0.01 pt.
    expected: dict[int, list[tuple[str, list[tuple[float, ...]]]]] = {
        1: [
            ("Reader sample", [(60, 63.888, 184.8, 86.288)]),
            (REPEATED, [_box(60, 125, REPEATED)]),
            (REPEATED, [_box(247.2, 125, REPEATED)]),
            (
                "These findings were independently verified in another sample.",
                [
                    _box(60, 180, "These findings were indepen-"),
                    _box(60, 195, "dently verified in another sample."),
                ],
            ),
        ],
        2: [],
    }
    for page, x, baseline, text in [
        (1, 60, 250, "The retriever achieved 92% recall."),
        (1, 312, 250, "Recall@5 was 0.85."),
        (1, 60, 310, "The manufacturer issued a recall of 120 devices."),
        (1, 60, 370, "The dose must not exceed 5 mg."),
        (1, 283.2, 370, "The gap was 12.5 mm."),
        (1, 60, 430, "The gain was 3.5%."),
        (1, 196.8, 430, "The formula is F = ma."),
        (1, 60, 490, "Recall improved after we indexed the missing abstracts."),
        (1, 60, 550, "The toy recall affected three factories."),
        (2, 120, 100, REPEATED),
        (2, 45, 170, "Left column reports"),
        (2, 45, 185, "the baseline and the"),
        (2, 45, 200, "final measurements."),
        (2, 320, 170, "Right column reports"),
        (2, 320, 185, "the baseline and the"),
        (2, 320, 200, "final measurements."),
        (2, 45, 280, "Fig. 1: Measured gaps."),
        (2, 45, 330, "Group"),
        (2, 320, 330, "Gap"),
        (2, 45, 355, "Control"),
        (2, 320, 355, "12.5 mm"),
        (2, 45, 380, "Trial"),
        (2, 320, 380, "5 mm"),
    ]:
        expected[page].append((text, [_box(x, baseline, text)]))

    ids = set()
    for number, locations in expected.items():
        result = engine.extract_page(tmp_path, number)
        actual = []
        for block in result.blocks:
            arguments = (
                "owner",
                "version",
                number,
                f"b{block.block_index}",
                block.text,
                block.normalized_bbox,
            )
            located = source_sentences(*arguments, block.to_dict()["sentences"])
            fallback = source_sentences(*arguments)
            for item, coarse in zip(located, fallback, strict=True):
                assert item["source_sentence_id"] == coarse["source_sentence_id"]
                assert item["precision"] == "sentence"
                assert coarse["precision"] == "block"
                assert coarse["rects"] == [list(block.normalized_bbox)]
                assert block.text[item["start_offset"] : item["end_offset"]] == item["source_text"]
                ids.add(item["source_sentence_id"])
                actual.append(item)
        if number == 1:
            first, second = actual[1:3]
            assert first["block_id"] == second["block_id"]
            assert [first["sentence_index"], second["sentence_index"]] == [0, 1]
            assert first["rects"][0][2] < second["rects"][0][0]
        for entry, (text, rectangles) in zip(actual, locations, strict=True):
            assert entry["source_text"] == text
            for rect, expected_box in zip(entry["rects"], rectangles, strict=True):
                for zoom in (0.5, 1, 2.5):
                    rendered = [v * scale * zoom for v, scale in zip(rect, (600, 800, 600, 800), strict=True)]
                    assert rendered == pytest.approx([v * zoom for v in expected_box], abs=0.01 * zoom)
    assert len(ids) == 27


def test_crop_and_rotation(tmp_path: Path) -> None:
    with pdf.open() as doc:
        page = doc.new_page(width=600, height=800)
        page.insert_text((60, 125), f"{REPEATED} {REPEATED}", fontname="cour", fontsize=12)
        page.set_cropbox(pdf.Rect(10, 20, 510, 720))
        page.set_rotation(90)
        doc.save(tmp_path / "source.pdf")
    result = DesktopPdfExtractionAdapter().extract_page(tmp_path, 1)
    assert (result.width, result.height, result.rotation) == (700, 500, 90)
    for entry, x in zip(result.blocks[0].sentences, [60, 247.2], strict=True):
        left, top, right, bottom = _box(x, 125, REPEATED)
        assert entry["precision"] == "sentence"
        assert entry["rects"][0] == pytest.approx(
            [(720 - bottom) / 700, (left - 10) / 500, (720 - top) / 700, (right - 10) / 500], abs=1e-6
        )


def test_when_glyphs_do_not_match_layout(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    make_fixture(tmp_path / "source.pdf")
    blocks = pages.extract(tmp_path, 1)
    blocks[1]["text"] = "An uncertain overlay. Another sentence."
    monkeypatch.setattr(pages, "extract", lambda *_: blocks)
    block = DesktopPdfExtractionAdapter().extract_page(tmp_path, 1).blocks[1]
    assert [s["precision"] for s in block.sentences] == ["block", "block"]
    assert all(s["rects"] == [list(block.normalized_bbox)] for s in block.sentences)


def test_no_text_layer(tmp_path: Path) -> None:
    with pdf.open() as doc:
        page = doc.new_page()
        page.draw_rect((10, 10, 50, 50))
        doc.save(tmp_path / "source.pdf")
    result = DesktopPdfExtractionAdapter().extract_page(tmp_path, 1)
    assert result.extraction_status == "needs_ocr"
    assert not result.blocks


def test_identity_bound_to_source() -> None:
    ids = set()
    for key in [
        ("A", "V", 1, "B"),
        ("C", "V", 1, "B"),
        ("A", "X", 1, "B"),
        ("A", "V", 2, "B"),
        ("A", "V", 1, "D"),
    ]:
        entry = source_sentences(*key, REPEATED, [0, float("nan"), 0.2, 1])[0]
        ids.add(entry["source_sentence_id"])
        assert entry["rects"] == []
    assert len(ids) == 5


@pytest.mark.parametrize(
    ("source", "target", "warning"),
    [
        ("Use 3 mg and 7 mm.", "Dùng 7 mg và 3 mm.", "QUANTITY_MISMATCH"),
        ("Use 3 mg and 7 mm.", "Dùng 3 mm và 7 mg.", "QUANTITY_MISMATCH"),
        ("Width 3 mm, height 7 mm.", "Rộng 7 mm, cao 3 mm.", "QUANTITY_MISMATCH"),
        ("The gap was 12.5 mm.", "Khoảng cách là 12,5 cm.", "QUANTITY_MISMATCH"),
        ("The dose was 5 mg/kg.", "Liều là 5 mg.", "QUANTITY_MISMATCH"),
        ("Temperatures below −5 °C.", "Nhiệt độ dưới 5 °C.", "QUANTITY_MISMATCH"),
        ("The gain was 3.5%.", "Tăng 3,5 điểm phần trăm.", "QUANTITY_MISMATCH"),
        ("The rate was 3.5%.", "Tỷ lệ 3,5.", "QUANTITY_MISMATCH"),
        ("The gap is 12,500 mm.", "Độ hở 12.500 mm.", "QUANTITY_MISMATCH"),
        ("The dose must not exceed 5 mg.", "Liều phải vượt quá 5 mg.", "NEGATION_MISMATCH"),
        ("Recall@5 was 0.85.", "Độ bao phủ 5 là 0,85.", "SYMBOL_MISMATCH"),
        ("The formula is F = ma.", "Công thức là F = mb.", "SYMBOL_MISMATCH"),
        ("Use < 5 mg.", "Dùng > 5 mg.", "SYMBOL_MISMATCH"),
    ],
)
def test_review_triggers(source: str, target: str, warning: str) -> None:
    assert warning in quality_warnings(source, target)


def test_context_and_decimal_normalization() -> None:
    assert not quality_warnings("The gap was 12.5 mm.", "Độ hở là 12,5 mm.")
    assert not quality_warnings("The dose must not exceed 5 mg.", "Liều không được vượt quá 5 mg.")
    assert not quality_warnings("The gain was 3.5%. The formula is F = ma.", "Tăng 3,5%. Công thức F=ma.")
    assert not quality_warnings("Recall@5 was 0.85.", "Recall@5 là 0,85.", "information_retrieval")
    assert quality_warnings("Recall rose.", "Thu hồi tăng.", "information_retrieval") == ["RECALL_CONTEXT"]
    assert quality_warnings("A toy recall.", "Độ bao phủ đồ chơi.", "product_safety") == ["RECALL_CONTEXT"]


def test_stale_or_out_of_range_metadata_falls_back_to_block() -> None:
    bbox = [0.1, 0.1, 0.8, 0.5]
    args = ("owner", "version", 2, "block", "Right.", bbox)
    item = source_sentences(*args)[0]
    stale = dict(item, precision="sentence", rects=[[0.1, 0.1, 0.3, 0.4]], source_text="Wrong.")
    incorrect = dict(item, precision="sentence", rects=[[0.1, 0.1, 1.2, 0.4]])
    for metadata in [stale, incorrect]:
        assert source_sentences(*args, [metadata]) == [item]
