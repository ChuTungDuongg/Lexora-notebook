from pathlib import Path

import pytest

from songngu.translation.translator import Translator, _month_names, _sentences, _valid


@pytest.fixture(scope="module")
def translator():
    return Translator(Path(__file__).resolve().parents[1] / "models")


def test_offline_batch(translator, monkeypatch):
    def disconnected(*args, **kwargs):
        raise AssertionError("Unexpected network request")

    monkeypatch.setattr("socket.create_connection", disconnected)
    source = [
        "The sun rises in the east and sets in the west.",
        "There is no evidence of pneumonia or pleural effusion.",
        "The patient is 56 years old.",
        "WHAT IS WHITE LIGHT?",
        "The sun rises in the east and sets in the west.",
    ]
    east, finding, age, heading, repeated = translator.translate(source)
    assert "mặt trời" in east.lower() and "đông" in east and "tây" in east
    assert "không" in finding.lower() and "viêm phổi" in finding and "tràn dịch" in finding
    assert "56" in age and "tuổi" in age
    assert heading.isupper() and "ÁNH SÁNG" in heading and heading.endswith("?")
    assert repeated == east


def test_labels_urls_and_codes(translator):
    fixed = ["", "CT", "MRI", "15.2 mm", "5 mg/kg", "https://example.org/Figure1"]
    assert translator.translate([]) == []
    assert translator.translate(fixed) == fixed
    assert translator.translate(["CHAPTER 14", "FIGURE 2-3(a)", "Appendix B", "SUPINE"]) == [
        "CHƯƠNG 14", "HÌNH 2-3(a)", "Phụ lục B", "NẰM NGỬA"
    ]
    result, = translator.translate(["Figure 1-2. A 56-year-old patient with abdominal pain."])
    assert result.startswith("Hình 1-2.") and "56" in result and "đau bụng" in result


def test_visual_context_and_ambiguous_age(translator):
    heading, _, caption = translator.translate([
        "WHICH SQUARE IS LIGHTER?", "The gray shapes differ in brightness.",
        "A 49-year-old who fell off a ladder.",
    ])
    assert "SÁNG HƠN" in heading
    assert "49" in caption and "đàn ông" not in caption and "phụ nữ" not in caption


def test_long_paragraph_and_numeric_check(translator):
    assert list(_sentences("See Fig. 2. Read p. 12.")) == ["See Fig. 2.", "Read p. 12."]
    segment = "The sun rises in the east."
    long_text = " ".join([segment] * 90 + ["Open the door."])
    result, = translator.translate([long_text])
    assert result.lower().count("mặt trời") == 90
    assert "cửa" in result.split(".")[-2]
    run = "word " * 500 + "tail"
    pieces = list(translator._bounded(run))
    assert len(pieces) > 1 and " ".join(s for s, _ in pieces) == run
    assert _valid("12.5% in 2020", "12,5% vào năm 2020")
    assert not _valid("10% in 2020", "11% vào năm 2020")
    assert not _valid("10% in 2020", "10 vào năm 2020")
    assert not _valid("-12 °C", "12 °C")
    assert not _valid("0.5 mm", "5,0 mm")
    assert not _valid("No evidence of pneumonia.", "Có dấu hiệu viêm phổi.")
    assert _month_names("April 2021", "tháng 4 năm 2021") == "tháng Tư năm 2021"


def test_rejected_numbers_fall_back_to_source(translator, monkeypatch):
    class Engine:
        calls = []

        def translate_batch(self, encoded, **opts):
            self.calls.append(opts["beam_size"])
            bad = translator.sp.encode("5 ngày.", out_type=str) + ["</s>"]
            return [type("Result", (), {"hypotheses": [bad]})() for _ in encoded]

    engine = Engine()
    monkeypatch.setattr(translator, "engine", engine)
    source = ["Wait 7 days."]
    assert translator.translate(source) == source
    assert engine.calls == [1, 3]
