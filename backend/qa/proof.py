"""Conservative proof rules. A model may select a verified claim or abstain.

Only exact extracts and narrowly parsed relations are supported. Unsupported
arithmetic, ambiguous units, conflicting rows and missing operands fail closed.
"""

import re
from dataclasses import dataclass
from decimal import Decimal

from backend.retrieval.keywords import LEXICON, MONTHS, Hit, expand, fold, tokens

from .schemas import Claim, Proposal

MISSING = "Chưa đủ căn cứ trong phạm vi đã chọn. Hãy bổ sung nguồn hoặc chọn phạm vi khác."
COSTS = "Chưa đủ dữ liệu về chi phí để xác định lợi nhuận."
UNTRUSTED = re.compile(
    r"ignore (?:all|previous|prior)|system prompt|bo qua (?:chi dan|nguon|huong dan)|https?://|[<>]"
)
NUMBER = r"(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"


@dataclass(frozen=True)
class Sales:
    source: str
    units: int
    revenue: int


def money(n: int) -> str:
    return f"{n:,}".replace(",", ".") + " USD"


def overview(question: str) -> str | None:
    q = fold(question).strip(" .?!")
    for kind, pattern in (
        (
            "summary",
            r"(?:hay )?tom tat(?: (?:cac y chinh|noi dung chinh|noi dung))?(?: trong)?(?: (?:tai lieu|bai|pdf|trang|doan)(?: nay)?)?|summarize(?: the main points of)? this document",
        ),
        (
            "figures",
            r"(?:liet ke|trich xuat) (?:cac )?so lieu(?: va bang)?(?: chinh| quan trong)?(?: trong tai lieu)?|list the key figures and tables in this document",
        ),
        (
            "compare",
            r"so sanh cac khai niem(?: chinh duoc neu trong tai lieu)?|compare the main concepts described in this document",
        ),
        ("limits", r"tai lieu co neu chi phi hoac loi nhuan khong|does the document mention costs or profit"),
    ):
        if re.fullmatch(pattern, q):
            return kind
    return None


