"""Small bilingual term expansion. No network, query templates or answer lookup."""

import re
import unicodedata
from typing import Any


def fold(text: str) -> str:
    return "".join(
        c
        for c in unicodedata.normalize("NFD", text.casefold().replace("đ", "d"))
        if not unicodedata.combining(c)
    )


VOCAB = {
    "ánh sáng": "light",
    "ánh nắng": "sunlight",
    "mặt trời": "sun",
    "lăng kính": "prism prisms",
    "thủy tinh": "glass",
    "kính": "glass",
    "không khí": "air",
    "tốc độ": "speed",
    "đổi hướng": "direction bending",
    "khúc xạ": "refraction",
    "xiên": "angle",
    "giọt": "drop drops",
    "nước": "water",
    "bẻ cong": "bends bending",
    "cầu vồng": "rainbow",
    "màu": "color colors",
    "trắng": "white",
    "đen": "black",
    "đỏ": "red",
    "tím": "violet",
    "xanh lam": "blue",
    "xanh lá": "green",
    "vàng": "yellow",
    "xám": "gray grey",
    "sắc độ": "shade",
    "ô": "square squares",
    "tương phản": "contrast",
    "cùng": "same",
    "nền": "background",
    "điểm ảnh": "pixel pixels",
    "màn hình": "screen",
    "bước sóng": "wavelength",
    "sóng": "wave waves",
    "dài hơn": "longer",
    "ngắn hơn": "shorter",
    "khoảng cách": "distance",
    "đỉnh": "peak peaks",
    "kề nhau": "neighboring",
    "hồng ngoại": "infrared",
    "tử ngoại": "ultraviolet",
    "máy ảnh": "camera",
    "nhiệt": "thermal",
    "phát hiện": "detect",
    "ấm": "warm",
    "vật": "object objects",
    "mắt": "eyes",
    "ong": "bees",
    "hoa văn": "patterns",
    "hoa": "flowers",
    "người": "human",
    "tháng": "month months",
    "doanh thu": "sales revenue",
    "lợi nhuận": "profit",
    "chi phí": "costs expenses",
    "giá": "price",
    "mỗi": "per",
    "giỏ": "basket baskets",
    "bán": "sold sales",
    "người bán": "vendor",
    "quầy": "stall",
    "thuê": "rent",
    "bảng": "table",
    "tăng": "increase more",
    "giảm": "decrease",
    "phần trăm": "percent",
    "tổng": "total",
    "trung bình": "average",
    "usd": "dollars usd",
    "đô la": "dollars",
    "thay đổi": "change changes",
    "độ bao phủ": "recall",
    "thu hồi": "recall",
    "độ chính xác": "precision",
    "an toàn": "safety",
    "tài liệu": "document",
    "kết quả": "result results",
    "dữ liệu": "data",
    "truy xuất": "retrieval",
    "hệ thống": "system",
    "độ phân giải": "resolution",
    "chiết suất": "refractive index",
    "hình": "figure",
    "biểu đồ": "chart",
}
MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
]
VOCAB.update({f"tháng {i}": month for i, month in enumerate(MONTHS, 1)})
LEXICON = {fold(k): v.split() for k, v in VOCAB.items()}
TOKEN = re.compile(r"[-+−]?\d+(?:[.,]\d+)*%?|[^\W_]+(?:@\d+)?")


def tokens(text: str) -> list[str]:
    return TOKEN.findall(unicodedata.normalize("NFC", re.sub(r"-\r?\n", "", text)).lower())[:256]


def direct_terms(words: list[str]) -> list[str]:
    # A month number is part of a lexical unit. Do not let it vote again as
    # a standalone quantity or a figure/page number in the fused search.
    return [
        word
        for i, word in enumerate(words)
        if not (i and word.isdecimal() and fold(words[i - 1] + " " + word) in LEXICON)
    ]


def expand(words: list[str], *, preserve_accents: bool = False) -> list[str]:
    terms = []
    i = 0
    while i < len(words):
        for n in range(min(4, len(words) - i), 0, -1):
            phrase = " ".join(words[i : i + n])
            key = fold(phrase)
            # An explicit diacritic is stronger evidence than an accentless match.
            # Single accentless words are often also English; expand phrases or
            # exact Vietnamese vocabulary entries on the RC2 path.
            if preserve_accents and (phrase != key or n == 1):
                matches = VOCAB.get(phrase, "").split()
            else:
                matches = LEXICON.get(key, [])
            if matches:
                terms.extend(matches)
                i += n
                break
        else:
            if words[i].isascii() and (len(words[i]) > 2 or any(c.isdigit() for c in words[i])):
                terms.append(words[i])
            i += 1
    return list(dict.fromkeys(terms))[:64]


Hit = dict[str, Any]


def position(hit: Hit) -> tuple[Any, ...]:
    first = hit["spans"][0]
    return (
        hit["document_version_id"],
        hit["page_number"],
        first["block_id"],
        first["source_sentence_id"] or "",
    )


def fuse(branches: list[list[Hit]], limit: int) -> list[Hit]:
    scores: dict[tuple[Any, ...], float] = {}
    items: dict[tuple[Any, ...], Hit] = {}
    for branch in branches:
        seen = set()
        for rank, hit in enumerate(branch[:20], 1):
            key = position(hit)
            if key not in seen:
                scores[key] = scores.get(key, 0) + 1 / (60 + rank)
                items.setdefault(key, hit)
                seen.add(key)
    order = sorted(scores, key=lambda k: (-scores[k], items[k]["order"], k))
    return [dict(items[k], rank=i) for i, k in enumerate(order[:limit], 1)]
