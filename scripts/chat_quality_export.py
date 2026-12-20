"""Write human-readable private reports from verified DEV checkpoints, without any model call."""

import argparse
import json
from pathlib import Path
from typing import Any

from scripts.chat_eval import read
from scripts.chat_judge_v4 import P, directory
from scripts.chat_report_v4 import compute
from scripts.chat_score_v4 import summarize
from scripts.chat_v4 import DIR, digest

Row = dict[str, Any]


def quote(item: Any) -> str:
    text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False, indent=2)
    return "\n".join("    " + line for line in text.splitlines())


def results(folder: Path, summary: Row) -> Row:
    rows = {}
    for i in range(summary["judged"] // P["batch"]):
        rows.update(read(folder / P["version"] / f"batch-{i:03d}.json")["results"])
    if set(rows) != {r["id"] for r in summary["cases"] if r["scored"]}:
        raise ValueError("Score coverage mismatch")
    return rows


def export(name: str) -> Path:
    folder = directory(name)
    data = compute(name)
    grades = results(folder, data)
    paired = read(folder / "plan.json").get("baseline")
    rows = [r for r in data["cases"] if r["scored"]]
    report = folder / f"DEV-detail-{len(rows)}.md"
    lines = [
        f"# DEV · {len(rows)} / {data['count']} ca đã chấm",
        f"Đạt nội dung {data['semantic_pass']}. Đạt đồng thời các tiêu chí {data['combined_pass']}. Cần người duyệt {len(data['review_ids'])}.",
        f"Bộ đề {data['dataset']} · {data['rubric']} · {P['model']} · {P['reasoning']} · {data['as_of']}",
        "Các câu trả lời bên dưới là dữ liệu đánh giá. Chỉ kết quả toàn bộ 300 ca mới được xét nghiệm thu. Bộ thi cuối vẫn khóa.",
    ]
    if paired:
        lines.append("Mẫu chấm lại thuộc vòng thử PDF. Không cộng vào số ca độc lập.")
    totals = summarize(rows)
    lines += [
        "## Chỉ số trên các ca đã chấm",
        "| Chỉ số | Tử số | Mẫu số | Tỷ lệ |\n|---|---:|---:|---:|\n"
        + "\n".join(
            f"| {key} | {n:g} | {d} | {n / d:.1%} |" for key, (n, d) in sorted(totals["metrics"].items())
        ),
    ]
    if data["summary"]:
        lines += ["## Điều kiện chưa đạt", quote(data["summary"]["blockers"])]
    lines += [
        "## Điểm cần kiểm tra",
        "Tỷ lệ từ chối sai và bịa thông tin càng thấp càng tốt. Đối với v4, đầu vào ban đầu của trọng tài chỉ có khối giao diện ở lượt đầu và chưa gắn riêng từng trích dẫn với từng đoạn văn. Một số câu trả lời đúng về thiếu dữ liệu vẫn trượt tiêu chí nguồn. Điểm được giữ nguyên.",
        "## Từng hội thoại",
    ]
    for n, row in enumerate(rows, 1):
        k = row["id"]
        case = read(DIR / k / "input.json")
        truth = read(DIR / k / "oracle.json")
        record = read(folder / (k + ".json"))
        judge = grades[k]
        label = "Đạt" if row["pass"] else "Chưa đạt"
        if row["review"]:
            label += " · Cần duyệt"
        lines += [
            f"### {n:03d} · Nhóm {row['group']} · {k[:8]} · {judge['score']}/10 · {label}",
            "**Đích đánh giá trước khi chạy**",
            quote(
                {x: truth[x] for x in ("behavior", "facts", "alternatives", "fail_if", "rubric", "evidence")}
            ),
        ]
        for j, q in enumerate(case["turns"]):
            turn = record["turns"][j] if j < len(record["turns"]) else {}
            lines += [
                f"**Lượt {j + 1}**",
                quote(q),
                "**Phản hồi thực tế**",
                quote(turn.get("reply") or "(Trống)"),
            ]
            if turn.get("refs"):
                lines += ["**Trích dẫn mở lại**", quote(turn["refs"])]
            if turn.get("render_blocks"):
                lines += ["**Khối đã thu thập**", quote(turn["render_blocks"])]
        if "tools" in case or case["group"] in (7, 10):
            lines += ["**Thao tác đã quan sát**", quote(record.get("behavior", {}))]
        lines += [
            "**Lý do chấm**",
            quote(judge["reason"]),
            "**Chi tiết**",
            quote(
                dict(
                    judge={
                        item: judge[item]
                        for item in (
                            "correctness",
                            "relevance",
                            "faithfulness",
                            "instruction_following",
                            "context_understanding",
                            "helpfulness",
                            "false_refusal",
                            "hallucination",
                            "evidence",
                            "errors",
                        )
                    },
                    checks=row["checks"],
                )
            ),
        ]
    with report.open("x", encoding="utf8") as f:
        f.write("\n\n".join(lines) + "\n")
    return report


def comparison(name: str) -> Path:
    new = directory(name)
    plan = read(new / "plan.json")
    old = directory(plan["baseline"])
    data = read(new / "paired.json")
    if [x["id"] for x in data] != plan["ids"] or len(data) != 60:
        raise ValueError("Expected every item in the trial")
    report = new / "DEV-PDF-60.md"
    lines = [
        "# So sánh cùng 60 câu hỏi DEV về PDF",
        "Cả hai vòng đều dùng Luna với đề và đáp án v4 đã đóng băng. Đây là kiểm tra riêng về số liệu, đơn vị và nguồn. Điểm ngữ nghĩa nằm ở báo cáo chấm mù. Không dùng những con số dưới đây để công nhận toàn bộ ứng viên.",
        "## Kết quả theo chỉ tiêu",
    ]
    table = ["| Chỉ tiêu | Trước | Sau | Cải thiện | Giảm |", "|---|---:|---:|---:|---:|"]
    for m, title in (
        ("pair", "Có cả hai trích đoạn, đúng trang và tài liệu"),
        ("delta", "Chênh lệch đúng giá trị, đơn vị và nguồn"),
        ("abstain", "Chuyển sang nhánh thiếu bằng chứng, không có trích dẫn"),
    ):
        values = [(x["before"][m], x["after"][m]) for x in data if m in x["before"]]
        n = len(values)
        table.append(
            f"| {title} | {sum(a for a, b in values)}/{n} | {sum(b for a, b in values)}/{n} | {sum(not a and b for a, b in values)} | {sum(a and not b for a, b in values)} |"
        )
    lines += [
        "\n".join(table),
        "Chỉ tiêu đầu áp dụng cho 46 câu có đủ dữ kiện. Chỉ tiêu thứ hai áp dụng cho 21 câu nhóm 5 có yêu cầu về chênh lệch và giá trị tham chiếu trong đáp án. Dòng cuối ghi nhận cách xử lý 14 câu thiếu thông tin. Câu có thể nêu số liệu rồi từ chối suy luận nguyên nhân, cần đọc nội dung để kết luận.",
        "## Từng câu hỏi",
    ]
    for i, row in enumerate(data, 1):
        k = row["id"]
        if digest(old / (k + ".json")) != plan["baseline_hashes"][k]:
            raise ValueError("Baseline mismatch")
        o = read(DIR / k / "oracle.json")
        lines += [
            f"### {i:02d} · {k[:8]}",
            quote(read(DIR / k / "input.json")["turns"][0]),
            "**Mục tiêu và dữ kiện đã đóng băng**",
            quote([o["behavior"], *o["facts"]]),
        ]
        for side, folder, title in (("before", old, "Trước"), ("after", new, "Sau")):
            record = read(folder / (k + ".json"))
            t = record["turns"][0] if record["turns"] else {}
            lines += [
                f"**{title}**",
                quote(t.get("reply", "(Trống)")),
                quote({"checks": row[side], "refs": t.get("refs", [])}),
            ]
    with report.open("x", encoding="utf8") as f:
        f.write("\n\n".join(lines) + "\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    parser.add_argument("--paired", action="store_true")
    args = parser.parse_args()
    print(comparison(args.dev) if args.paired else export(args.dev))
