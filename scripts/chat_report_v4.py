"""Recompute a DEV-only diagnostic from immutable side-effect records and sealed batch checkpoints."""

import argparse
from collections import Counter
from pathlib import Path
from typing import Any

from scripts.chat_codex_cli import EFFORT, MODEL, RULES
from scripts.chat_codex_judge import digest, packet, read, save, stamp
from scripts.chat_judge_v4 import EXTRA, P, Rating, Ratings, directory, order
from scripts.chat_score_v4 import aggregate, evaluate
from scripts.chat_v4 import DIR, verify
from scripts.chat_v4 import digest as file_digest

Row = dict[str, Any]


def validated(path: Path, ids: list[str], run: Path) -> dict[str, Row]:
    obj = read(path)
    inputs = {k: packet(k, run, DIR) for k in ids}
    sig = digest(
        [
            inputs,
            P,
            RULES + EXTRA,
            Ratings.model_json_schema(),
            Path("scripts/chat_codex_cli.py").read_text(encoding="utf8"),
        ]
    )
    if (
        obj["signature"] != sig
        or obj["ids"] != ids
        or set(obj["results"]) != set(ids)
        or obj["rubric"] != P["version"]
        or obj["dataset"] != P["dataset"]
        or obj["model"] != MODEL
        or obj["reasoning"] != EFFORT
        or not obj["before"]["included"]
    ):
        raise ValueError("Judge checkpoint mismatch")
    for k, raw in obj["results"].items():
        v = Rating.model_validate({field: raw[field] for field in Rating.model_fields})
        if (
            v.id != k
            or v.score() != raw["score"]
            or raw["review"] != (v.uncertain or v.eligible() != v.passed)
        ):
            raise ValueError("Invalid verdict")
    return dict(obj["results"])


def compute(name: str) -> Row:
    d = directory(name)
    idx = verify()
    plan = read(d / "plan.json")
    usage = read(d / "transport.json")
    if (
        not usage.get("candidate_unchanged")
        or usage["model"] != plan["model"]
        or usage["model"] != "gpt-6-luna"
    ):
        raise ValueError("Candidate identity")
    if (
        not usage["complete"]
        or usage["unresolved"]
        or usage["ledger_tokens"] != usage["total"]["tokens"]
        or usage["operations"] != usage["total"]["requests"]
    ):
        raise ValueError("Ledger mismatch")
    for file, h in plan["harness"].items():
        path = Path("scripts" if file.endswith(".py") else "eval/chat") / file
        if file_digest(path) != h:
            raise ValueError("Runner changed: " + file)
    keys = order(idx, plan["ids"])
    dst = d / P["version"]
    grades: dict[str, Row] = {}
    conflicts = []
    repeated = False
    size = P["batch"]
    for i in range(0, len(keys), size):
        p = dst / f"batch-{i // size:03d}.json"
        if p.exists():
            cohort = keys[i : i + size]
            batch = validated(p, cohort, d)
            grades.update(batch)
            if i == 0 and (dst / "repeat.json").exists():
                repeated = True
                extra = validated(dst / "repeat.json", cohort, d)
                conflicts = [k for k in cohort if batch[k]["passed"] != extra[k]["passed"]]
    render: Row = {}
    if (d / "render.json").exists():
        mapping = read(d / "ui-map.json")
        if set(mapping.values()) != {k for k in keys if "ui" in idx[k]["flags"]}:
            raise ValueError("UI mapping")
        for r in read(d / "render.json"):
            k = mapping[r["id"]]
            if k in render:
                raise ValueError("Duplicate render result")
            render[k] = r
    rows = []
    observed: dict[str, Counter[bool]] = {}
    for k in keys:
        c = read(DIR / k / "input.json")
        o = read(DIR / k / "oracle.json")
        actual = read(d / (k + ".json"))
        verdict = dict(grades.get(k, {}))
        if k in conflicts:
            verdict["review"] = True
        row = evaluate(c, o, actual, verdict, idx[k]["flags"], render.get(k))
        row.update(id=k, group=idx[k]["group"])
        for key in ("selection", "execution", "memory", "required_evidence", "render", "ledger", "identity"):
            if key in row["checks"] and not (key == "identity" and "acl" not in idx[k]["flags"]):
                observed.setdefault(key, Counter())[bool(row["checks"][key])] += 1
        rows.append(row)
    scored = [r for r in rows if r["scored"]]
    full = len(grades) == len(keys) == 300
    summary = aggregate(rows) if full else None
    if summary and not repeated:
        summary["blockers"].append("repeat")
    if summary and len(render) != 30:
        summary["blockers"].append("render")
    return dict(
        as_of=stamp(),
        dataset=P["dataset"],
        rubric=P["version"],
        candidate=plan["candidate"],
        qualification="DEV_ONLY",
        heldout="OWNER_EMBARGO",
        count=len(keys),
        judged=len(grades),
        semantic_pass=sum(v["passed"] for v in grades.values()),
        repeat_complete=repeated,
        conflicts=conflicts,
        review_ids=[r["id"] for r in scored if r["review"]],
        combined_pass=sum(r["pass"] for r in scored),
        rendered=len(render),
        observed={key: [value[True], sum(value.values())] for key, value in observed.items()},
        usage=usage,
        summary=summary,
        cases=rows,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    args = parser.parse_args()
    result = compute(args.dev)
    label = (
        f"diagnostic-{result['judged']:03d}-{result['rendered']:02d}-"
        + result["as_of"].replace(":", "_")
        + ".json"
    )
    save(directory(args.dev) / label, result)
    print(
        {k: result[k] for k in ("count", "judged", "semantic_pass", "combined_pass", "rendered", "observed")}
    )
    print("review", len(result["review_ids"]), "disagreement", len(result["conflicts"]), "report", label)
