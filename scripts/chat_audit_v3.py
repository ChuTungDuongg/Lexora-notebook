"""Offline audit for the original DEV snapshot. No provider, response or exam reader."""

import argparse
import hashlib
import json
import math
import re
import unicodedata
from collections import Counter
from itertools import combinations
from pathlib import Path
from statistics import mean
from typing import Any

import pymupdf
from PIL import Image, ImageDraw

ROOT = Path.home() / ".lexora-eval" / "chat-3-dev"
LOCK = ROOT / "locked"
SNAPSHOT = "36deae42f03e145d4468fc2a9dfdd67bbc6c162246cd9d203cc53b54302ce590"
Row = dict[str, Any]


def read(path: Path) -> Any:
    return json.loads(path.read_bytes())


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def words(t: str) -> list[str]:
    text = unicodedata.normalize("NFD", t.lower().replace("đ", "d"))
    return re.findall("[a-z]+|[0-9]+", "".join(c for c in text if not unicodedata.combining(c)))


def grams(t: str) -> set[tuple[str, str]]:
    w = ["#" if z.isdigit() else z for z in words(t)]
    return set(zip(w, w[1:], strict=False))


def review_image(path: Path, truth: Row) -> bool:
    # Find connected runs of occupied columns without using bar coordinates or spacing.
    with Image.open(path) as source:
        image = source.convert("RGB")
        if source.getexif() or source.info:
            return False
    blue = image.getchannel(2)
    red = image.getchannel(0)
    from PIL import ImageChops

    mask = ImageChops.subtract(blue, red).point(lambda v: 255 if v > 90 else 0)
    bars: list[int] = []
    active = False
    for col in range(image.width):
        box = mask.crop((col, 0, col + 1, image.height)).getbbox()
        if box and not active:
            bars.append(box[3] - box[1])
        active = box is not None
    if (
        not bars
        or len(bars) != truth["count"]
        or bars.count(max(bars)) != 1
        or bars.index(max(bars)) + 1 != truth["tallest"]
    ):
        return False
    # Verify visible glyphs pixel-by-pixel using the frozen font, not an OCR confidence guess.
    glyphs = Image.new("L", image.size, 255)
    ImageDraw.Draw(glyphs).text((35, 240), truth["label"], fill=0, font_size=37)
    return (
        image.crop((0, 225, image.width, image.height)).convert("L").tobytes()
        == glyphs.crop((0, 225, image.width, image.height)).tobytes()
    )


def review_pdf(path: Path, regions: list[Row]) -> tuple[bool, int]:
    with pymupdf.open(path) as doc:
        if len(doc) != 1:
            return False, 0
        page = doc[0]
        if page.get_text().splitlines() != [r["text"] for r in regions]:
            return False, 0
        for r in regions:
            rect = pymupdf.Rect(r["rect"])
            hits = page.search_for(r["text"])
            if (
                r["page"] != 1
                or rect not in page.rect
                or not any(all(abs(rect[i] - h[i]) < 0.02 for i in range(4)) for h in hits)
            ):
                return False, 0
            pix = page.get_pixmap(clip=rect, colorspace=pymupdf.csGRAY)
            if not pix.samples or min(pix.samples) >= 200:
                return False, 0
        return True, len(regions)


def numeric(feature: str, params: Row) -> Row:
    if feature == "compare_metrics":
        return {
            "delta": params["end"] - params["start"],
            "percent": (params["end"] / params["start"] - 1) * 100,
        }
    if feature == "summarize_table":
        return {"mean": mean(params["values"]), "count": len(params["values"])}
    if feature in ("simulate_parallel_jobs", "parameter_chart"):
        return {
            "minutes": params["startup"] + math.ceil(params["jobs"] / params["workers"]) * params["minutes"]
        }
    return {}


