"""Check bounded, exact numeric consistency for grounded prose."""

import calendar
import re
import unicodedata
from dataclasses import dataclass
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

# Preserve the legacy comparison for non-agent replies. In RC3, explicitly
# marked currencies also carry a dimension. A generic dollar sign does not
# identify a national currency.
_MONEY = {
    "$": "dollar", "dollar": "dollar", "dollars": "dollar", "đô la": "dollar",
    "usd": "usd", "us$": "usd", "eur": "eur", "€": "eur", "euro": "eur", "euros": "eur",
    "gbp": "gbp", "£": "gbp", "vnd": "vnd", "₫": "vnd",
}
_CURRENCY = "|".join(re.escape(unit) for unit in sorted(_MONEY, key=len, reverse=True))
_NUMBER = r"[+-]?[0-9]{1,13}(?:[.,][0-9]{1,13}){0,4}"
_RC3_QUANTITY = re.compile(
    rf"(?<![\w.,])(?:(?P<sign>[+-])?(?P<prefix>{_CURRENCY})\s*)?(?P<number>{_NUMBER})(?![\d.,]\d|\d)"
    rf"(?:\s*(?P<unit>{_UNIT}|{_CURRENCY})(?![\w/]))?"
)
_COLUMN_UNIT = re.compile(rf"(?:\(\s*|\bin\s+|\[\s*)(?P<unit>{_UNIT}|{_CURRENCY})\s*[)\]]?$")
_GROUPED_MONEY = re.compile(r"[+-]?[0-9]{1,3}(?P<sep>[.,])[0-9]{3}(?:(?P=sep)[0-9]{3})*")
_RATE_TAIL = re.compile(r"\s*(?:per\s+|/\s*|mỗi\s+|trên\s+)(?P<denominator>[^\W\d_]+)")
_MONTHS = {name.lower(): index for index, name in enumerate(calendar.month_name) if index}
_MONTH_NAMES = "|".join(_MONTHS)
_CALENDAR_MONTH = re.compile(
    rf"\btháng\s+(?P<number>0?[1-9]|1[0-2])\b|^(?P<label>{_MONTH_NAMES})$"
    rf"|\b(?:in|during|from|to|for|of|between)\s+(?P<name>{_MONTH_NAMES})\b"
)
Quantity = tuple[str, Fraction | str, tuple[str, Fraction] | None]


def rc3_quantities(text: str, inherited_unit: str = "") -> list[Quantity]:
    normalized = " ".join(unicodedata.normalize("NFC", text).lower().replace("−", "-").split())
    results = []
    if not inherited_unit:
        for month in _CALENDAR_MONTH.finditer(normalized):
            value = int(month["number"]) if month["number"] else _MONTHS[month["label"] or month["name"]]
            results.append(("calendar_month", Fraction(value), None))
        normalized = _CALENDAR_MONTH.sub(" ", normalized)
    for match in _RC3_QUANTITY.finditer(normalized):
        raw = match["number"]
        if match["sign"]:
            if raw.startswith(("+", "-")):
                results.append(("conflicting_units", raw, None))
                continue
            raw = match["sign"] + raw
        prefix, suffix = match["prefix"], match["unit"]
        unit = suffix or prefix or inherited_unit
        if (prefix and suffix and _MONEY.get(prefix) != _MONEY.get(suffix)
            or inherited_unit and unit != inherited_unit
            and (_MONEY.get(unit) or unit) != (_MONEY.get(inherited_unit) or inherited_unit)):
            results.append(("conflicting_units", raw, None))
            continue
        separators = raw.count(".") + raw.count(",")
        if unit in _MONEY and _GROUPED_MONEY.fullmatch(raw):
            raw = raw.replace(".", "").replace(",", "")
        elif unit in _MONEY and separators > 1 and re.search(r"[.,][0-9]{1,2}$", raw):
            integer, decimal = re.split(r"[.,](?=[0-9]{1,2}$)", raw, maxsplit=1)
            if _GROUPED_MONEY.fullmatch(integer):
                raw = f"{integer.replace('.', '').replace(',', '')}.{decimal}"
        uncertain = raw.count(".") + raw.count(",") > 1 or bool(
            re.fullmatch(r"[+-]?[0-9]{1,3}[.,][0-9]{3}", raw)
        )
        if uncertain:
            results.append((unit, raw, None))
            continue
        value = Fraction(raw.replace(",", "."))
        if unit in _MONEY:
            canonical = (_MONEY[unit], value)
        elif unit:
            dimension, scale = UNITS[unit]
            canonical = (dimension, value * scale)
        else:
            canonical = None
        rate = _RATE_TAIL.match(normalized, match.end()) if canonical else None
        if rate:
            # Keep the rate distinct from its numerator. Denominators are
            # not retained in diagnostics or used for free-form arithmetic.
            results.append(("rate", value, (f"{canonical[0]}/{rate['denominator']}", canonical[1])))
        else:
            results.append((unit, value, canonical))
    return results


