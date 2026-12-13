"""Conservative, local checks for EN → VI passages. Warnings are review hints."""

from __future__ import annotations

from collections import Counter
import re
import unicodedata


def _normalize(text: str) -> str:
    # Compare CO₂ and CO2 equally, without changing the text used for display.
    text = unicodedata.normalize("NFKC", text).replace("\u00ad", "")
    text = re.sub("[−–—‑‐]", "-", text)
    text = re.sub(r"(?<=\d)\^(?=-?\d)", "", text)
    return " ".join(text.split())


_LIMITS = {
    "≥": (r"at least|(?:no|not) less than|greater than or equal to|lớn hơn hoặc bằng|"
          r"ít nhất|tối thiểu|không (?:dưới|thấp hơn|ít hơn|nhỏ hơn)"),
    "≤": (r"at most|(?:no|not) more than|less than or equal to|up to|nhỏ hơn hoặc bằng|"
          r"tối đa|nhiều nhất|không (?:quá|vượt quá|trên|lớn hơn|cao hơn)"),
    "<": r"less than|lower than|below|under|nhỏ hơn|ít hơn|thấp hơn|dưới",
    ">": r"greater than|more than|higher than|over|above|exceeds?|lớn hơn|cao hơn|trên|vượt quá|hơn",
}
_UNIT_ALIASES = {
    "%": r"per ?cent|phần trăm",
    "bpm": r"(?:beats?|nhịp|lần) ?(?:/|per |mỗi ) ?(?:min(?:ute)?s?|phút)",
    "iu": r"international units?|đvqt",
    "ml": r"millilit(?:er|re)s?",
    "mg": r"milligrams?",
    "mcg": r"micrograms?",
    "min": r"mins?|minutes?|phút",
    "s": r"secs?|seconds?|giây",
    "h": r"hrs?|hours?|giờ",
    "day": r"days?|ngày",
    "week": r"weeks?|tuần(?! hoàn\b)",
    "month": r"months?|tháng",
    "year": r"years?|yrs?|năm|tuổi",
}
_UNIT = (
    r"(?:mm ?hg|cm ?h2o|° ?[cf]|bpm|iu|meq|(?:n|μ|m)?mol|(?:p|n|mc|m|k)?g|"
    r"(?:m|μ|d)?l|(?:m|c|μ|n)?m[23]?|k?pa|m?hz|s|h|day|week|month|year|"
    r"min|m?sv|m?gy|units?)(?!\w)"
)
_VALUE = r"(?:\d+(?:[.,]\d+)?|[.,]\d+)"
_MEASURE = rf"(?:%|{_UNIT}(?: */ *{_UNIT})*)"
_RANGE = re.compile(
    rf"(?<!\d)({_VALUE}) *({_MEASURE})? *(?:-|to|đến|tới) *(?=-?{_VALUE} *({_MEASURE})?)"
)
_QUANTITY = re.compile(
    rf"(?P<limit>[<>≤≥])? *(?P<sign>[-±]?) *(?P<value>{_VALUE})"
    rf"(?: *(?P<unit>{_MEASURE}))?"
    r"(?: +(?P<suffix>or (?:more|higher|less|lower)|trở (?:lên|xuống)))?"
)
_GROUPED = re.compile(r"\b[1-9]\d{0,2}(?:[,. ]\d{3})+(?!\d)")


def _ungroup(match: re.Match) -> str:
    return re.sub(r"[,. ]", "", match[0])


