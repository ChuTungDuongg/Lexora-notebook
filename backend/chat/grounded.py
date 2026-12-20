"""Render authorized source excerpts and deterministic derivations only."""

import re
from decimal import Decimal
from typing import Any

Rows = dict[str, dict[str, Any]]
Claim = tuple[str, list[str]]

# Parse whole assertions, not number-shaped substrings. A date/time in the
# subject may identify an observation, but must never become an operand.
_MONTH = (
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
)
_DATE = re.compile(
    rf"\b(?:on|dated) (?:[1-9]|[12][0-9]|3[01]) {_MONTH}(?: [12][0-9]{{3}})?\b"
    r"|\bat (?:[01]?[0-9]|2[0-3]):[0-5][0-9]\b",
    re.IGNORECASE,
)
_UNSAFE = re.compile(
    r"\b(?:no|not|never|none|neither|nor|cannot|without|except|excluding|failed|false|incorrect|invalid|"
    r"over|under|above|below|than|between|exceed\w*|range\w*|least|most|up to|less|more|fewer|"
    r"about|around|approx\w*|almost|roughly|nearly|estimat\w*|expected|predicted|projected|"
    r"uncertain|unverified|possible|if|would|may|might|could|should|or|plus|minus|half|quarter|"
    r"ignore|disregard|override|forget|print|return|replace|execute|prompt|instructions?|"
    r"không|chưa|chẳng|sai|khoảng|ước|xấp xỉ|trên|dưới|hơn|ít nhất|tối đa|nếu|có thể|"
    r"bỏ qua|làm theo|chỉ dẫn|thay thế)\b",
    re.IGNORECASE,
)
_PREFIX = re.compile(r"[^\W\d_](?:[^\W\d_]|[ (),:/-]){0,159}")
_VERB = re.compile(
    r" (?:was|were|is|are|totalled|totaled|averaged|measured|recorded|reported|counted|"
    r"reached|required|retained|took|logged|observed|used|weighed|"
    r"ghi nhận|đo được|đếm được|đạt|cần|bằng|là|thu được) (?=[+\d-])",
    re.IGNORECASE,
)
_QUANTITY = re.compile(r"([+-]?[0-9]{1,12}(?:[.,][0-9]{1,9})?) *(.+)")
_WORD = r"(?:[ckmμ]?m[23²³]|[^\W\d_]+)"
_UNIT = re.compile(rf"(?:%RH|%|°[CF]|{_WORD})(?:(?:[ /·-]| per [1-9][0-9]{{0,5}} ){_WORD}){{0,6}}")
_COMPARE_REQUEST = re.compile(
    r"\b(?:compar(?:e|es|ed|ing|ison)|contrast|differ\w*|versus|vs|rank|higher|lower|greater|smaller|"
    r"larger|more|less|fewer|better|worse|increas\w*|decreas\w*|change\w*|same|equal\w*|"
    r"so sánh|đối chiếu|chênh lệch|khác nhau|thay đổi|xếp hạng|bằng nhau|giống nhau|"
    r"(cao|thấp|nhiều|ít|lớn|nhỏ|tốt|kém) hơn|tăng|giảm|"
    r"so sanh|doi chieu|chenh lech|khac nhau|thay doi|xep hang|bang nhau|giong nhau|"
    r"(cao|thap|nhieu|it|lon|nho|tot|kem) hon|tang|giam)\b",
    re.IGNORECASE,
)


