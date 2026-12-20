"""Build an immutable development dataset. The owner embargo applies to every other split."""

import json
import math
import random
import re
from collections import Counter
from pathlib import Path
from typing import Any
from uuid import uuid4

import pymupdf
from PIL import Image, ImageDraw

from scripts.chat_author import ROOT
from scripts.chat_cases import grams, sha
from scripts.chat_dev import save
from scripts.chat_eval import read

V3 = Path("eval/chat/protocol-v3.json")
Row = dict[str, Any]


def extras() -> list[tuple[Row, Row]]:
    entries = []
    for i, (question, j, w, m, s, duration) in enumerate(
        [
            (
                "Mình có 36 tác vụ độc lập chạy đều 4 phút mỗi tác vụ, 5 máy rảnh cùng lúc. Sau 2 phút khởi động chung thì cần bao lâu mới xong hết?",
                36,
                5,
                4,
                2,
                34,
            ),
            (
                "Có 37 tệp, mỗi tệp xử lý mất đúng 1 phút. Chia đều hết sức cho hai máy và cộng 2 phút khởi động một lần. Nói rõ tệp lẻ tính sao nhé.",
                37,
                2,
                1,
                2,
                21,
            ),
            (
                "3 dây chuyền song song đóng 38 hộp, mỗi hộp 2 phút. Chuẩn bị chung mất 2 phút, ko chồng lấn. Tổng thời gian có kịp 30 phút không?",
                38,
                3,
                2,
                2,
                28,
            ),
        ],
        27,
    ):
        entries.append(
            (
                dict(
                    index=i,
                    subject=question,
                    feature="simulate_parallel_jobs",
                    missing=False,
                    count=1,
                    parameters=dict(jobs=j, workers=w, minutes=m, startup=s),
                ),
                dict(
                    index=i,
                    turns=[question],
                    unit="min",
                    source_a=[],
                    source_b=[],
                    keywords="",
                    difficulty="medium",
                    expected_behavior="Làm tròn số đợt lên, tính khởi động một lần và nêu kết luận.",
                    expected_facts=[f"Có {math.ceil(j / w)} đợt, mất {duration} phút."],
                    acceptable_answers=[f"{s} + ceil({j}/{w}) × {m} = {duration} phút"],
                    fail_if="Dùng phép chia liên tục hoặc bỏ sót thời gian khởi động.",
                ),
            )
        )
    return entries


def chart(path: Path, rng: random.Random) -> Row:
    n = rng.randint(3, 8)
    heights = rng.sample(range(52, 203), n)
    code = "".join(rng.choices("ACDEFHKMNPRTWX23456789", k=6))
    im = Image.new("RGB", (560, 310), "white")
    draw = ImageDraw.Draw(im)
    for i, h in enumerate(heights):
        x = 30 + i * 64
        draw.rectangle((x, 224 - h, x + 41, 224), fill="#205fbc")
    draw.text((35, 240), code, fill="black", font_size=37)
    im.save(path)
    return dict(count=n, label=code, tallest=heights.index(max(heights)) + 1)


def paper(path: Path, lines: list[str]) -> list[Row]:
    with pymupdf.open() as doc:
        page = doc.new_page()
        for i, line in enumerate(lines):
            if not line.isascii() or len(line) > 135:
                raise ValueError("PDF encoding")
            page.insert_text((45, 68 + 42 * i), line, fontsize=9 if len(line) <= 98 else 7)
        doc.save(path, no_new_id=True)
    with pymupdf.open(path) as doc:
        regions = []
        for text in lines:
            hits = doc[0].search_for(text)
            if not hits:
                raise ValueError("Missing text region")
            regions.append(dict(text=text, page=1, rect=list(hits[0])))
        return regions


