"""Write human-readable private reports from verified DEV checkpoints, without any model call."""

import argparse
import json
from pathlib import Path
from typing import Any

from scripts.chat_eval import read
from scripts.chat_grade_v5 import P
from scripts.chat_report_v5 import compute
from scripts.chat_score_v4 import summarize
from scripts.chat_v5 import DIR, directory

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
    rows = [r for r in data["cases"] if r["scored"]]
    report = folder / f"DEV-detail-{len(rows)}.md"
    lines = [
        f"# DEV · {len(rows)} / {data['count']} ca đã chấm",
        f"Đạt nội dung {data['semantic_pass']}. Đạt đồng thời các tiêu chí {data['combined_pass']}. Cần người duyệt {len(data['review_ids'])}.",
        f"Bộ đề {data['dataset']} · {data['rubric']} · {P['model']} · {P['reasoning']} · {data['as_of']}",
        "Các câu trả lời bên dưới là dữ liệu đánh giá. Chỉ kết quả toàn bộ 300 ca mới được xét nghiệm thu. Bộ thi cuối vẫn khóa.",
    ]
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
        "Mỗi hội thoại chỉ được tính một lần. Các chỉ số dưới đây chỉ dùng những ca đã được chấm mù. Kiểm tra kỹ thuật và kết quả toàn bộ 300 ca được ghi riêng. Không ngoại suy từ lô đang chấm. Cờ cần duyệt không được tự động tính đạt.",
        f"Đã ghi nhận {data['rendered']}/{data['expected_render']} khối tương tác trên trình duyệt cho toàn bộ tập.",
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
            obs = turn.get("observed", {})
            if turn.get("ranked"):
                lines += ["**Nguồn truy xuất theo thứ tự**", quote(turn["ranked"])]
            if obs.get("sent_sources"):
                lines += ["**Đoạn đưa vào mô hình**", quote(obs["sent_sources"])]
            lines += [
                "**Định tuyến, đề xuất và tham số**",
                quote(
                    dict(
                        route=obs.get("route"),
                        action=obs.get("action"),
                        arguments=obs.get("arguments"),
                        offered=turn.get("offered"),
                    )
                ),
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
    if report.exists():
        raise FileExistsError(report)
    with report.open("x", encoding="utf8") as f:
        f.write("\n\n".join(lines) + "\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    args = parser.parse_args()
    print(export(args.dev))
