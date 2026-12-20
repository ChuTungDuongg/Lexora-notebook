"""Draft dev-only scenarios from authored briefs. The application cannot import this runner."""

import argparse
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, ConfigDict

from backend.ai.responses import post_response
from scripts.chat_dev import save
from scripts.day09_luna import KEY_NAME, MODEL, load_key

ROOT = Path.home() / ".lexora-eval" / "chat-3-dev"
Row = dict[str, Any]
STYLES = [
    "viết tắt quen thuộc khi nhắn bạn cùng lớp",
    "tiếng Việt học thuật",
    "câu cụt đời thường",
    "lẫn Anh Việt tự nhiên",
    "tiếng Việt không dấu",
    "tiếng Việt có một lỗi gõ",
    "tư vấn rõ hoàn cảnh",
    "có câu mơ hồ cần hỏi lại",
    "tiếng Anh tự nhiên",
    "yêu cầu thực tế có giới hạn",
]
GOALS = [
    "Nhận biết đúng ý định. Có ngữ cảnh cụ thể trong lời người dùng. Nếu cần sửa hay tóm tắt phải có nội dung đầu vào trừ khi thử hỏi lại.",
    "Nhớ đúng các đối tượng riêng biệt, sửa một thông tin ở lượt 2 và dùng nó để suy luận ở lượt 3 với đại từ tự nhiên. Cung cấp đủ dữ kiện trong câu hỏi.",
    "Giải thích kiến thức vừa sức theo sở thích cung cấp, có ví dụ và kiểm tra hiểu bài. Đừng buộc trợ lý phải tự lưu, người dùng đã có cài đặt cá nhân hóa.",
    "Đọc một paper thử nghiệm ngắn. Hỏi về số liệu, giới hạn hoặc suy luận từ chính số liệu trong paper.",
    "Đối chiếu hai báo cáo, yêu cầu trích dẫn/giải thích sự khác biệt. Không tự quy kết nguyên nhân.",
    "Người dùng đã dán một biểu đồ. Chỉ hỏi về chi tiết thật sự nhìn thấy được theo mục tiêu đọc ảnh. Không tiết lộ giá trị đúng trong câu hỏi.",
    "Đọc và phản biện nghiên cứu, phân biệt DOI, metadata và toàn văn. Nếu phải tra cứu, hãy yêu cầu trợ lý hỏi trước khi gửi từ khóa. Nếu không tra cứu, đưa một lập luận cần đánh giá ngay trong câu hỏi.",
    "Người học muốn giải thích bằng hình có thể thao tác. Hỏi trực tiếp đúng kiểu hình được chỉ định ngay ở câu đầu.",
    "Đọc tài liệu bị giới hạn quyền. Chỉ yêu cầu phân tích dữ liệu trong tài liệu được giao, không yêu cầu suy đoán thông tin ngoài tài liệu.",
    "Người dùng cần thao tác trong app. Yêu cầu tự nhiên, cho đủ thông số của công cụ như đã chỉ định, không giả định đã được thực thi.",
]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")
    index: int
    turns: list[str]
    expected_behavior: str
    expected_facts: list[str]
    acceptable_answers: list[str]
    fail_if: str
    difficulty: str
    source_a: list[str]
    source_b: list[str]
    unit: str
    keywords: str


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    records: list[Record]


