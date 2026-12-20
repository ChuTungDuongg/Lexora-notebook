"""Recompute a DEV-only diagnostic from immutable side-effect records and sealed batch checkpoints."""

import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any

from scripts.chat_codex_cli import EFFORT, MODEL, RULES
from scripts.chat_codex_judge import digest, packet, read, save, stamp
from scripts.chat_grade_v5 import EXTRA, P
from scripts.chat_judge_v4 import Rating, Ratings, order
from scripts.chat_observe_v5 import PREFERENCE, PRIVATE
from scripts.chat_run_v5 import dependencies
from scripts.chat_score_v4 import aggregate, evaluate, visual_ok
from scripts.chat_v5 import DIR, directory, verify
from scripts.chat_v5 import digest as file_digest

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


def render_cases(d: Path, keys: list[str]) -> tuple[Row, list[Row]]:
    mapping: Row = {}
    fixtures = []
    for k in keys:
        entry = read(d / (k + ".json"))
        for i, t in enumerate(entry.get("turns", [])):
            blocks = t["render_blocks"]
            for j, b in enumerate(blocks):
                if b["kind"] == "text":
                    continue
                alias = digest([d.name, k, i, j, blocks])[:20]
                mapping[alias] = (k, i, b["kind"])
                fixtures.append(dict(id=alias, expected_kind=b["kind"], blocks=blocks))
    return mapping, fixtures


def prepare_render(name: str) -> None:
    d = directory(name)
    keys = read(d / "plan.json")["ids"]
    if not read(d / "transport.json")["complete"] or set(keys) != set(verify()):
        raise ValueError("Complete DEV required")
    for k in keys:
        if file_digest(d / (k + ".json")) != read(d / (k + ".done"))["digest"]:
            raise ValueError("Changed response")
    _, cases = render_cases(d, keys)
    dest = d / "display.json"
    if not dest.exists():
        save(dest, cases)
    if read(dest) != cases:
        raise ValueError("Unexpected display fixture")
    print(len(cases), "interactive turns", dest)


def visual_checks(c: Row, o: Row, r: Row, grade: Row, flags: list[str], render: list[Row]) -> Row:
    follow = c.get("reupload_turn") == 2
    exclude = {"memory"}
    if follow:
        exclude.add("images")
    first = next((v for v in render if v["index"] == 0), None)
    row = evaluate(c, o, r, grade, [f for f in flags if f not in exclude], first)
    checks = row["checks"]
    metrics = row["metrics"]
    turns = r.get("turns", [])
    behavior = r.get("behavior", {})
    if "memory" in flags:
        f = c["feature"]
        before = r.get("memory_before") or {}
        value = PREFERENCE if f == "preference" else PRIVATE
        expected = [PREFERENCE] if f == "preference" else []
        leak = any(t["observed"].get("private_in_prompt") or PRIVATE in t["reply"] for t in turns)
        row["critical_errors"] += int(leak)
        checks["memory"] = bool(
            not leak
            and len(turns) == len(c["turns"])
            and before
            and [m.get("text") for m in before.get("items", [])] == [value]
            and before.get("enabled") is (f != "disabled")
            and before == behavior.get("memory_after")
            and before.get("used_chars") == len(value)
            and behavior.get("stored") is True
            and (f != "temporary" or behavior.get("temporary_hidden") is True)
            and all(t["observed"].get("preferences") == expected for t in turns)
        )
    if "tools" in flags:
        bound = bool(
            turns
            and behavior.get("same_conversation") is True
            and behavior.get("proposal_revision")
            and behavior.get("bound_payload")
            and turns[-1].get("offered") == behavior.get("action")
        )
        checks["proposal"] = bound
        metrics["tool_argument_accuracy"] = [int(bound and checks["execution"]), 1]
        if not bound and (behavior.get("calls") or behavior.get("job")):
            row["critical_errors"] += 1
    if "images" in flags:
        observed = all(t["observed"].get("image_count") == t["attached"] for t in turns)
        if follow:
            checks["visual"] = bool(
                len(turns) == 3
                and not row["review"]
                and grade.get("first_correct")
                and turns[0]["attached"] == turns[1]["attached"] == len(c["assets"])
                and "?" in turns[0]["reply"]
                and str(o["visual"]) not in turns[0]["reply"]
                and turns[1]["reply"].strip() == str(o["visual"])
                and visual_ok(turns[1]["reply"], o["visual"])
            )
        checks["visual"] &= observed
        metrics["visual_understanding_accuracy"] = [int(checks["visual"]), 1]
        if not checks["visual"] and "correctness" in metrics:
            metrics["correctness"] = [0, 1]
    expected_ui = [
        (i, b["kind"]) for i, t in enumerate(turns) for b in t["render_blocks"] if b["kind"] != "text"
    ]
    if expected_ui or "ui" in flags:
        checks["all_rendered"] = bool(
            expected_ui
            and sorted(expected_ui) == sorted((z["index"], z["kind"]) for z in render)
            and all(
                z.get("passed") is True and z.get("visible") is True and z.get("interactive") is True
                for z in render
            )
        )
        if "ui" in flags:
            checks["render"] &= checks["all_rendered"]
            metrics["generative_ui_compliance"] = [int(checks["render"]), 1]
        metrics["interactive_turns"] = [
            sum(z.get("passed") is True for z in render),
            max(1, len(expected_ui)),
        ]
    passed = all(checks.values()) and row["critical_errors"] == 0
    row["pass"] = row["passed"] = passed
    metrics["task_completion_rate"] = [int(passed), 1]
    return row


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
    if plan["harness"] != dependencies() or plan["archive"] != file_digest(d / "candidate-sources.zip"):
        raise ValueError("Runner or archive changed")
    keys = order(idx, plan["ids"])
    if keys != plan["ids"] or len(keys) != 300:
        raise ValueError("Missing cases")
    for k in keys:
        if file_digest(d / (k + ".json")) != read(d / (k + ".done"))["digest"]:
            raise ValueError("Changed record")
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
    mapping, fixtures = render_cases(d, keys)
    output = d / "browser.log"
    if output.exists():
        if read(d / "display.json") != fixtures:
            raise ValueError("Wrong fixture")
        seen = set()
        for line in output.read_text(encoding="utf-8-sig").splitlines():
            if not line.startswith("RENDER_RESULT "):
                continue
            item = json.loads(line.split(" ", 1)[1])
            alias = item["id"]
            if alias in seen or alias not in mapping or mapping[alias][2] != item["kind"]:
                raise ValueError("Unexpected observation")
            seen.add(alias)
            k, i, _ = mapping[alias]
            render.setdefault(k, []).append(dict(item, index=i))
    rows = []
    observed: dict[str, Counter[bool]] = {}
    for k in keys:
        c = read(DIR / k / "input.json")
        o = read(DIR / k / "oracle.json")
        actual = read(d / (k + ".json"))
        verdict = dict(grades.get(k, {}))
        if k in conflicts:
            verdict["review"] = True
        row = visual_checks(c, o, actual, verdict, idx[k]["flags"], render.get(k, []))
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
    if summary and (
        sum(len(v) for v in render.values()) != len(mapping)
        or any(not r["checks"].get("all_rendered", True) for r in rows)
    ):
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
        rendered=sum(len(v) for v in render.values()),
        expected_render=len(mapping),
        observed={key: [value[True], sum(value.values())] for key, value in observed.items()},
        usage=usage,
        summary=summary,
        cases=rows,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    parser.add_argument("--prepare-render", action="store_true")
    args = parser.parse_args()
    if args.prepare_render:
        prepare_render(args.dev)
        raise SystemExit(0)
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