def _quantities(text: str) -> tuple[Counter, Counter, Counter]:
    """Compare values with their own units and bounds, regardless of clause order."""
    text = text.casefold().replace("μg", "mcg")
    text = text.replace(">=", "≥").replace("<=", "≤")
    # O₂ and CO₂ may be written out in Vietnamese. Check these as abbreviations.
    text = re.sub(r"\bc?o2\b", "gas", text)
    text = re.sub(r"(?<=\d)-(?=[a-z])", " ", text)
    for symbol, forms in _LIMITS.items():
        text = re.sub(rf"(?<!\w)(?:{forms})(?= *-? *{_VALUE})", symbol, text)
    for symbol, forms in _UNIT_ALIASES.items():
        text = re.sub(rf"(?<![a-z])(?:{forms})\b", symbol, text)
    # e.g. 2–4 mg and 2 mg đến 4 mg. Keep the sign on the second value in -4 to -2.
    text = _RANGE.sub(lambda m: m[1] + ("" if m[2] == m[3] else m[2] or "") + " ", text)
    values, measures, limits = Counter(), Counter(), Counter()
    for match in _QUANTITY.finditer(text):
        value = match["value"].replace(",", ".")
        if "." in value:
            value = ("0" + value if value.startswith(".") else value).rstrip("0").rstrip(".")
        value = match["sign"] + value
        values[value] += 1
        if match["unit"]:
            measures[value, match["unit"].replace(" ", "")] += 1
        limit = match["limit"]
        if match["suffix"]:
            limit = "≥" if match["suffix"] in {"or more", "or higher", "trở lên"} else "≤"
        if limit:
            limits[value, limit] += 1
    return values, measures, limits


def _numbers(source: str, target: str) -> str:
    # Ambiguous separators in Vietnamese only count as thousands if the
    # English source has that integer, e.g. 1,000 → 1.000 and 0.125 → 0,125.
    source = _GROUPED.sub(lambda m: _ungroup(m) if "," in m[0] else m[0], source)
    integers = set(re.findall(r"\b\d{4,}", source))
    if integers:
        target = _GROUPED.sub(lambda m: _ungroup(m) if _ungroup(m) in integers else m[0], target)
    values, units, limits = _quantities(source)
    vi_values, vi_units, vi_limits = _quantities(target)
    if values != vi_values:
        return "Kiểm tra số liệu và dấu âm"
    if units != vi_units:
        return "Kiểm tra đơn vị đo và phần trăm"
    if limits != vi_limits:
        return "Kiểm tra ngưỡng trên, ngưỡng dưới"
    return ""


_GREEK = dict(zip("αβγδεζηθικλμνξοπρστυφχψω",
                  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi "
                  "omicron pi rho sigma tau upsilon phi chi psi omega".split()))
_GREEK_WORD = re.compile(r"\b(?:alpha|beta|gamma|delta|kappa|lambda|sigma|omega)(?![a-z])")
_ABBR = re.compile(
    r"\b(?:SVC|IVC|RV|LV|VSD|PDA|SVR|PVR|CHF|CHD|PPHN|ECG|EKG|IV|MRI|CT|PCR|DNA|RNA|HIV|"
    r"COPD|ARDS|DVT|ICU|BMI|GFR|eGFR|HbA1c|LVEF|HDL|LDL|CRP|TSH|COX\d*|PGE?\d+|PGI\d+|"
    r"SpO2|SaO2|FiO2|PaO2|PaCO2|P[Oo]2|CO2|O2|(?<=\()[A-Z]{2,7}(?=s?\)))s?\b"
)
_EQUIVALENTS = {
    "ct": r"clvt|cắt lớp vi tính", "mri": r"cht|cộng hưởng từ",
    "ecg": r"ekg|đtđ|điện tâm đồ", "ekg": r"ecg|đtđ|điện tâm đồ",
    "dna": "adn", "rna": "arn", "iv": r"tĩnh mạch|tm",
    "icu": r"hồi sức tích cực", "bmi": r"chỉ số (?:khối )?cơ thể",
    "o2": r"oxy|oxi", "co2": r"carbon dioxide|cacbonic",
}


def _symbols(text: str) -> Counter:
    text = re.sub(r"μ(?=g|l|m)", "mc", text.casefold())
    return Counter([_GREEK[c] for c in text if c in _GREEK] + _GREEK_WORD.findall(text))


def _lost_abbreviation(source: str, target: str) -> bool:
    target = target.casefold()
    for token in set(_ABBR.findall(source)):
        key = token.removesuffix("s").casefold()
        if not re.search(rf"\b(?:{key}s?|{_EQUIVALENTS.get(key, key)})\b", target):
            return True
    return False


