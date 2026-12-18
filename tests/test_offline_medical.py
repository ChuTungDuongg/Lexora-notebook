"""Exercise the installed CPU translation model on unfamiliar clinical wording."""
from pathlib import Path

import pytest

from songngu.translation.medical_quality import check_translation
from songngu.translation.translator import Translator, _protect, _valid


@pytest.fixture(scope="module")
def offline():
    return Translator(Path(__file__).resolve().parents[1] / "models")


def test_other_specialties_and_negation(offline, monkeypatch):
    def reject_network(*args, **kwargs):
        raise AssertionError("An offline translation attempted a network connection")

    monkeypatch.setattr("socket.create_connection", reject_network)
    cases = {
        "There was no evidence of acute kidney injury.": ["không", "tổn thương thận cấp"],
        "There was no evidence of gastrointestinal bleeding.": ["không", "xuất huyết tiêu hóa"],
        "There was no evidence of deep vein thrombosis.": ["không", "huyết khối tĩnh mạch sâu"],
        "There were no adverse events.": ["không", "biến cố bất lợi"],
        "The test was negative for HIV.": ["âm tính", "HIV"],
        "The patient developed acute kidney injury.": ["tổn thương thận cấp"],
        "A 50-year-old man developed acute kidney injury.": ["50 tuổi", "bị tổn thương thận cấp"],
        "The patient was afebrile.": ["Bệnh nhân không sốt"],
        "The patient was asymptomatic.": ["Bệnh nhân không có triệu chứng"],
        "The study reported a 95% confidence interval.": ["khoảng tin cậy 95%"],
    }
    for source, result in zip(cases, offline.translate(list(cases)), strict=True):
        assert all(part.casefold() in result.casefold() for part in cases[source]), result
        assert "phát triển" not in result.casefold()
        assert not check_translation(source, result)


def test_quantities_are_atomic_in_prose(offline):
    cases = {
        "The platelet count was 150 × 10⁹/L.": ("số lượng tiểu cầu", "150 × 10⁹/L"),
        "The estimated glomerular filtration rate was 42 mL/min/1.73 m².":
            ("mức lọc cầu thận ước tính", "42 mL/min/1.73 m²"),
        "The dose was 0.5 mg/kg/day.": ("liều", "0.5 mg/kg/ngày"),
        "The dose was 5 μg/kg/min.": ("liều", "5 μg/kg/min"),
        "Blood glucose was < 5.5 mmol/L.": ("đường huyết", "< 5.5 mmol/L"),
    }
    for source, result in zip(cases, offline.translate(list(cases)), strict=True):
        term, quantity = cases[source]
        assert term in result.casefold() and quantity in result, result
        assert not check_translation(source, result)


@pytest.mark.parametrize("source,expected,wrong", [
    ("0.5 mg/kg/day", "0,5 mg/kg/ngày", "0,5 mg/kg/giờ"),
    ("5 μg/kg/min", "5 µg/kg/min", "5 mg/kg/min"),
    ("42 mL/min/1.73 m²", "42 mL/min/1,73 m²", "42 mL/min/1,73 m³"),
    ("< 5.5 mmol/L", "< 5,5 mmol/L", "> 5,5 mmol/L"),
    ("5 ng/mL/min", "5 ng/mL/min", "5 ng/mL/s"),
])
def test_measurement_guards(source, expected, wrong):
    assert _valid(source, expected)
    assert not _valid(source, wrong)


def test_ambiguous_phrases_and_user_glossary(offline):
    # A medical label is not always the meaning of the same word in prose.
    assert offline.translate(["Incidence"]) == ["Tỷ lệ mới mắc"]
    optics = "The angle of incidence varies."
    assert _protect(optics, False) == (optics, {})
    assert "tỷ lệ mới mắc" not in offline.translate([optics])[0].casefold()
    assert offline.translate(["Case‑control study"]) == ["Nghiên cứu bệnh chứng"]
    assert offline.translate(["Case‑control study"], terms={"case-control study": "Nghiên cứu bệnh – chứng"}) == [
        "Nghiên cứu bệnh – chứng"
    ]