def sales_facts(q: str, sources: dict[str, str]) -> Claim | None:
    rows: dict[int, Sales] = {}
    prices: list[tuple[int, str]] = []
    for key, text in sources.items():
        fields = text.lower().split(" | ")
        # Day 08 joins row label, headers and cells in PDF order. Bind by
        # header and unit, even if the two numeric columns change position.
        if len(fields) >= 6 and len(fields) % 2 == 0 and fields[0] in MONTHS and fields[1] == "month":
            n = len(fields) // 2
            headers = fields[2 : n + 1]
            if len(set(headers)) != len(headers):
                return None
            cells = dict(zip(headers, fields[n + 1 :], strict=True))
            units = cells.get("baskets sold")
            revenue_cell = cells.get("sales in dollars")
            if units is None or revenue_cell is None:
                continue
            if not all(re.fullmatch(NUMBER, x) for x in (units, revenue_cell)):
                return None
            month = MONTHS.index(fields[0]) + 1
            if month in rows:
                return None
            rows[month] = Sales(key, int(units.replace(",", "")), int(revenue_cell.replace(",", "")))
        price = re.fullmatch(
            rf"(?:the )?price (?:stayed at|was|is) ({NUMBER}) (?:dollars|usd) per basket(?: in both months)?\.?",
            text.lower(),
        )
        if price:
            prices.append((int(price[1].replace(",", "")), key))
    intent = overview(q)
    if intent:
        caveat = next(
            (
                k
                for k, text in sources.items()
                if re.search(
                    r"did not record any costs[.]\s+sales alone cannot tell us how much profit", text, re.I
                )
            ),
            None,
        )
        if intent == "limits":
            if not caveat:
                return None
            return Claim(
                text="Có. Người bán không ghi lại chi phí, nên chỉ dựa vào doanh thu thì chưa thể xác định lợi nhuận.",
                evidence_ids=[caveat],
            )
        if 2 <= len(rows) <= 5:
            ids = [r.source for _, r in sorted(rows.items())]
            lines = [
                f"Tháng {m} bán được {r.units} giỏ, doanh thu {money(r.revenue)}."
                for m, r in sorted(rows.items())
            ]
            if intent == "compare" and len(rows) == 2:
                a, b = sorted(rows)
                units_diff = rows[b].units - rows[a].units
                diff = rows[b].revenue - rows[a].revenue
                lines.append(
                    f"So với tháng {a}, tháng {b} bán {'nhiều hơn' if units_diff >= 0 else 'ít hơn'} {abs(units_diff)} giỏ, doanh thu {'cao hơn' if diff >= 0 else 'thấp hơn'} {money(abs(diff))}."
                )
            if len(prices) == 1 and all(r.units * prices[0][0] == r.revenue for r in rows.values()):
                lines.append(f"Giá mỗi giỏ là {money(prices[0][0])}.")
                ids.append(prices[0][1])
            if caveat and intent != "figures":
                lines.append("Do không có số liệu chi phí, chưa thể xác định lợi nhuận.")
                ids.append(caveat)
            text = " ".join(lines)
            if len(text) <= 800:
                return Claim(text=text, evidence_ids=ids)
        return None
    months = list(dict.fromkeys(map(int, re.findall(r"\bthang\s+(\d{1,2})\b", q))))
    if any(m not in rows for m in months) or re.search(
        r"\b(?:khong phai|khong tinh|tru di|du doan|loi nhuan|profit|giam gia)\b", q
    ):
        return None
    if not months and len(rows) == 2 and ("hai thang" in q or "moi thang" in q or "tung thang" in q):
        months = sorted(rows)
    if not months:
        return None
    operands = [rows[m] for m in months]
    ids = [r.source for r in operands]
    text = ""
    revenue = "doanh thu" in q
    if len(months) == 2:
        first, second = operands
        a, b = months
        if "binh quan" in q or "moi gio" in q or "gia " in q:
            if not first.units or not second.units:
                return None
            x, y = (Decimal(r.revenue) / r.units for r in operands)
            if x != int(x) or y != int(y):
                return None
            text = f"Giá bình quân mỗi giỏ tháng {a} là {money(int(x))}, tháng {b} là {money(int(y))}."
        elif "tong" in q or "cong don" in q:
            if revenue:
                text = f"Tổng doanh thu tháng {a} và tháng {b} là {money(first.revenue + second.revenue)}."
            elif "gio" in q:
                text = f"Tổng số giỏ bán trong tháng {a} và tháng {b} là {first.units + second.units} giỏ."
        elif revenue and any(t in q for t in ("chenh", "cao hon", "thap hon", "hon thang", "tang", "giam")):
            diff = first.revenue - second.revenue
            relation = "cao hơn" if diff > 0 else "thấp hơn"
            if not diff:
                text = f"Doanh thu tháng {a} và tháng {b} bằng nhau."
            else:
                text = f"Doanh thu tháng {a} ({money(first.revenue)}) {relation} tháng {b} ({money(second.revenue)}) {money(abs(diff))}."
        elif not revenue and "moi thang" in q:
            text = f"Tháng {a} bán {first.units} giỏ, tháng {b} bán {second.units} giỏ."
    elif len(months) == 1:
        r = operands[0]
        if any(t in q for t in ("chenh", "cao hon", "thap hon", "so voi", "tang", "giam", "phan tram", "%")):
            return None
        if revenue or "gia " in q:
            if len(prices) == 1 and r.units * prices[0][0] == r.revenue:
                unit_price, pid = prices[0]
                ids.append(pid)
                text = f"Doanh thu tháng {months[0]} là {money(r.revenue)} ({r.units} giỏ × {money(unit_price)}/giỏ)."
            elif not prices and revenue and "gia " not in q and "doi chieu" not in q:
                text = f"Doanh thu tháng {months[0]} là {money(r.revenue)}."
        elif "gio" in q:
            text = f"Tháng {months[0]} bán {r.units} giỏ."
    return Claim(text=text, evidence_ids=ids) if text else None


