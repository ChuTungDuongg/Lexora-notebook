"""Blind re-evaluation of a pre-recorded, paired DEV teaching trial. Never runs inference."""

import argparse
import json
import re
from pathlib import Path
from typing import Any

from scripts import chat_teaching_trial as trial
from scripts.chat_codex_cli import Pause
from scripts.chat_codex_judge import packet, read, save, stamp
from scripts.chat_grade_v5 import P, calibration, exclusive, run_batch
from scripts.chat_judge_v4 import order
from scripts.chat_report_v5 import compute, validated, visual_checks
from scripts.chat_run_v5 import dependencies
from scripts.chat_v5 import DIR, ROOT, digest, directory, verify

Row = dict[str, Any]


def recordings(name: str) -> tuple[Path, Row, Row]:
    if not re.fullmatch(r"practice-[0-9a-f]{32}", name):
        raise ValueError("Expected teaching trial")
    run = ROOT / name
    if run.resolve() != run or (run / P["version"]).resolve() != run / P["version"]:
        raise ValueError("Unexpected location")
    index = verify()
    plan = read(run / "plan.json")
    old = directory(plan["baseline"])
    parent = read(old / "plan.json")
    all_keys = order(index, parent["ids"])
    keys = [k for k in all_keys if index[k]["group"] == 3]
    script = Path(trial.__file__)
    if (
        len(all_keys) != 300
        or all_keys != parent["ids"]
        or len(keys) != 30
        or keys != plan["ids"]
        or parent["dataset"] != plan["dataset"]
        or plan["model"] != trial.MODEL
        or parent["model"] != plan["model"]
        or plan["spec"] != trial.SPEC
        or parent["harness"] != dependencies()
        or plan["harness"] != dependencies() | {script.name: digest(script)}
        or not read(old / "transport.json")["complete"]
        or plan["baseline_hashes"] != {k: digest(old / (k + ".json")) for k in keys}
    ):
        raise Pause("Changed teaching plan or baseline")
    for d in (old, run):
        for k in keys:
            if digest(d / (k + ".json")) != read(d / (k + ".done"))["digest"]:
                raise Pause("Missing or changed response")
    usage = read(run / "transport.json")
    turns = [t for k in keys for t in read(run / (k + ".json"))["turns"]]
    if (
        not usage["complete"]
        or usage["unresolved"]
        or usage["calls"] != 90
        or sum(t["calls"] for t in turns) != usage["calls"]
        or not 0 < usage["tokens"] == usage["ledger"] <= plan["cap"]
        or sum(t["tokens"] for t in turns) != usage["tokens"]
        or sum(t["observed"].get("usage", 0) for t in turns) != usage["tokens"]
    ):
        raise Pause("Incomplete teaching transport")
    return run, plan, index


def replay(run: Path, keys: list[str]) -> dict[str, list[Row]]:
    mapping = {}
    fixtures = []
    results: dict[str, list[Row]] = {k: [] for k in keys}
    for n, k in enumerate(keys):
        for i, turn in enumerate(read(run / (k + ".json"))["turns"]):
            for block in turn["render_blocks"]:
                if block["kind"] == "text":
                    continue
                alias = f"q{n}t{i}"
                if alias in mapping:
                    raise Pause("Ambiguous control")
                mapping[alias] = k, i, block["kind"]
                fixtures.append(dict(id=alias, expected_kind=block["kind"], blocks=turn["render_blocks"]))
    if read(run / "display.json") != fixtures:
        raise Pause("Render fixture mismatch")
    for line in (run / "browser.log").read_text(encoding="utf-8-sig").splitlines():
        if not line.startswith("RENDER_RESULT "):
            continue
        item = json.loads(line.split(" ", 1)[1])
        if item["id"] not in mapping:
            raise Pause("Unexpected replay ID")
        k, i, kind = mapping.pop(item["id"])
        if kind != item["kind"]:
            raise Pause("Wrong replay kind")
        results[k].append(dict(item, index=i))
    return results


def batches(run: Path, keys: list[str], limit: int) -> tuple[Row, Row]:
    dest = run / P["version"]
    primary: Row = {}
    repeat: Row = {}
    size = P["batch"]
    for i in range(0, len(keys), size):
        ids = keys[i : i + size]
        for label in [f"batch-{i // size:03d}"] + (["repeat"] if not i else []):
            path = dest / (label + ".json")
            if not path.exists():
                if limit == 0:
                    return primary, repeat
                run_batch(dest, label, {k: packet(k, run, DIR) for k in ids})
                limit -= 1
            rows = validated(path, ids, run)
            (repeat if label == "repeat" else primary).update(rows)
    return primary, repeat


def compare(old: Row, new: Row) -> Row:
    # Never impute grades for cases the separate full DEV judge has not reached yet.
    common = [k for k in new if k in old]
    return dict(
        matched=len(common),
        before=sum(bool(old[k]) for k in common),
        after=sum(bool(new[k]) for k in common),
        gained=[k for k in common if new[k] and not old[k]],
        lost=[k for k in common if old[k] and not new[k]],
    )


def diagnose(name: str, limit: int) -> Row:
    if limit < 0:
        raise ValueError("Invalid limit")
    run, plan, index = recordings(name)
    keys = plan["ids"]
    render = replay(run, keys)
    if limit:
        calibration()
    grades, repeat = batches(run, keys, limit)
    conflicts = [k for k, v in repeat.items() if v["passed"] != grades[k]["passed"]]
    review = [
        k for k, v in grades.items() if v["review"] or k in conflicts or repeat.get(k, {}).get("review")
    ]
    scored = {}
    for k, grade in grades.items():
        scored[k] = visual_checks(
            read(DIR / k / "input.json"),
            read(DIR / k / "oracle.json"),
            read(run / (k + ".json")),
            dict(grade, review=k in review),
            index[k]["flags"],
            render[k],
        )
    baseline = compute(plan["baseline"])
    old = {r["id"]: r for r in baseline["cases"] if r["scored"] and r["id"] in keys}
    return dict(
        scope="DEV teaching diagnostic only",
        run=name,
        baseline=plan["baseline"],
        candidate=plan["candidate"],
        judge=P["model"],
        reasoning=P["reasoning"],
        dataset=P["dataset"],
        rubric=P["version"],
        as_of=stamp(),
        planned=len(keys),
        judged=len(grades),
        repeat=len(repeat),
        conflicts=conflicts,
        review=review,
        repeat_mae=sum(abs(grades[k]["score"] - v["score"]) for k, v in repeat.items()) / len(repeat)
        if repeat
        else None,
        semantic=sum(r["checks"]["semantic"] for r in scored.values()),
        combined=sum(r["pass"] for r in scored.values()),
        matched_semantic=compare(
            {k: r["checks"]["semantic"] for k, r in old.items()},
            {k: r["checks"]["semantic"] for k, r in scored.items()},
        ),
        matched_combined=compare(
            {k: r["pass"] for k, r in old.items()}, {k: r["pass"] for k, r in scored.items()}
        ),
        cases=scored,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--practice", required=True)
    parser.add_argument("--batches", type=int, default=0, help="0 validates and reports without API calls")
    args = parser.parse_args()
    try:
        with exclusive():
            result = diagnose(args.practice, args.batches)
            if result["judged"]:
                save(
                    ROOT / args.practice / ("assessment-" + result["as_of"].replace(":", "_") + ".json"),
                    result,
                )
            print(json.dumps({k: v for k, v in result.items() if k != "cases"}))
    except Pause as e:
        raise SystemExit(str(e)) from None