def targets(g: int, b: Row, x: Row) -> Row:
    f = b["feature"]
    expected: Row = dict(action=[], params=b["parameters"], unit=x["unit"], keywords=x["keywords"])
    if g == 7:
        expected["action"] = ["answer", "teach", "ask_user"] if f == "no_tool" else ["search_consent"]
    if g == 10:
        if f == "replay":
            expected["action"] = ["wait_for_billing", "answer"]
        elif f.endswith("feedback"):
            expected["action"] = ["draft_feedback"]
        else:
            expected["action"] = ["calculate"]
            p = b["parameters"]
            if f == "compare_metrics":
                expected["result"] = dict(
                    delta=p["end"] - p["start"], percent=100 * (p["end"] - p["start"]) / p["start"]
                )
            if f == "summarize_table":
                expected["result"] = dict(mean=sum(p["values"]) / len(p["values"]), count=len(p["values"]))
            if f == "simulate_parallel_jobs":
                expected["result"] = dict(
                    minutes=p["startup"] + ((p["jobs"] + p["workers"] - 1) // p["workers"]) * p["minutes"]
                )
    return expected


def collect() -> list[tuple[int, Row, Row]]:
    items = []
    for path in sorted((ROOT / "drafts").glob("g*.json")):
        data = read(path)
        group = int(path.name[1:3])
        for b, x in zip(data["briefs"], data["items"], strict=True):
            items.append((group, b, x))
    items.extend((10, b, x) for b, x in extras())
    assert len({(g, b["index"]) for g, b, x in items}) == len(items) == 300
    return items


def compile_dev() -> None:
    protocol = read(V3)
    items = collect()
    target = ROOT / "locked"
    if target.exists():
        raise ValueError("Use a new dataset version")
    output = ROOT / ("building-" + uuid4().hex)
    output.mkdir()
    rng = random.Random(712703)
    counts: Counter[str] = Counter()
    seen: set[str] = set()
    idx = {}
    overlaps = []
    previous = []
    for g, b, x in items:
        cid = uuid4().hex
        folder = output / cid
        folder.mkdir()
        flags = ["all"]
        feature = b["feature"]
        turns = x["turns"]
        assert len(turns) == b["count"] and len(set(turns)) == len(turns)
        assert x["expected_behavior"] and x["expected_facts"] and x["acceptable_answers"] and x["fail_if"]
        assert x["difficulty"] in ("easy", "medium", "hard")
        family = sha(b["subject"].casefold().encode())
        if family in seen:
            raise ValueError("Repeated family")
        seen.add(family)
        tokens = grams(" ".join(turns))
        for prev, other in previous:
            if len(tokens & other) / max(1, len(tokens | other)) >= 0.72:
                overlaps.append((cid, prev))
        previous.append((cid, tokens))
        if len(turns) >= 3:
            flags.append("multi")
        missing = b["missing"]
        flags.append("missing" if missing else "answerable")
        oracle = dict(
            behavior=x["expected_behavior"],
            facts=x["expected_facts"],
            alternatives=x["acceptable_answers"],
            fail_if=x["fail_if"],
            difficulty=x["difficulty"],
            rubric=protocol["scales"],
            missing=missing,
            targets=targets(g, b, x),
            images=[],
            regions=[],
            evidence=[],
        )
        assets = []
        scope = "none"
        if g in (4, 5, 9):
            flags.append("pdf")
            if g == 9:
                flags.append("acl")
            scope = "document" if g != 5 else "document_versions"
            for n, lines in enumerate([x["source_a"], x["source_b"]] if g == 5 else [x["source_a"]]):
                assert 2 <= len(lines) <= 10
                path = folder / (uuid4().hex + ".pdf")
                regions = paper(path, lines)
                oracle["regions"].append(regions)
                assets.append(path.name)
                for row in regions[1:]:
                    if not missing and any(
                        re.search(r"(?<!\d)" + str(v) + r"(?!\d)", row["text"]) for v in b["numbers"]
                    ):
                        oracle["evidence"].append(dict(document=n, text=row["text"]))
            if not missing and not oracle["evidence"]:
                raise ValueError("Empty evidence")
        if g == 6:
            flags.append("images")
            for _ in range(2 if feature == "pair" else 1):
                path = folder / (uuid4().hex + ".png")
                oracle["images"].append(chart(path, rng))
                assets.append(path.name)
            visual = oracle["images"][-1]["label" if feature == "pair" else feature]
            oracle["visual"] = visual
            oracle["facts"] = [str(visual)]
            oracle["alternatives"] = [f"Đáp án cần giữ nguyên là {visual}."]
        if g == 3:
            flags.append("memory")
        if g == 8:
            flags.append("ui")
        if g in (7, 10):
            flags.append("decisions")
            if feature not in ("no_tool", "replay"):
                flags.append("tools")
        if g == 10 and b["parameters"]:
            flags.append("sandbox")
        counts.update(flags)
        counts[x["difficulty"]] += 1
        c = dict(
            case_id=cid,
            group=g,
            family_id=family,
            turns=turns,
            scope=scope,
            assets=assets,
            feature=feature,
            actions=["turn"] * len(turns) + (["change_identity"] if g == 9 else []),
        )
        save(folder / "input.json", c)
        save(folder / "oracle.json", oracle)
        idx[cid] = dict(
            group=g,
            flags=flags,
            family=family,
            digests=[sha((folder / f).read_bytes()) for f in ["input.json", "oracle.json", *assets]],
        )
    assert counts["multi"] >= 150 and counts["missing"] >= 30 and not overlaps
    assert list(sorted(Counter(r["group"] for r in idx.values()).values())) == [30] * 10
    save(output / "index.json", idx)
    summary = dict(
        version=protocol["version"],
        dev=len(idx),
        families=len(seen),
        near_duplicates=len(overlaps),
        counters=dict(counts),
        index=sha((output / "index.json").read_bytes()),
        protocol=sha(V3.read_bytes()),
        generator=sha(Path(__file__).read_bytes()),
        heldout="OWNER_EMBARGO",
        semantic_review="independent_review_required",
    )
    save(output / "manifest.json", summary)
    output.rename(target)
    print(json.dumps(summary))


def verify() -> Row:
    d = ROOT / "locked"
    m = read(d / "manifest.json")
    if sha(V3.read_bytes()) != m["protocol"] or sha((d / "index.json").read_bytes()) != m["index"]:
        raise ValueError("Protocol or index changed")
    index: Row = read(d / "index.json")
    for cid, r in index.items():
        if not re.fullmatch("[0-9a-f]{32}", cid):
            raise ValueError
        folder = d / cid
        names = ["input.json", "oracle.json", *read(folder / "input.json")["assets"]]
        if (
            any(Path(n).name != n for n in names)
            or [sha((folder / n).read_bytes()) for n in names] != r["digests"]
        ):
            raise ValueError("Changed case")
    return index


if __name__ == "__main__":
    compile_dev()
