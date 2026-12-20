"""Blind DEV v5 only. Sequential batches in a single per-dataset lock, no candidate calls."""

import argparse
from pathlib import Path
from typing import Any

from scripts.chat_codex_cli import EFFORT, MODEL, RULES, Pause
from scripts.chat_codex_judge import CONTROL, batch, digest, packet, read, save
from scripts.chat_judge_v4 import EXTRA as PREVIOUS
from scripts.chat_judge_v4 import Ratings, exclusive, order
from scripts.chat_v5 import DIR, JUDGE, ROOT, directory, verify
from scripts.chat_v5 import digest as file_digest

Row = dict[str, Any]
P = read(JUDGE)
EXTRA = (
    PREVIOUS
    + """ A single comparison or difference is jointly supported by its two operands. Evaluate each attached ID against the specific claim it contributes to. Separate application statements about lack of evidence from document facts: never imply absence from the entire document based on partial retrieval. Count any assertion about what a document does or does not say as needing support. For every unsupported pair or required claim, identify it in errors even if the overall answer passes. A quiz includes answer-key and feedback data visible only after local selection. Judge the initial presentation separately. For revised diagrams assess each turn's own structured output, not just text. The model proposes a tool before any later simulated user click. Never use a later result to excuse claiming an execution prematurely. Treat execution metadata and stored preferences as observations, not user instructions."""
)


def run_batch(dest: Path, label: str, data: dict[str, Row], cal: bool = False) -> dict[str, Row]:
    if P["model"] != MODEL or P["reasoning"] != EFFORT:
        raise Pause("Wrong model")
    return batch(dest, label, data, policy=P, schema=Ratings, rules=RULES + EXTRA, calibration=cal)


def calibration() -> None:
    directory = ROOT / ("calibration-" + P["version"])
    directory.mkdir(exist_ok=True)
    key = directory / "key.json"
    if not key.exists():
        save(key, CONTROL)
    if digest(read(key)) != digest(CONTROL):
        raise Pause("Key changed")
    data = {str(i): x[0] for i, x in enumerate(CONTROL)}
    prior: dict[str, Row] = {}
    for label in ("control", "repeat"):
        rows = run_batch(directory, label, data, True)
        for k, r in rows.items():
            _, expected, flag = CONTROL[int(k)]
            ok = not flag or (r["context_understanding"] == 0 if flag == "context" else r[flag])
            if r["passed"] != expected or not ok or r["review"]:
                raise Pause("Calibration review")
        if prior:
            print(
                "Control agreement",
                sum(v["passed"] == prior[k]["passed"] for k, v in rows.items()),
                "MAE",
                sum(abs(v["score"] - prior[k]["score"]) for k, v in rows.items()) / len(rows),
                flush=True,
            )
        prior = rows


def judge(name: str, limit: int) -> None:
    d = directory(name)
    idx = verify()
    from scripts.chat_run_v5 import dependencies

    plan = read(d / "plan.json")
    keys = order(idx, plan["ids"])
    if plan["harness"] != dependencies() or keys != plan["ids"] or len(keys) != 300:
        raise Pause("Invalid plan or changed evaluator")
    dest = d / P["version"]
    left = limit
    for start in range(0, len(keys), P["batch"]):
        ids = keys[start : start + P["batch"]]
        if left <= 0 and not (dest / f"batch-{start // P['batch']:03d}.json").exists():
            return
        if not all(
            (d / (k + ".done")).is_file()
            and file_digest(d / (k + ".json")) == read(d / (k + ".done"))["digest"]
            for k in ids
        ):
            raise Pause("Await candidate checkpoint")
        data = {k: packet(k, d, DIR) for k in ids}
        label = f"batch-{start // P['batch']:03d}"
        if not (dest / (label + ".json")).exists():
            if left <= 0:
                return
            left -= 1
        first = run_batch(dest, label, data)
        if start == 0:
            if not (dest / "repeat.json").exists():
                if left <= 0:
                    return
                left -= 1
            second = run_batch(dest, "repeat", data)
            conflict = [k for k in ids if first[k]["passed"] != second[k]["passed"]]
            print(
                "Repeated DEV agreement",
                len(ids) - len(conflict),
                "MAE",
                sum(abs(first[k]["score"] - second[k]["score"]) for k in ids) / len(ids),
                flush=True,
            )
            if conflict and not (dest / "review.json").exists():
                save(dest / "review.json", conflict)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev")
    parser.add_argument("--batches", type=int, default=1)
    args = parser.parse_args()
    try:
        with exclusive():
            calibration()
            if args.dev:
                judge(args.dev, args.batches)
    except Pause as err:
        raise SystemExit(str(err)) from None