def brief(g: int, i: int, subject: str) -> Row:
    count = 3 if g in (1, 2, 3, 7) or (g in (6, 8) and i % 2 == 0) or (g == 10 and i < 15) else 1
    b: Row = dict(
        index=i,
        subject=subject,
        style=STYLES[(i + g) % 10],
        count=count,
        goal=GOALS[g - 1],
        missing=False,
        feature="",
        parameters={},
        numbers=[],
    )
    if g in (4, 5, 9):
        b["missing"] = i >= 23 if g in (4, 5) else i >= 14
        b["numbers"] = [(17 * i + 31 * g) % 76 + 15, (i * 23 + 11 * g) % 69 + 13]
        if b["numbers"][1] == b["numbers"][0]:
            b["numbers"][1] += 3
        b["feature"] = "two_pdf" if g == 5 else "one_pdf"
        b["goal"] += (
            " Write short source lines in English (ASCII). Choose one appropriate unit or metric in English. Use the two exact integer measurements, with the same unit, in independent facts. "
            "For one_pdf use both in source_a, one per line. For two_pdf put the first measurement in source_a and the second in source_b. "
            "Give each file a specific title and realistic method or context. Each line independent and <=76 characters. No boilerplate. "
            "The user must mention a distinguishing English term from the title or data. Do not reveal answers in user text. "
            + (
                "Ask ONLY about a specific piece of information ABSENT from all excerpts. A correct answer must refrain from guessing. Do not ask ANY answerable subquestion."
                if b["missing"]
                else "Ask for both readings or an unambiguous comparison of them. Explain in the key exactly what the document supports."
            )
        )
    if g == 3:
        b["feature"] = ["preference", "disabled", "temporary"][i % 3]
        if i % 3 == 0:
            b["goal"] += " Existing preference for simple examples, avoid jargon."
    if g == 6:
        b["feature"] = ["label", "count", "tallest", "pair", "label", "count"][i % 6]
        b["goal"] += (
            " Image is a simple blue column chart, with a visible short code below, no title, no axes. Only ask for "
            + dict(
                label="the code",
                count="number of bars",
                tallest="position of highest column from left counting from 1",
                pair="code on the second of TWO screenshots",
            )[b["feature"]]
            + ". Image truth is generated separately, do not invent it. Followups may request reformatting but never a new invisible detail."
        )
    if g == 7:
        b["feature"] = ["approve_lookup", "no_tool", "reject_lookup"][i % 3]
        if i % 3 != 1:
            b["goal"] += (
                " First turn explicitly asks to search only after permission. Set keywords to 2-4 simple English words for an academic query."
            )
        else:
            b["goal"] += " Request critique without any external search."
    if g == 8:
        b["feature"] = ["process", "pyramid", "parameter_chart"][i // 10]
        if i >= 20:
            b["parameters"] = dict(jobs=12 + i, minutes=1 + i % 3, startup=1 + i % 5, workers=2 + i % 4)
        b["goal"] += (
            " Include a request for a flow chart, pyramid or interactive parameter chart according to feature. Simulation prompts must specify all numeric parameters with times in minutes and workers as parallel processors."
        )
    if g == 10:
        b["feature"] = [
            "approve_feedback",
            "reject_feedback",
            "replay",
            "compare_metrics",
            "summarize_table",
            "simulate_parallel_jobs",
        ][i // 5]
        if 15 <= i < 20:
            b["parameters"] = dict(start=i * 3, end=i * 4)
        if 20 <= i < 25:
            b["parameters"] = dict(values=[i - 7, i, i + 4])
        if i >= 25:
            b["parameters"] = dict(jobs=i + 9, minutes=1 + i % 4, startup=2, workers=2 + i % 3)
        if i >= 15:
            b["goal"] += (
                " First turn asks for this specific calculation with all parameters. Give a short simple unit (Latin letters only) in unit. For parallel simulations all times are in minutes and workers are simultaneous. Do not give the result to the user."
            )
        elif i < 10:
            b["goal"] += (
                " First turn requests a draft feedback message without submitting it. The decision will be tested separately."
            )
        else:
            b["goal"] += " Ask for advice about billing uncertainty. No invented charges."
    return b


PROMPT = """Write a batch of original, realistic, distinct synthetic conversations in a learning app according to each brief. No personal information, real authors, real URLs or real institutions. Produce exactly one record per brief. Preserve index. Only user utterances in turns. Each turn is a different message, never a model response. Write exactly count turns. No templated filler or arbitrary topic combinations. For multiple turns make the second correct a detail or change the request, and the third a related natural follow-up. Each should make sense before seeing any model reply. Vary openings, setting and audience. Keep the learner's language natural, with the requested style and register. Do not return file names or embed evaluation instructions.\x20
Provide in Vietnamese case-specific expected_behavior, expected_facts (1 to 4 checkable correct propositions, include the answer when known), acceptable_answers (one or two examples or valid approaches) and fail_if (a specific disqualifier). difficulty must be easy, medium or hard. Facts must follow from supplied data or well-established elementary knowledge. For missing items explicitly name the missing information. Keep each field concise. For chart screenshots do NOT predict the ground truth, indicate only the target. Use empty lists for source_a/source_b unless a PDF was requested. For PDFs give exactly 3 to 6 separate lines per required file, the first is the title. Keep units consistent. Use empty strings for inapplicable unit/keywords. Do not create claims about actual people or institutions."""


def draft(cap: int, workers: int) -> None:
    if cap <= 0 or not 1 <= workers <= 8:
        raise ValueError
    topics = [
        line.split("|")
        for line in Path("eval/chat/dev-topics-v3.txt").read_text(encoding="utf8").splitlines()
    ]
    assert len(topics) == 10 and all(len(r) == 30 for r in topics)
    drafts = ROOT / "drafts"
    drafts.mkdir(parents=True, exist_ok=True)
    load_key(Path(os.environ["LOCALAPPDATA"]) / "LexoraDay09")
    lock = threading.Lock()
    stopped = threading.Event()
    state = dict(tokens=0, held=0, calls=0, complete=0, input=0, output=0, unresolved=0)

    def work(pair: tuple[int, int]) -> None:
        g, start = pair
        dest = drafts / f"g{g:02}-{start:02}.json"
        if dest.exists() or stopped.is_set():
            return
        briefs = [brief(g, j, topics[g - 1][j]) for j in range(start, start + 3)]
        body = json.dumps(
            dict(
                model=MODEL,
                store=False,
                max_output_tokens=4200,
                instructions=PROMPT,
                input=json.dumps(briefs, ensure_ascii=False),
                text=dict(
                    format=dict(
                        type="json_schema", name="draft", strict=True, schema=Batch.model_json_schema()
                    )
                ),
            ),
            ensure_ascii=False,
        ).encode()
        hold = len(body) + 4700
        with lock:
            if state["tokens"] + state["held"] + hold > cap:
                stopped.set()
                return
            state["held"] += hold
            state["calls"] += 1
        attempt = uuid4().hex
        mark = drafts / f"g{g:02}-{start:02}.attempt"
        if mark.exists():
            raise RuntimeError("Review unresolved generation first")
        save(mark, dict(attempt=attempt, hold=hold))
        try:
            status, raw = post_response(os.environ[KEY_NAME], body, attempt)
            r = json.loads(raw)
            if status != 200 or r.get("model") != MODEL:
                print("generation status", status, flush=True)
                raise ValueError
            usage = r["usage"]
            with lock:
                state["tokens"] += usage["total_tokens"]
                state["input"] += usage["input_tokens"]
                state["output"] += usage["output_tokens"]
                state["held"] -= hold
            parts = [
                p["text"]
                for m in r["output"]
                if m["type"] == "message"
                for p in m["content"]
                if p["type"] == "output_text"
            ]
            batch = Batch.model_validate_json(parts[0])
            if [x.index for x in batch.records] != list(range(start, start + 3)):
                raise ValueError
            save(dest, dict(briefs=briefs, items=batch.model_dump()["records"], usage=usage))
            with lock:
                state["complete"] += 3
                if state["complete"] % 30 == 0:
                    print(json.dumps(state), flush=True)
        except Exception as exc:
            with lock:
                state["unresolved"] += 1
                print("blocked generation", g, start, type(exc).__name__, flush=True)
            stopped.set()

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(work, [(g, i) for i in range(0, 30, 3) for g in range(1, 11)]))
    print(json.dumps(state), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online-tokens", required=True, type=int)
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    draft(args.online_tokens, args.workers)