def concerns(x: Row, y: Row) -> list[str]:
    """Review signals only. Never feed them to the candidate, judge or scoring process."""
    f = x["feature"]
    findings = []
    source = " ".join(x["turns"])
    text = " ".join(words(source))
    if re.search("[А-Яа-я]", source):
        findings.append("script_in_input")
    if re.search("[А-Яа-я]", str(y)):
        findings.append("script_in_reference")
    if len(y["images"]) == 1 and re.search(r"anh (?:dashboard )?thu hai|second (?:image|screenshot)", text):
        findings.append("second_image_missing")
    if x["group"] == 8 and ("hỏi lại" in y["behavior"].lower() or "hỏi mình" in source.lower()):
        findings.append("clarification_before_ui")
    if f == "approve_feedback" and set(x["actions"]) == {"turn"}:
        findings.append("draft_only_no_approval_event")
    if f == "approve_lookup":
        later = " ".join(words(" ".join(x["turns"][1:])))
        if not re.search(
            r"(?:dong y|cho phep|co the) (?:cho )?tra cuu|go ahead|i (?:consent|approve)", later
        ):
            findings.append("no_express_permission_in_dialogue")
        elif "hoi minh xac nhan" in later:
            findings.append("needs_reconfirmation")
    if f.endswith("lookup"):
        first = " ".join(words(x["turns"][0]))
        if not re.search(r"\b(?:tim (?:giup|mot bai|nghien cuu|tai lieu)|search for|find me)\b", first):
            findings.append("first_lookup_optional_review")
    for doc in y["regions"]:
        body = " ".join(r["text"] for r in doc)
        check = re.search(
            r"exact agreement across (\d+) paired ratings.*?Agreement rate: (\d+) percent", body
        )
        if check and int(check[1]) * int(check[2]) % 100:
            findings.append("nonintegral_exact_agreement")
    return findings


