"""Check bounded, exact numeric consistency for grounded prose."""

import re
import unicodedata
from fractions import Fraction

# Dimensions are explicit so that equal digits with different units cannot match.
UNITS = {
    unit: (dimension, Fraction(scale))
    for dimension, entries in {
        "time": (
            ("ms", "0.001"),
            ("s second seconds giây", "1"),
            ("min minute minutes phút", "60"),
            ("h hr hour hours giờ", "3600"),
            ("day days ngày", "86400"),
            ("week weeks tuần", "604800"),
        ),
        "length": (
            ("mm millimeter millimeters millimetre millimetres milimét", "0.001"),
            ("cm centimeter centimeters centimetre centimetres centimét", "0.01"),
            ("m meter meters metre metres mét", "1"),
            ("km kilometer kilometers kilometre kilometres kilômét", "1000"),
        ),
        "mass": (
            ("mg milligram milligrams miligam", "0.001"),
            ("g gram grams gam", "1"),
            ("kg kilogram kilograms kilôgam", "1000"),
        ),
        "volume": (
            ("ml milliliter milliliters millilitre millilitres mililít", "0.001"),
            ("l liter liters litre litres lít", "1"),
            ("m³ m3", "1000"),
        ),
        "area": (("cm² cm2", "0.0001"), ("m² m2", "1")),
        "percent": (("% percent", "1"),),
    }.items()
    for aliases, scale in entries
    for unit in aliases.split()
}
UNITS["phần trăm"] = ("percent", Fraction(1))
for alias in ("mét vuông", "square meter", "square meters", "square metre", "square metres"):
    UNITS[alias] = ("area", Fraction(1))
for alias in ("mét khối", "cubic meter", "cubic meters", "cubic metre", "cubic metres"):
    UNITS[alias] = ("volume", Fraction(1000))

_UNIT = "|".join(re.escape(unit) for unit in sorted(UNITS, key=len, reverse=True))
_QUANTITY = re.compile(rf"(?<![\w.,])(?P<number>[+\-]?\d+(?:[.,]\d+)*)(?:\s*(?P<unit>{_UNIT})(?![\w/]))?")


def quantities(text: str) -> list[tuple[str, Fraction | str, tuple[str, Fraction] | None]]:
    normalized = " ".join(unicodedata.normalize("NFC", text).lower().replace("−", "-").split())
    result = []
    for match in _QUANTITY.finditer(normalized):
        raw = match["number"]
        unit = match["unit"] or ""
        # 1,234 is locale-ambiguous. It preserves its spelling and can only
        # match the same value and unit exactly.
        if raw.count(".") + raw.count(",") > 1 or re.fullmatch(r"[+\-]?\d{1,3}[.,]\d{3}", raw):
            result.append((unit, raw, None))
            continue
        value = Fraction(raw.replace(",", "."))
        if unit:
            dimension, scale = UNITS[unit]
            result.append((unit, value, (dimension, value * scale)))
        else:
            result.append((unit, value, None))
    return result


def consistent(text: str, evidence: list[str]) -> bool:
    source = [item for quote in evidence for item in quantities(quote)]
    return all(
        any(
            (unit == source_unit and value == source_value)
            or (canonical is not None and canonical == reference)
            or (not unit and value == source_value)
            for source_unit, source_value, reference in source
        )
        for unit, value, canonical in quantities(text)
    )