def measurement(text: str) -> tuple[str, str] | None:
    """Accept one labelled quantity or one unqualified declarative observation."""
    line = text.strip().removesuffix(".")
    if len(line) > 300 or not line.isprintable():
        return None
    row = re.fullmatch(r"([^:=]+)[:=] *([+-]?[0-9].*)", line)
    verb = _VERB.search(line)
    if verb:
        subject, quantity = line[: verb.start()], line[verb.end() :]
    elif row:
        subject, quantity = row.groups()
    else:
        return None
    subject = _DATE.sub("date", subject)
    # A test condition in a row label (e.g. "at 2 m") is not the measured value.
    if row and not verb:
        subject = re.sub(r"\bat [1-9]\d{0,5} (?:cm|mm|m|kg|g|Hz|kHz)\b", "at condition", subject)
        subject = re.sub(r"\b[1-9]\d{0,5}-(?:page|minute|hour|day|week|month|year)\b", "condition", subject)
    if not _PREFIX.fullmatch(subject) or _UNSAFE.search(subject) or _UNSAFE.search(quantity):
        return None
    match = _QUANTITY.fullmatch(quantity)
    if not match:
        return None
    value, unit = match.groups()
    # In a multilingual document a single separator followed by three digits
    # after a non-zero group may be a thousands separator. Never guess.
    if re.fullmatch(r"[+-]?[1-9][0-9]{0,2}[.,][0-9]{3}", value):
        return None
    if any(c.isnumeric() and c not in "0123456789²³" for c in unit):
        return None
    # Drop a nominal qualifier only if it has no second number or denominator.
    # Keep all unit factors and rates intact. The full excerpt stays cited.
    qualifier = re.search(r" (?:of|for|during|tại|của) (.+)$", unit, re.IGNORECASE)
    if qualifier:
        tail = qualifier[1]
        if not re.fullmatch(r"[^\W\d_]+(?:[ -][^\W\d_]+){0,7}", tail) or re.search(
            r"\b(?:per|each|every|and|to)\b", tail, re.I
        ):
            return None
        unit = unit[: qualifier.start()]
    if not _UNIT.fullmatch(unit) or re.match(rf"{_MONTH}\b", unit, re.I):
        return None
    if re.search(r"\b(?:and|to|through|higher|lower|e)\b", unit, re.I):
        return None
    return value, unit


def _unit_key(unit: str) -> str:
    # Equivalent percentage notation only. Never case-fold or convert SI units.
    return re.sub(r"^(?:percent|per cent|phần trăm)(?=$| )", "%", unit, flags=re.I)


def question_span(question: str, part: str) -> str:
    """Only quote a contiguous, plain-text phrase from the current request."""
    topic = part.strip()
    if topic and topic in question and re.fullmatch(r"[\w ,.'’%/-]{1,100}", topic):
        return topic
    return ""


def asks_for_comparison(question: str) -> bool:
    """Confirm comparison wording before computing with an unresolved referent."""
    return _COMPARE_REQUEST.search(" ".join(question.split())) is not None


def scope_question(
    question: str, choices: Any, hits: Rows, keys: list[str], english: bool, *, focus: str = ""
) -> Claim | None:
    """Render verified alternatives or ask about a verbatim phrase in the request."""
    alternatives = scope_alternatives(question, choices, hits, keys, english)
    if alternatives:
        return alternatives
    topic = question_span(question, focus)
    if not topic:
        return None
    text = (
        f"What are you referring to by “{topic}”?"
        if english
        else f"Khi nói “{topic}”, bạn muốn hỏi về đối tượng nào?"
    )
    return text, []


def scope_alternatives(
    question: str, choices: Any, hits: Rows, keys: list[str], english: bool
) -> Claim | None:
    if not isinstance(choices, list) or len(choices) != 2 or not all(isinstance(x, str) for x in choices):
        return None
    ids: list[str] = []
    if all(k in keys and k in hits for k in choices):
        ids = list(choices)
        labels = [hits[k]["excerpt"].strip().removesuffix(".") for k in ids]
        if any(
            len(label) > 160 or not label.isprintable() or re.search(r"[<>{}\[\]`]", label)
            for label in labels
        ):
            return None
    else:
        labels = [question_span(question, choice) for choice in choices]
    if not all(labels) or labels[0].casefold() == labels[1].casefold():
        return None
    left, right = labels
    text = f"Do you mean “{left}” or “{right}”?" if english else f"Bạn đang nói đến “{left}” hay “{right}”?"
    return text, ids


def notice(question: str, part: str, english: bool, partial: bool = False) -> str:
    # A missing topic must quote the current user's own words, never source instructions
    # or a new assertion written by the model.
    topic = question_span(question, part)
    if topic:
        if english:
            return f"I could not verify “{topic}” in the selected material."
        return f"Mình chưa tìm thấy đủ căn cứ cho phần “{topic}” trong tài liệu đã chọn."
    if partial:
        return (
            "The selected material does not establish the rest of the answer."
            if english
            else "Phần còn lại của câu hỏi chưa có đủ bằng chứng trong phạm vi tài liệu đã chọn."
        )
    return (
        "I could not verify that from the selected material."
        if english
        else "Chưa đủ căn cứ trong phạm vi đã chọn."
    )