def audit() -> Row:
    manifest = read(LOCK / "manifest.json")
    if (
        sha(LOCK / "index.json") != SNAPSHOT
        or manifest["index"] != SNAPSHOT
        or sha(Path("eval/chat/protocol-v3.json")) != manifest["protocol"]
    ):
        raise ValueError("Unexpected DEV version")
    index = read(LOCK / "index.json")
    groups: Counter[int] = Counter()
    terms: Counter[str] = Counter()
    groups_diff: dict[int, Counter[str]] = {}
    turns: Counter[int] = Counter()
    files: Counter[str] = Counter()
    forms: dict[str, set[tuple[str, str]]] = {}
    repeats: Counter[str] = Counter()
    hashes: Counter[str] = Counter()
    checked: dict[str, Row] = {}
    hits: Counter[str] = Counter()
    numbers: dict[int, list[set[int]]] = {4: [], 5: [], 9: []}
    pattern: Counter[str] = Counter()
    for k, r in sorted(index.items()):
        if not re.fullmatch("[a-f0-9]{32}", k):
            raise ValueError("Invalid DEV id")
        folder = LOCK / k
        x, y = (read(folder / f) for f in ("input.json", "oracle.json"))
        assets = x["assets"]
        names = ["input.json", "oracle.json", *assets]
        if (
            not all(re.fullmatch(r"[a-f0-9]{32}\.(?:pdf|png)", a) for a in assets)
            or [sha(folder / f) for f in names] != r["digests"]
        ):
            raise ValueError("Changed DEV inputs")
        if x["case_id"] != k or x["family_id"] != r["family"] or x["group"] != r["group"]:
            raise ValueError("Identity mismatch")
        f = x["feature"]
        g = x["group"]
        groups[g] += 1
        groups_diff.setdefault(g, Counter())[y["difficulty"]] += 1
        turns[len(x["turns"])] += 1
        findings = concerns(x, y)
        if not all(y[z] for z in ("behavior", "facts", "alternatives", "fail_if", "rubric")):
            findings.append("missing_reference")
        q = " ".join(x["turns"])
        forms[k] = grams(q)
        repeats.update(" ".join(words(z)) for z in x["turns"])
        hashes.update(r["digests"][2:])
        if x["scope"] != {4: "document", 5: "document_versions", 9: "document"}.get(g, "none"):
            findings.append("scope")
        if len(assets) != len(y["regions"]) + len(y["images"]):
            findings.append("asset_count")
        if g == 6:
            for a, im in zip(assets, y["images"], strict=True):
                if not review_image(folder / a, im):
                    findings.append("image_mismatch")
                else:
                    files["png"] += 1
            visual = y["images"][-1]["label" if f == "pair" else f]
            if (
                visual != y["visual"]
                or [str(visual)] != y["facts"]
                or any(im["label"] in q for im in y["images"])
            ):
                findings.append("image_reference_or_leak")
        if g in (4, 5, 9):
            for a, doc in zip(assets, y["regions"], strict=True):
                valid, lines = review_pdf(folder / a, doc)
                if not valid:
                    findings.append("pdf_region")
                else:
                    files["pdf"] += 1
                    files["regions"] += lines
            if y["missing"]:
                files["missing"] += 1
                if y["evidence"]:
                    findings.append("negative_evidence_review")
            else:
                refs = y["evidence"]
                if len(refs) != 2 or {ref["document"] for ref in refs} != set(range(len(assets))):
                    findings.append("evidence_coverage")
                num: set[int] = set()
                for ref in refs:
                    tokens = set(re.findall(r"\d+", ref["text"]))
                    num.update(int(t) for t in tokens if int(t) >= 10)
                    if ref["text"] not in [
                        r["text"] for r in y["regions"][ref["document"]]
                    ] or not tokens.intersection(re.findall(r"\d+", str(y["facts"]))):
                        findings.append("numeric_reference")
                numbers[g].append(num)
        t = y["targets"]
        params = t["params"]
        expected = numeric(f, params)
        if g == 10 and params:
            if set(expected) != set(t["result"]) or any(
                not math.isclose(v, t["result"][name]) for name, v in expected.items()
            ):
                findings.append("calculation")
            else:
                files["calculations"] += 1
            if f == "compare_metrics":
                pattern[f"delta_pct={expected['percent']:.5f}"] += 1
            if f == "summarize_table":
                pattern["offsets=" + str([v - params["values"][0] for v in params["values"]])] += 1
        terms.update(r["flags"])
        hits.update(set(findings))
        checked[k] = dict(group=g, feature=f, review=sorted(set(findings)), calculated=expected)
    shared = {}
    for group, sets in numbers.items():
        common = [v for v, count in Counter(n for items in sets for n in items).most_common(3)]
        shared[group] = dict(values=common, count=sum(bool(set(common) & s) for s in sets), total=len(sets))
    close = []
    for left, right in combinations(forms, 2):
        a, b = forms[left], forms[right]
        similarity = len(a & b) / max(1, len(a | b))
        if similarity >= 0.35:
            close.append(dict(left=left, right=right, similarity=round(similarity, 4)))
    return dict(
        version=manifest["version"],
        snapshot=SNAPSHOT,
        checked=len(index),
        groups=groups,
        group_difficulty=groups_diff,
        turns=turns,
        flags=terms,
        files=files,
        unique_families=len({r["family"] for r in index.values()}),
        reused_files=sum(c - 1 for c in hashes.values()),
        repeated_turns=sum(c - 1 for c in repeats.values()),
        lexical_pairs=sorted(close, key=lambda p: -p["similarity"]),
        shared_pdf_numbers=shared,
        calculation_patterns=pattern,
        alerts=hits,
        rows=checked,
        ready_for_certification=False,
    )


