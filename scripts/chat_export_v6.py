"""Export graded conversations and compare only unchanged DEV cases with the baseline."""

import argparse
import json
from pathlib import Path
from typing import Any

from scripts.chat_benchmark import P, batches, plan_for, report
from scripts.chat_dev6 import AMENDED, DIR
from scripts.chat_eval import read
from scripts.chat_export_v5 import quote
from scripts.chat_judge_v4 import exclusive
from scripts.chat_report_v5 import compute

Row = dict[str, Any]
BASELINE = "online-bac32d0bb828466d9287fdc3a98654a8"


def paired(current: Row) -> Row:
    old = {r["id"]: r for r in compute(BASELINE)["cases"] if r["scored"]}
    pairs = [
        (old[r["id"]], r)
        for r in current["cases"]
        if r["scored"] and r["id"] in old and r["id"] not in AMENDED
    ]
    return dict(
        compared=len(pairs),
        before=sum(a["pass"] for a, _ in pairs),
        after=sum(b["pass"] for _, b in pairs),
        semantic_before=sum(a["checks"]["semantic"] for a, _ in pairs),
        semantic_after=sum(b["checks"]["semantic"] for _, b in pairs),
        groups={
            group: {
                "compared": sum(b["group"] == group for _, b in pairs),
                "before": sum(a["group"] == group and a["pass"] for a, _ in pairs),
                "after": sum(b["group"] == group and b["pass"] for _, b in pairs),
            }
            for group in range(1, 11)
        },
        gains=[b["id"] for a, b in pairs if b["pass"] and not a["pass"]],
        losses=[b["id"] for a, b in pairs if a["pass"] and not b["pass"]],
    )


def format_case(folder: Path, row: Row, grade: Row) -> list[str]:
    key = row["id"]
    case = read(DIR / key / "input.json")
    truth = read(DIR / key / "oracle.json")
    answer = read(folder / (key + ".json"))
    status = "Đạt" if row["pass"] else "Chưa đạt"
    if row["review"]:
        status += " · Cần duyệt"
    lines = [
        f"### Nhóm {row['group']} · {key[:8]} · {row['score']}/10 · {status}",
        "**Kỳ vọng đã khóa trước suy luận**",
        quote({k: truth[k] for k in ("behavior", "facts", "alternatives", "rubric", "fail_if")}),
    ]
    for n, query in enumerate(case["turns"]):
        turn = answer["turns"][n] if n < len(answer["turns"]) else {}
        trace = turn.get("observed", {})
        lines.extend(
            [
                f"**Câu hỏi lượt {n + 1}**",
                quote(query),
                "**Phản hồi thực tế**",
                quote(turn.get("reply") or "(Trống)"),
                "**Truy xuất và các đoạn được gửi vào mô hình**",
                quote({"retrieved": turn.get("ranked"), "selected": trace.get("sent_sources")}),
                "**Định tuyến, đề xuất và trích dẫn**",
                quote(
                    {
                        "route": trace.get("route"),
                        "action": trace.get("action"),
                        "arguments": trace.get("arguments"),
                        "citations": turn.get("refs"),
                    }
                ),
            ]
        )
    if case["actions"][-1] != "turn":
        lines.extend(["**Hành vi quan sát được**", quote(answer.get("behavior", {}))])
    lines.extend(
        [
            "**Lý do chấm và kiểm tra thực thi**",
            quote({k: v for k, v in grade.items() if k != "id"}),
            quote(row["checks"]),
        ]
    )
    return lines


def export(name: str) -> Path:
    folder, plan, _ = plan_for(name)
    current = report(name, 0)
    grades, _ = batches(folder, plan["ids"], 0)
    if not grades:
        raise ValueError("No semantic batches graded yet")
    compare = paired(current)
    destination = folder / f"DEV-detail-{current['judged']}.md"
    summary = current["summary"] or current["partial"]
    lines = [
        f"# DEV · {current['judged']}/{current['count']} ca đã chấm",
        f"Đạt ngữ nghĩa {current['semantic']}/{current['judged']}. "
        f"Đạt đầy đủ {current['combined']}/{current['judged']}. "
        f"Cần duyệt {len(current['review'])} ca.",
        f"{current['dataset']} · {P['version']} · {P['model']} · {P['reasoning']} · {current['as_of']}",
        f"Đối chiếu trên {compare['compared']} ca có đề và đáp án giữ nguyên. "
        f"Bản trước đạt {compare['before']} ca, bản này đạt {compare['after']} ca. "
        f"Có {len(compare['gains'])} ca tiến bộ và {len(compare['losses'])} ca giảm.",
        f"Đạt ngữ nghĩa trên cùng các ca là {compare['semantic_before']} ở bản trước "
        f"và {compare['semantic_after']} ở bản này. Bản mới kiểm thêm phản hồi sau thao tác.",
        "## Thay đổi theo nhóm trên các ca giữ nguyên",
        "| Nhóm | Đã so sánh | Bản trước đạt | Bản này đạt |\n| ---: | ---: | ---: | ---: |\n"
        + "\n".join(
            f"| {g} | {counts['compared']} | {counts['before']} | {counts['after']} |"
            for g, counts in compare["groups"].items()
        ),
        "## Chỉ số trên các ca đã chấm",
        "| Chỉ số | Tử số | Mẫu số | Tỷ lệ |\n| --- | ---: | ---: | ---: |\n"
        + "\n".join(
            f"| {metric} | {n:g} | {d} | {n / d:.1%} |"
            for metric, (n, d) in sorted(summary["metrics"].items())
        ),
    ]
    if current["summary"]:
        lines.extend(["## Điều kiện còn vướng", quote(summary["blockers"])])
    lines.append("## Câu hỏi, phản hồi và điểm từng ca")
    for row in current["cases"]:
        if row["scored"]:
            lines.extend(format_case(folder, row, grades[row["id"]]))
    with destination.open("x", encoding="utf8") as file:
        file.write("\n\n".join(lines) + "\n")
    print(json.dumps({k: v for k, v in compare.items() if k not in ("gains", "losses")}))
    return destination


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    args = parser.parse_args()
    with exclusive():
        print(export(args.dev))