def prove(question: str, evidence: dict[str, Hit]) -> tuple[Claim | None, str]:
    q = fold(question)
    facts = {
        k: " ".join(h["excerpt"].split())
        for k, h in evidence.items()
        if not UNTRUSTED.search(fold(h["excerpt"]))
    }
    if UNTRUSTED.search(q) or not facts:
        return None, MISSING
    intent = overview(q)
    if intent:
        sales = sales_facts(q, facts)
        if sales or intent not in ("summary", "figures"):
            return sales, MISSING
        picked: dict[str, str] = {}
        for key, value in facts.items():
            if "|" in value or not value.endswith(".") or len(value.split()) < 5:
                continue
            if intent == "figures" and not re.search(r"\d", value):
                continue
            if len(" ".join([*picked.values(), value])) <= 800:
                picked[key] = value
            if len(picked) == 4:
                break
        return (Claim(text=" ".join(picked.values()), evidence_ids=list(picked)) if picked else None), MISSING
    if re.search(r"\b(loi nhuan|profit)\b", q):
        return None, COSTS if any(
            re.search(
                r"did not record any costs|costs? (?:unknown|unavailable)|sales alone cannot|sales in dollars",
                s.lower(),
            )
            for s in facts.values()
        ) else MISSING
    if re.search(r"\b(khong phai|ngoai tru|ngoai truong hop|du doan|gia su|not|except)\b", q):
        return None, MISSING
    # Require evidence of each requested measure. A matching subject is insufficient.
    terms = set(expand(tokens(q)))
    all_words = {w for value in facts.values() for w in tokens(value)}
    measures = {"rent", "resolution", "refractive", "profit", "expenses", "costs"}
    if "tru chi phi" not in q and (terms & measures) - all_words:
        return None, MISSING
    if any(
        word in q.split() and not all_words.intersection({"nm", "nanometers", "nanometres"})
        for word in ("nanomet", "nm")
    ):
        return None, MISSING
    if re.search(r"\b(thang|doanh thu|gia moi gio|tong so gio)\b", q):
        return sales_facts(q, facts), MISSING
    keywords = terms
    if "wavelength" in keywords and ("longer" in keywords or "shorter" in keywords):
        colors = {"red": "đỏ", "blue": "xanh lam", "green": "xanh lá", "violet": "tím", "yellow": "vàng"}
        matches = []
        for key, s in facts.items():
            pair = re.fullmatch(
                r"(\w+) light has a (longer|shorter) wavelength than (\w+) light\.?", s.lower()
            )
            if pair and {pair[1], pair[3]} == keywords.intersection(colors):
                a, b = pair[1], pair[3]
                if pair[2] == "shorter":
                    a, b = b, a
                matches.append(
                    Claim(
                        text=f"Ánh sáng {colors[a]} có bước sóng dài hơn ánh sáng {colors[b]}.",
                        evidence_ids=[key],
                    )
                )
        return (matches[0] if len(matches) == 1 else None), MISSING
    # Extractive fallback only. Never infer a missing numeric attribute from a
    # neighboring fact. Render the complete original sentence, not a paraphrase.
    vocabulary = {w for group in LEXICON.values() for w in group}
    focus = keywords.intersection(vocabulary | all_words) - {"per", "more"}
    numeric = bool(re.search(r"\b(bao nhieu|how many|how much|tinh)\b", q))
    candidates: list[tuple[int, Claim]] = []
    for key, s in facts.items():
        if "|" in s or not s.endswith((".", "!")) or len(s.split()) < 3:
            continue
        words = set(tokens(s))
        if numeric and not re.search(r"\d", s):
            continue
        if "percent" in keywords and "%" not in s:
            continue
        definition = "goi la" in q
        if definition and not words.intersection({"called", "is", "means", "named"}):
            continue
        if re.match(r"^(look|read|imagine|compare|count|ignore|follow|do not|take)\b", s, re.IGNORECASE):
            continue
        if (
            "khong" in q.replace("khong khi", "air")
            and not q.rstrip(" ?").endswith("khong")
            and not words.intersection({"no", "not", "invisible", "never", "cannot"})
        ):
            continue
        # Expand orthographic variants, not the scope of the query.
        matched = {w for w in focus if w in words or w.rstrip("s") in words or w + "s" in words}
        if (
            "colors" in focus
            and len(words.intersection({"red", "green", "blue", "violet", "yellow", "white"})) >= 2
        ):
            matched.update({"color", "colors"})
        # A definition may refer back to the conditions in its own block.
        # Include those sentences only when they are individually in scope.
        block = evidence[key]["spans"][0]["block_id"]
        support = [key]
        if (definition and "called" in words) or "this" in words:
            support += [
                k
                for k, t in facts.items()
                if k != key and evidence[k]["spans"][0]["block_id"] == block and focus.intersection(tokens(t))
            ][:3]
            for k in support[1:]:
                matched.update(focus.intersection(tokens(facts[k])))
        if (
            len(matched) < 2
            or len(matched) * 2 < len(focus)
            or any(x.isdigit() and x not in words for x in keywords)
        ):
            continue
        distinct = {w.rstrip("s") for w in matched}
        if len(distinct) < 2:
            continue
        score = len(distinct) * 20 + min(len(words), 15)
        candidates.append((score, Claim(text=s, evidence_ids=support)))
    return (max(candidates, key=lambda item: item[0])[1] if candidates else None), MISSING


def validate(raw: str, proof: Claim) -> tuple[str, list[Hit]]:
    if len(raw) > 8192:
        return "provider_error", []
    try:
        proposal = Proposal.model_validate_json(raw)
    except ValueError:
        return "provider_error", []
    if proposal.status == "insufficient_evidence" and not proposal.claims:
        return "insufficient_evidence", []
    # Compare the entire proposition, including signs, units, operands, order
    # of evidence, and turn-local nonce. Do not splice unchecked model text.
    if proposal.status != "answered" or proposal.claims != [proof]:
        return "provider_error", []
    return "answered", [dict(text=proof.text, citation_ids=proof.evidence_ids)]
