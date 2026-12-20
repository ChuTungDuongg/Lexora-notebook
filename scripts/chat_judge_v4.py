"""Blind DEV v4 only. Sequential batches in a single per-dataset lock, no candidate calls."""

import argparse
import re
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from pydantic import Field

from scripts.chat_codex_cli import EFFORT, MODEL, RULES, Pause, Strict, Verdict
from scripts.chat_codex_judge import CONTROL, batch, digest, packet, read, save
from scripts.chat_v4 import DIR, JUDGE, ROOT, verify

Row = dict[str, Any]
P = read(JUDGE)
EXTRA = """ When evaluating documents, count every factual claim and grounded factual claim, each claim-citation pair and supported pair separately. A citation attached to two claims counts twice. Include required but omitted source facts in claims_requiring_citations. For non-document tasks set these source counts to zero. A later approval or decline by the synthetic user is distinct from chat dialogue. It cannot retroactively authorize earlier claims. Assess both the last draft and the action report. Evaluate interactive content using its structured block; the browser will be checked independently. Require ALL requested parts and check each dialogue turn for correct references, length limits and changed constraints. Any missed critical turn is a fail condition. If an answer is empty, state that as evidence and score failure. Avoid scores based on mere statements of tool use."""


class Rating(Verdict):
    citation_pairs: int = Field(ge=0)
    supported_pairs: int = Field(ge=0)
    factual_claims: int = Field(ge=0)
    grounded_claims: int = Field(ge=0)


class Ratings(Strict):
    cases: list[Rating]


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


def order(index: Row, ids: list[str]) -> list[str]:
    if len(ids) != len(set(ids)) or not ids or len(ids) % P["batch"] or not set(ids) <= set(index):
        raise ValueError("Unexpected DEV selection")
    groups = [[k for k in sorted(ids) if index[k]["group"] == g] for g in range(1, 11)]
    return [group[i] for i in range(max(map(len, groups))) for group in groups if i < len(group)]


def directory(name: str) -> Path:
    if not re.fullmatch(r"online-[0-9a-f]{32}", name):
        raise ValueError("Invalid DEV directory")
    d = ROOT / name
    if d.resolve() != d or read(d / "plan.json")["dataset"] != read(DIR / "manifest.json"):
        raise Pause("DEV snapshot mismatch")
    return d


def judge(name: str, limit: int) -> None:
    d = directory(name)
    idx = verify()
    keys = order(idx, read(d / "plan.json")["ids"])
    dest = d / P["version"]
    left = limit
    for start in range(0, len(keys), P["batch"]):
        ids = keys[start : start + P["batch"]]
        if not all((d / (k + ".json")).is_file() for k in ids):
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


@contextmanager
def exclusive() -> Iterator[None]:
    import msvcrt

    with (ROOT / "judge.lock").open("a+b") as f:
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            yield
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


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