@dataclass(frozen=True)
class TableCell:
    column: int
    row: str
    header: str
    value: str
    quantity: Quantity


def table_cells(text: str) -> dict[int, TableCell]:
    """Use one-based value-column positions, including gaps for nonnumeric cells."""
    parts = text.split(" | ")
    count = len(parts) // 2
    if len(parts) % 2 or count < 2:
        return {}
    result = {}
    for column, (header, cell) in enumerate(zip(parts[2:count + 1], parts[count + 1:], strict=True), 1):
        normalized_header = " ".join(header.casefold().split())
        unit = _COLUMN_UNIT.search(normalized_header)
        if not re.fullmatch(rf"(?:[+-]?{_CURRENCY}\s*)?{_NUMBER}(?:\s*(?:{_UNIT}|{_CURRENCY}))?", cell.casefold()):
            continue
        amounts = rc3_quantities(cell, unit["unit"] if unit else "")
        if len(amounts) == 1 and amounts[0][0] != "conflicting_units":
            result[column] = TableCell(column, parts[0], header, cell, amounts[0])
    return result


def same_quantity(value: Quantity, other: Quantity) -> bool:
    unit, number, canonical = value
    other_unit, other_number, other_canonical = other
    if "conflicting_units" in (unit, other_unit):
        return False
    if "rate" in (unit, other_unit):
        return unit == other_unit and canonical == other_canonical
    return (canonical is not None and canonical == other_canonical
            or unit == other_unit and number == other_number)


def describe(amount: Quantity) -> dict[str, str]:
    unit, value, _ = amount
    return {"value": str(value)[:40], "unit": unit}


def compare(start: Quantity, end: Quantity, operation: str) -> tuple[Quantity | None, str | None]:
    start_unit, start_value, start_base = start
    end_unit, end_value, end_base = end
    if not isinstance(start_value, Fraction) or not isinstance(end_value, Fraction):
        return None, "AMBIGUOUS_OPERAND"
    if {"rate", "calendar_month"} & {start_unit, end_unit}:
        return None, "OPERAND_TYPE_UNSUPPORTED"
    if (start_base is None) != (end_base is None) or (
        start_base and end_base and start_base[0] != end_base[0]
    ):
        return None, "INCOMPATIBLE_OPERAND_UNITS"
    before = start_base[1] if start_base else start_value
    after = end_base[1] if end_base else end_value
    if operation == "percent_change":
        if before <= 0:
            return None, "INVALID_PERCENT_BASE"
        change = (after - before) * 100 / before
        return ("%", change, ("percent", change)), None
    if end_base and end_base[0] == "percent":
        return None, "PERCENTAGE_POINTS_UNSUPPORTED"
    if start_unit == end_unit == "":
        return ("", after - before, None), None
    scale = UNITS[end_unit][1] if end_unit in UNITS else Fraction(1)
    return (end_unit, (after - before) / scale, (end_base[0], after - before)), None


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