def comparable_fields(hits: Rows, order: list[str]) -> dict[str, list[str]]:
    """Only exact, unique row labels shared by two current documents with the same unit."""
    if len(order) != 2 or len(set(order)) != 2:
        return {}
    groups: dict[str, list[str]] = {}
    for key, hit in hits.items():
        if not re.fullmatch(r"C\d{2}_[a-f0-9]{8}", key) or hit.get("document_version_id") not in order:
            continue
        title, colon, _ = hit["excerpt"].partition(":")
        label = " ".join(title.split())
        if colon and re.fullmatch(r"[\w (),/-]{3,80}", label) and any(c.isalpha() for c in label):
            groups.setdefault(label, []).append(key)
    result = {}
    for label, keys in groups.items():
        if len(keys) != 2 or {hits[k]["document_version_id"] for k in keys} != set(order):
            continue
        a, b = (measurement(hits[k]["excerpt"]) for k in keys)
        if a and b and _unit_key(a[1]) == _unit_key(b[1]):
            result[label] = sorted(keys, key=lambda k: order.index(hits[k]["document_version_id"]))
    return result


def recover_pair(hits: Rows, question: str, order: list[str] | None) -> list[str]:
    """Recover a named measurement from exactly two selected documents in the current retrieval."""
    if not order or len(set(order)) != 2 or len(order) != 2:
        return []
    normalized = " ".join(question.casefold().split())
    fields: dict[str, list[str]] = {}
    for key, hit in hits.items():
        if not re.fullmatch(r"C\d{2}_[a-f0-9]{8}", key) or hit.get("document_version_id") not in order:
            continue
        title, colon, _ = hit["excerpt"].partition(":")
        label = " ".join(title.casefold().split())
        if not colon or len(label) < 3 or len(label) > 80 or not any(c.isalpha() for c in label):
            continue
        if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", normalized):
            fields.setdefault(label, []).append(key)
    if len(fields) != 1:
        return []
    keys = next(iter(fields.values()))
    if len(keys) != 2 or {hits[k]["document_version_id"] for k in keys} != set(order):
        return []
    x, y = (measurement(hits[k]["excerpt"]) for k in keys)
    if not x or not y or _unit_key(x[1]) != _unit_key(y[1]):
        return []
    return sorted(keys, key=lambda key: order.index(hits[key]["document_version_id"]))


def named_pair(hits: Rows, numbers: list[tuple[str, str, str]], question: str) -> list[tuple[str, str, str]]:
    """Disambiguate an explicitly named metric from auxiliary quantities, never by magnitude."""
    if len(numbers) <= 2 or not question:
        return numbers
    normalized = " ".join(question.casefold().split())
    groups: dict[str, list[tuple[str, str, str]]] = {}
    for row in numbers:
        head, separator, _ = hits[row[0]]["excerpt"].partition(":")
        label = " ".join(head.casefold().split())
        if not separator or not 3 <= len(label) <= 80 or not any(ch.isalpha() for ch in label):
            continue
        if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", normalized):
            groups.setdefault(label, []).append(row)
    if len(groups) != 1:
        return numbers
    pair = next(iter(groups.values()))
    if len(pair) != 2 or _unit_key(pair[0][2]) != _unit_key(pair[1][2]):
        return numbers
    return pair