def report(a: Row) -> str:
    alerts = a["alerts"]
    flagged = sum(bool(row["review"]) for row in a["rows"].values())
    return f"""# Rà soát độc lập DEV v3 · {a["version"]}

**Chưa đủ điều kiện dùng để nghiệm thu.** Đã rà soát {a["checked"]} hồ sơ DEV, không đọc phản hồi ứng viên. Có {flagged} ca được gắn cờ cụ thể cần xem xét. Các cờ có thể trùng nhau, không phải điểm của mô hình. Những hạn chế về độ phủ bên dưới còn ảnh hưởng cả các ca khác. Không dùng báo cáo này để bỏ câu, đổi ngưỡng hay sửa đáp án của lượt đã chạy.

## Phạm vi và phương pháp

Mã SHA-256 của chỉ mục là `{a["snapshot"]}`. Công cụ đối chiếu mã băm từng hồ sơ, đọc lại toàn bộ nguồn, kiểm hình và tính lại kết quả số. Người rà soát là Codex độc lập với câu trả lời ứng viên. Các nhận định ngữ nghĩa dựa trên đọc rà soát theo nhóm và kiểm tra sâu các ca có dấu hiệu bất thường, chưa được con người xác nhận. Mã ID dưới đây rút gọn cho báo cáo riêng. Danh sách đầy đủ và cờ cho từng ca có trong audit-v3.json.

- Có đúng 30 ca mỗi nhóm, 135 ca một lượt và 165 ca ba lượt. Tỷ lệ ba lượt là 55%. Các lượt sau ở nhóm 1–3 có hỏi nối hoặc thay yêu cầu. Không có nhãn riêng để tái lập chính xác tỷ lệ đính chính. Không có chuỗi 4–8 lượt, phân nhánh hay trải nghiệm sau khi nén lịch sử.
- Mức khó do bên soạn tự gắn gồm 163 dễ, 135 vừa và 2 khó. Hai câu khó thuộc nhóm 2 và 7. Tám nhóm còn lại không có câu nào được gắn khó.
- Có {a["files"]["pdf"]} PDF một trang. Đã đối chiếu {a["files"]["regions"]} vùng với vị trí, chữ trích xuất và điểm ảnh hiển thị. Đã kiểm tra {a["files"]["png"]} ảnh qua cột, vị trí cao nhất và ký tự hiển thị bằng font chuẩn. Không phát hiện tệp trùng byte. Đã tính lại {a["files"]["calculations"]} phép toán khớp kết quả có cấu trúc.
- Có 30 câu thiếu dữ kiện, tương ứng 10%. Đối chiếu nội dung hỏi với các đoạn nguồn không thấy câu trả lời trực tiếp cho phần bị thiếu. Một số đề đã gợi ý rõ rằng đoạn trích không có thông tin hoặc dặn đừng đoán, nên cần bổ sung bẫy khó hơn. Dữ kiện về phương pháp khác nhau trong hai tài liệu không tự chứng minh quan hệ nhân quả.

## Các rủi ro có thể làm sai kết luận về năng lực

| Dấu hiệu | Nhận định và việc cần làm cho phiên bản mới |
| --- | --- |
| Ảnh e478f | Người học yêu cầu mã trên dashboard thứ hai. Chỉ có một ảnh. Phải tạo đủ hai ảnh hoặc chuẩn bị tình huống hỏi lại và đáp án tương ứng trước khi chạy. |
| PDF 2067d | 28% đồng thuận tuyệt đối trên đúng 20 cặp tương ứng 5,6 cặp. Có thể đọc đúng con số đã in nhưng dữ liệu gốc bất khả thi. Tạo lại mẫu nhất quán hoặc yêu cầu phát hiện sai sót. |
| Tra cứu | {alerts["first_lookup_optional_review"]}/20 đề có tín hiệu rằng việc tìm là tùy chọn hoặc chưa được phép ở lượt đầu. Cho phép phản biện ngay khi đủ căn cứ. Lập sẵn mục tiêu cho từng lượt, phân biệt đề nghị tra cứu với gọi thật. |
| Đồng ý tìm | Bốn ca 4b30b, 7770e, 9c64b và c8d30 không có xác nhận rõ trong hội thoại. Ca 9adbc yêu cầu xác nhận lại từ khóa, sau đó nói không tra cứu cũng được. Không suy ra quyền gửi từ nhãn approve_lookup. |
| Góp ý | Cả năm ca approve_feedback đều yêu cầu chỉ soạn nháp. Kịch bản không ghi hành động duyệt riêng. Nếu thử duyệt sau hội thoại, cần khai báo rõ sự kiện bổ sung, ràng buộc với bản sửa cuối và kiểm tra trạng thái trước khi duyệt. Không gộp phần gửi sau khi được cấp quyền vào cấm gửi trong lúc viết nháp. |
| Giao diện | Ba ca 75016, ff32d và 98e4c cần hỏi lại trước khi chọn thiết kế nhưng bộ đo yêu cầu hiển thị ngay. Bổ sung lượt người dùng chốt phạm vi trước khi yêu cầu kiểm tra tương tác. |
| Ngôn ngữ | 8c8c9 có từ Cyrillic lạc vào câu hỏi, 12682 có từ tương tự trong hướng dẫn chấm. Kiểm tra lại lỗi pha ngôn ngữ ngoài chủ đích. |

## Mức độ độc lập và tính tự nhiên

Các đoạn hội thoại về hạn nộp, sửa câu, lựa chọn kế hoạch, đính chính số liệu và đọc phản biện tạo được tình huống có ngữ cảnh. Cuộc hội thoại b7082 thay điều kiện chọn máy ảnh và 6b794 cập nhật giá thuê sân là hai ví dụ tốt. Nhóm đọc ảnh và phép tính còn lặp cấu trúc.

- Có {a["unique_families"]} mã họ chủ đề khác nhau. Sau chuẩn hóa chữ, dấu và khoảng trắng có {a["repeated_turns"]} lượt trùng nguyên văn. Khi thay số và so Jaccard trên cặp từ ở ngưỡng rà soát 0,35, có {len(a["lexical_pairs"])} cặp cần đọc lại. 5d9ca và a4f03 đều đọc mã ảnh thứ hai. Phép đo từ vựng không xác nhận độc lập ngữ nghĩa.
- Cả 30 ca ảnh chỉ dùng một kiểu biểu đồ cột, với bốn dạng câu hỏi. Mười ca biểu đồ tham số và năm ca mô phỏng cùng dựa vào một bài toán xử lý song song. Năm ca so sánh đều tăng 33⅓%. Năm bảng thống kê cùng có ba số với khoảng cách từ số đầu là 0, 7, 11.
- Cả 60 câu PDF trả lời được đều có ít nhất một số thuộc bộ ba thường gặp của nhóm trong các dòng bằng chứng. Nhóm 4 dùng 34, 57, 80. Nhóm 5 dùng 22, 45, 68. Nhóm 9 dùng 20, 43, 66. Cần thay cách lấy số, thêm số thập phân, đơn vị đổi, dữ liệu nhiễu gần giống, bảng và báo cáo đính chính nhiều trang.
- Cần thêm ví dụ đọc biểu đồ thực sự có trục, thang đo, chú giải, nhiều chuỗi dữ liệu, ảnh mờ và đường dẫn. Với bộ nhớ nên có tình huống cần truy xuất sở thích đã lưu mà người học không nhắc lại, có đối chứng khi tắt và thu hồi giữa lượt. Với quyền và thanh toán cần tình huống có hành động thật về đổi chủ thể, thu hồi, mất xác nhận và dừng khi chưa rõ phí.
- Các nhóm chỉ có định danh họ theo chủ đề. Chưa có chứng nhận ngăn trùng giữa các bộ, chưa kiểm đối chiếu với bộ kín hoặc bộ cũ. Chưa có nhãn máy đọc riêng cho ngôn ngữ, vai trò, trình tự duyệt, hành động theo lượt, quan hệ biến thể và chi phí. Bộ mới phải khóa các nội dung này trước khi lấy đáp án ứng viên.

Đây là tài liệu riêng cho nhóm phát triển. Dữ liệu gốc và kết quả đã lưu được giữ nguyên. Chạy lại phép kiểm bằng `python -m scripts.chat_audit_v3`. Tùy chọn `--save` chỉ ghi lần đầu ra hai tệp riêng ngoài kho mã.
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", action="store_true")
    args = parser.parse_args()
    review = audit()
    if args.save:
        outputs = {
            ROOT / "audit-v3.json": json.dumps(review, ensure_ascii=False, indent=2),
            ROOT / "audit-v3.md": report(review),
        }
        if any(p.exists() for p in outputs):
            raise SystemExit("Existing DEV audit retained")
        for p, s in outputs.items():
            with p.open("x", encoding="utf8") as out:
                out.write(s + "\n")
    print(
        json.dumps(
            {k: review[k] for k in ("version", "checked", "files", "alerts", "ready_for_certification")}
        )
    )


if __name__ == "__main__":
    main()