def _lost_negation(en: str, vi: str) -> bool:
    # NO in mixed-case text often denotes nitric oxide.
    en = re.sub(r"\bNO\b", "", en).casefold() if not en.isupper() else en.casefold()
    vi = vi.casefold()
    if re.search(r"\bafebrile\b", en) and not re.search(r"\b(?:không|hết|chưa)\b.{0,25}\bsốt\b|\bvô sốt\b", vi):
        return True
    en = re.sub(r"\b(?:no|not) (?:more|less) than\b|\bnot only\b|\bno\. *\d+", "", en)
    if re.search(r"\b(?:cannot|can not|does not) (?:be excluded|exclude|rule out|be ruled out)\b", en):
        return not re.search(r"\b(?:không|chưa|có thể|có khả năng|nghi ngờ)\b", vi)
    if re.search(r"\b(?:no|not|never|neither|without|absent|absence of|denies|cannot|negative for)\b|n['’]t\b", en):
        return not re.search(r"\b(?:không|chưa|chẳng|âm tính|vắng|thiếu|mất|phủ nhận|loại trừ|vô|bất)\b", vi)
    if re.search(r"\bthere (?:is evidence|are signs) of\b", en):
        return bool(re.match(r"(?:không|chưa) (?:có|thấy|ghi nhận)\b", vi))
    if "negative" in en and "positive" not in en:
        return "dương tính" in vi and "âm tính" not in vi
    return "positive" in en and "negative" not in en and "âm tính" in vi and "dương tính" not in vi


_CITATION = re.compile(r"\((?:from|(?:modified|adapted) from|theo|phỏng theo|nguồn:?)\s", re.I)
_BIBLIOGRAPHY = re.compile(r"\b(?:doi:|et al\.|(?:19|20)\d\d *; *\d+)", re.I)
_WORD = re.compile(r"[^\W\d_]+")
_ENGLISH = set(
    "an the this these those in of for by with without to from on or and is are was were be "
    "has have can should may not no after before as at than shown shows patient patients "
    "disease syndrome heart blood pressure lung lungs left right pain failure acute chronic "
    "artery vein treatment diagnosis clinical symptoms introduction chapter figure table "
    "conclusion results methods discussion references abstract overview summary findings "
    "stroke volume brain oxygen kidney liver pulmonary cardiac hypertension congenital "
    "radiograph imaging anatomy venous ventricular arterial management risk signs renal "
    "normal abnormal mild severe neonatal patent ductus procedure".split()
)


def _copied_english(source: str, target: str) -> bool:
    # Keep proper names, URLs, scientific labels and bibliographic titles intact.
    if _BIBLIOGRAPHY.search(source):
        return False
    source = re.sub(r"(?:https?://|www\.)\S+", "", source)
    words = _WORD.findall(source)
    en = [word.casefold() for word in words]
    vi = _WORD.findall(target.casefold())
    if not en:
        return False
    if en == vi:
        return bool(_ENGLISH.intersection(en) or (
            len(en) >= 3 and any(w.isascii() and w.islower() and len(w) > 3 for w in words)
        ))
    phrases = {tuple(vi[i:i+3]) for i in range(len(vi) - 2)}
    return any(tuple(en[i:i+3]) in phrases and _ENGLISH.intersection(en[i:i+3])
               for i in range(len(en) - 2))


def check_translation(source: str, target: str) -> list[str]:
    """Flag likely translation errors without modifying or returning document content."""
    source, target = _normalize(source), _normalize(target)
    if not source:
        return []
    if not target or (re.search(r"\w", source) and not re.search(r"\w", target)):
        return ["Thiếu bản dịch"]

    if source == target and re.fullmatch(r"[A-Z]{1,4}", source):
        return []
    issues = []
    if warning := _numbers(source, target):
        issues.append(warning)
    if _symbols(source) != _symbols(target) or _lost_abbreviation(source, target):
        issues.append("Kiểm tra ký hiệu và chữ viết tắt")
    en, vi = _CITATION.split(source, 1)[0], _CITATION.split(target, 1)[0]
    if _lost_negation(en, vi):
        issues.append("Kiểm tra ý phủ định hoặc kết quả âm/dương tính")
    if _copied_english(en, vi):
        issues.append("Còn đoạn tiếng Anh chưa dịch")
    if len(_WORD.findall(en)) >= 12 and len(vi) * 3 < len(en):
        issues.append("Bản dịch quá ngắn, có thể thiếu nội dung")
    return issues
