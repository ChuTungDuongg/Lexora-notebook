"""Conservative review signals for English → Vietnamese, never a translation rewrite."""

from __future__ import annotations

import re
import unicodedata

# Keep each numeric value coupled to its unit, preserving order and case. A list
# of digits or two independent bags would miss a swap between e.g. mg and mm.
_QUANTITY = re.compile(
    r"(?P<sign>[+\-±]\s*)?(?P<value>\d+(?:[.,]\d+)*|[.,]\d+)"
    r"(?:\s*(?P<unit>%|‰|°\s*[CF]|mm\s?Hg|(?:"
    r"IU|bpm|[μmn]?mol|[μmnk]?g|mcg|[μmcd]?[lL]|[μmcnk]?m[²³]?|[kM]?Pa|[kM]?Hz|m?s|min|h|[km]?W|m?V"
    r")(?:\s*/\s*(?:kg|[md]?[lL]|h|min|s|m[²³]|day|ngày))*(?!\w)))?"
)
_SYMBOLS = re.compile(r"<=|>=|[<>≤≥≠≈=×÷^±∞]|Recall@\d+", re.I)
_EQUATION = re.compile(r"\b([a-zA-Z]{1,8})\s*=\s*([a-zA-Z]{1,8})\b")
_NEGATION = re.compile(
    r"\b(?:not|no|never|without|cannot|unchanged|không|chưa|chẳng|cấm|tránh)\b|n['’]t\b",
    re.I,
)
_PERCENT_POINTS = re.compile(r"\b(?:percentage points?|điểm phần trăm)\b", re.I)


def _quantities(text: str) -> list[tuple[str, str]]:
    result = []
    for match in _QUANTITY.finditer(text):
        number = match["value"]
        # A 3-digit group could be a thousands separator. Don't accept a
        # change there without review, even if a decimal reading is plausible.
        if not re.search(r"[.,]\d{3}\b", number):
            number = number.replace(",", ".")
        unit = "".join((match["unit"] or "").split()).replace("/day", "/ngày")
        result.append(((match["sign"] or "").strip() + number, unit))
    return result


def _normalize(text: str) -> str:
    return unicodedata.normalize("NFC", text).replace("−", "-").replace("µ", "μ")


def quality_warnings(source: str, target: str, context: str = "general") -> list[str]:
    """Use for each sentence and its enclosing block. Codes contain no input text."""
    source, target = _normalize(source), _normalize(target)
    warnings = []
    if _quantities(source) != _quantities(target) or bool(_PERCENT_POINTS.search(source)) != bool(
        _PERCENT_POINTS.search(target)
    ):
        warnings.append("QUANTITY_MISMATCH")
    if _SYMBOLS.findall(source) != _SYMBOLS.findall(target) or _EQUATION.findall(source) != _EQUATION.findall(
        target
    ):
        warnings.append("SYMBOL_MISMATCH")
    if len(_NEGATION.findall(source)) != len(_NEGATION.findall(target)):
        warnings.append("NEGATION_MISMATCH")
    if re.search(r"\brecalls?\b(?!@)", source, re.I):
        conflict = {
            "information_retrieval": r"\b(?:thu hồi|nhớ lại)\b",
            "product_safety": r"\b(?:độ bao phủ|độ phủ|độ nhạy|nhớ lại)\b",
        }.get(context)
        if conflict and re.search(conflict, target, re.I):
            warnings.append("RECALL_CONTEXT")
    return warnings