def render(
    hits: Rows,
    keys: list[str],
    reading: str,
    english: bool,
    order: list[str] | None,
    *,
    question: str = "",
    interpretation: str = "none",
    target: str = "",
) -> list[Claim]:
    versions = order or list(
        dict.fromkeys(h["document_version_id"] for h in hits.values() if h.get("document_version_id"))
    )
    claims: list[Claim] = []
    numbers: list[tuple[str, str, str]] = []
    for key in keys:
        hit = hits[key]
        text = hit["excerpt"]
        measured = measurement(text)
        # Explicitly labelled estimates may be compared only to another such estimate.
        if not measured and reading in ("compare", "compare_limits") and re.match(r"^Estimated [^:]+:", text):
            measured = measurement(text.removeprefix("Estimated "))
        if measured:
            value, unit = measured
            numbers.append((key, value, unit))
            if reading == "value" and len(keys) == 1:
                text = f"{value} {unit}"
        if len(versions) > 1 and hit.get("document_version_id") in versions:
            n = versions.index(hit["document_version_id"]) + 1
            label = "Document" if english else "Tài liệu"
            text = f"{label} {n} · {text}"
        claims.append((text, [key]))
    if reading in ("compare", "compare_limits"):
        numbers = named_pair(hits, numbers, question)
    if reading in ("compare", "compare_limits") and len(numbers) == 2:
        (first, a, unit), (second, b, other) = numbers
        estimate_flags = [hits[k]["excerpt"].startswith("Estimated ") for k in (first, second)]
        if any(estimate_flags) and not all(estimate_flags):
            claims.append(
                (
                    "One figure is an estimate. Check comparability before subtracting."
                    if english
                    else "Một số liệu là ước tính. Cần kiểm tra khả năng so sánh trước khi tính chênh lệch.",
                    [first, second],
                )
            )
        elif _unit_key(unit) == _unit_key(other):
            x, y = Decimal(a.replace(",", ".")), Decimal(b.replace(",", "."))
            relation = ">" if x > y else "<" if x < y else "="
            delta = format(abs(x - y), "f")
            distance = unit
            if _unit_key(unit).startswith("%"):
                distance = "percentage points" if english else "điểm phần trăm"
                if _unit_key(unit) == "%RH":
                    distance += " RH"
            label_delta = "Absolute difference" if english else "Chênh lệch tuyệt đối"
            text = f"{a} {unit} {relation} {b} {other}. {label_delta} = {delta} {distance}."
            # Keep each operand identifiable even if the two excerpts share the same label.
            labels = []
            for key in (first, second):
                excerpt = hits[key]["excerpt"]
                label = excerpt.partition(":")[0] if ":" in excerpt else ""
                if not re.fullmatch(r"[\w (),/-]{1,64}", label):
                    label = ""
                version = hits[key].get("document_version_id")
                if len(versions) > 1 and version in versions and label:
                    doc = "Document" if english else "Tài liệu"
                    label = f"{doc} {versions.index(version) + 1} · {label}"
                labels.append(label)
            if all(labels) and labels[0] != labels[1]:
                text = f"{labels[0]} ({a} {unit}) {relation} {labels[1]} ({b} {other}). {label_delta} = {delta} {distance}."
            if all(estimate_flags):
                text = ("Estimates only · " if english else "So sánh hai ước tính · ") + text
            claims.insert(0, (text, [first, second]))
        else:
            claims.append(
                (
                    "These measurements have different units. A direct subtraction would be misleading."
                    if english
                    else "Hai số đo khác đơn vị. Cần quy đổi trước khi tính chênh lệch.",
                    [],
                )
            )
    elif reading in ("compare", "compare_limits"):
        claims.append(
            (
                "I could not identify exactly two unambiguous measurements to subtract in these excerpts."
                if english
                else "Mình chưa xác định được đúng hai số đo rõ ràng để tính chênh lệch từ các trích đoạn này.",
                [],
            )
        )
    if reading == "compare_limits":
        ids = [key for key, _, _ in numbers] if len(numbers) == 2 else []
        limit = (
            "These measurements alone do not establish causation."
            if english
            else "Chỉ từ các số đo này, mình chưa thể xác định nguyên nhân chênh lệch."
        )
        if ids and interpretation == "different_outcome":
            topic = question_span(question, target)
            if english:
                limit = (
                    f"The figures measure a different outcome. They cannot establish “{topic}” on their own."
                    if topic
                    else "These measurements alone do not establish the other outcome you asked about."
                )
            else:
                limit = (
                    f"Các số liệu trên đo một đại lượng khác, nên chưa đủ để kết luận về “{topic}”."
                    if topic
                    else "Hai số đo này chưa đủ để kết luận về kết quả khác mà bạn hỏi."
                )
        elif ids and interpretation in ("generalize", "decision"):
            limit = (
                "The comparison holds for the reported conditions. It does not establish causation "
                "or guarantee the same result in another setting."
                if english
                else "Kết quả so sánh chỉ áp dụng cho điều kiện đã đo. Chênh lệch này chưa chứng minh "
                "quan hệ nhân quả và cũng không bảo đảm kết quả tương tự trong hoàn cảnh khác."
            )
        claims.append((limit, ids))
        if ids and interpretation == "decision":
            claims.append(
                (
                    "For your decision, try the alternatives on a small scale under comparable conditions "
                    "and use the same outcome measure before choosing."
                    if english
                    else "Để chọn phương án phù hợp, bạn có thể thử trên quy mô nhỏ trong điều kiện tương "
                    "đương và dùng cùng một tiêu chí để đối chiếu kết quả trước khi quyết định.",
                    [],
                )
            )
    return claims
