"""Prospective DEV execution with real provider receipts, post-action messages and pinned UI replay."""

import argparse
import json
import logging
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4

from PIL import Image

from scripts import chat_run_v5 as base
from scripts.chat_codex_cli import EFFORT, RULES, Pause
from scripts.chat_codex_cli import MODEL as JUDGE_MODEL
from scripts.chat_codex_judge import CONTROL, batch, packet, read, stamp
from scripts.chat_codex_judge import digest as data_digest
from scripts.chat_dev import save
from scripts.chat_dev6 import DIR, JUDGE, ROOT, digest, verify
from scripts.chat_eval import fingerprint
from scripts.chat_grade_v5 import EXTRA
from scripts.chat_judge_v4 import Rating, Ratings, exclusive, order
from scripts.chat_luna import MODEL, evaluation
from scripts.chat_observe import install
from scripts.chat_round_v6 import browser_results, controls, evaluate, instrument, snapshot, verify_receipts
from scripts.chat_score_v4 import aggregate, summarize
from scripts.chat_visual_trial import trace, web_hashes

Row = dict[str, Any]
PROFILES = {"6.1": ("observations-v6.2", "judge-v6"), "6.2": ("observations-v6.3", "judge-v6.2")}
POLICY = Path("eval/chat/observations-v6.2.json")
JUDGE_POLICY = JUDGE
P = read(JUDGE_POLICY)


def harness() -> Row:
    return base.dependencies() | {
        p.name: digest(p)
        for p in (
            Path(__file__),
            POLICY,
            JUDGE_POLICY,
            Path("eval/chat/protocol-v6.json"),
            Path("scripts/chat_dev6.py"),
            Path("scripts/chat_round_v6.py"),
            Path("scripts/chat_grade_teaching.py"),
            Path("scripts/chat_visual_trial.py"),
        )
    }


def cohort(index: Row, name: str) -> list[str]:
    policy = read(POLICY)
    keys = order(index, sorted(index))
    if name == "gate_regression":
        chosen = set(policy[name])
        if len(chosen) != P["batch"] or not chosen <= index.keys():
            raise ValueError("Invalid locked regression cohort")
        return [k for k in keys if k in chosen]
    groups = policy["cohorts"][name]
    subset = [k for k in keys if index[k]["group"] in groups]
    if len(subset) != len(groups) * 30 or len(set(subset)) != len(subset):
        raise ValueError("Incomplete cohort")
    return subset


def run_batch(dest: Path, label: str, data: dict[str, Row], cal: bool = False) -> dict[str, Row]:
    if P["model"] != JUDGE_MODEL or P["reasoning"] != EFFORT:
        raise Pause("Wrong model")
    return batch(dest, label, data, policy=P, schema=Ratings, rules=judge_rules(), calibration=cal)


def judge_rules() -> str:
    extra = P.get("clarification")
    return RULES + EXTRA + (" " + extra if extra else "")


def judge_packet(key: str, run: Path) -> Row:
    data = packet(key, run, DIR)
    if "image_evidence" not in P:
        return data
    folder = DIR / key
    evidence = []
    for asset in read(folder / "input.json")["assets"]:
        image_path = folder / asset
        if image_path.suffix.lower() != ".png":
            continue
        if image_path.resolve().parent != folder:
            raise ValueError("Image is outside the verified DEV case")
        with Image.open(image_path) as image:
            if image.format != "PNG" or image.width * image.height > 2_000_000:
                raise ValueError("Unexpected DEV image format or dimensions")
            # Composite transparency on white, without resizing or semantic interpretation.
            rgba = image.convert("RGBA")
            bg = Image.new("RGBA", rgba.size, "white")
            pixels = Image.alpha_composite(bg, rgba).convert("RGB")
            palette = Counter(pixels.getdata()).most_common(12)
            evidence.append(dict(width=image.width, height=image.height, rgb_pixel_counts=palette))
    if evidence:
        data["frozen_image_evidence"] = evidence
    return data


def calibration() -> None:
    directory = ROOT / ("calibration-" + P["version"])
    directory.mkdir(exist_ok=True)
    key = directory / "key.json"
    if not key.exists():
        save(key, CONTROL)
    if data_digest(read(key)) != data_digest(CONTROL):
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


def validated(path: Path, ids: list[str], run: Path) -> dict[str, Row]:
    obj = read(path)
    inputs = {k: judge_packet(k, run) for k in ids}
    sig = data_digest(
        [
            inputs,
            P,
            judge_rules(),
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
        or obj["model"] != JUDGE_MODEL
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
                run_batch(dest, label, {k: judge_packet(k, run) for k in ids})
                limit -= 1
            rows = validated(path, ids, run)
            (repeat if label == "repeat" else primary).update(rows)
    return primary, repeat


def plan_for(name: str) -> tuple[Path, Row, Row]:
    if not re.fullmatch(r"round6-[0-9a-f]{32}", name):
        raise ValueError("Invalid DEV path")
    dest = ROOT / name
    if dest.resolve() != dest or (dest / P["version"]).resolve() != dest / P["version"]:
        raise ValueError("Unexpected run location")
    plan = read(dest / "plan.json")
    index = verify()
    if (
        plan["dataset"] != read(DIR / "manifest.json")
        or plan["protocol"] != read(POLICY)
        or plan["model"] != MODEL
        or plan["harness"] != harness()
        or plan["archive"] != digest(dest / "candidate-sources.zip")
        or plan["ids"] != cohort(index, plan["cohort"])
        or plan["mode"] != "standard"
    ):
        raise Pause("Changed plan or dependencies")
    return dest, plan, index


def run(name: str, cap: int, web: Path, workers: int) -> None:
    if cap <= 0 or workers not in range(1, 9):
        raise ValueError("Positive budget and 1 to 8 workers required")
    policy = read(POLICY)
    keys = cohort(verify(), name)
    parent = ROOT / ("round6-" + uuid4().hex)
    parent.mkdir()
    print(parent.name, flush=True)
    plan = dict(
        **snapshot(parent, web),
        cohort=name,
        ids=keys,
        model=MODEL,
        mode="standard",
        protocol=policy,
        dataset=read(DIR / "manifest.json"),
        harness=harness(),
        cap=cap,
        workers=workers,
        start=stamp(),
    )
    save(parent / "plan.json", plan)
    logging.getLogger("backend.database").setLevel(logging.ERROR)
    stop, lock = threading.Event(), threading.Lock()
    totals: Counter[str] = Counter()
    errors: Counter[str] = Counter()
    started = time.monotonic()
    with evaluation(cap) as app, instrument():
        install(app)
        transport = app.state.chat.provider.transport

        def measured(key: str, body: bytes, attempt_id: str) -> tuple[int, bytes]:
            try:
                status, raw = transport(key, body, attempt_id)
                response = json.loads(raw)
                trace(app, attempt_id, body, response)
                usage = response.get("usage") or {}
                with lock:
                    totals["requests"] += 1
                    for field in ("input_tokens", "output_tokens", "total_tokens"):
                        totals[field] += usage.get(field, 0)
                    totals["cached_tokens"] += (usage.get("input_tokens_details") or {}).get(
                        "cached_tokens", 0
                    )
                    if (
                        status != 200
                        or response.get("model") != MODEL
                        or not usage.get("total_tokens")
                        or usage["input_tokens"] + usage["output_tokens"] != usage["total_tokens"]
                    ):
                        stop.set()
                return status, raw
            except Exception:
                stop.set()
                raise

        app.state.chat.provider.transport = measured

        def work(k: str) -> None:
            if stop.is_set():
                return
            save(parent / (k + ".started"), dict(id=k, start=stamp()))
            output = parent / (k + ".json")
            r = base.attempt(app, DIR / k, output, stop)
            save(parent / (k + ".done"), dict(digest=digest(output)))
            with lock:
                totals["cases"] += 1
                totals["turns"] += len(r["turns"])
                totals["failed"] += int(r["status"] != "ok")
                errors.update(r.get("errors", []))
                if totals["cases"] % 15 == 0:
                    print(dict(totals), dict(errors), flush=True)
                if totals["cases"] >= 5 and totals["cases"] == totals["failed"]:
                    stop.set()

        with ThreadPoolExecutor(workers) as pool:
            list(pool.map(work, keys))
        with app.state.db.connect() as c:
            ledger = c.execute("""SELECT count(*),coalesce(sum(provider_reported_tokens),0),
              count(*) FILTER(WHERE status IN ('unknown','held','dispatched'))
              FROM ai_operations WHERE operation_type='chat' AND is_simulated=0""").fetchone()
        complete = (
            not stop.is_set()
            and totals["cases"] == len(keys)
            and totals["requests"] == ledger[0]
            and 0 < totals["total_tokens"] == ledger[1] <= cap
            and not ledger[2]
            and plan["candidate"] == fingerprint()
            and plan["harness"] == harness()
            and plan["web"] == web_hashes(web)
        )
        usage = dict(
            total=dict(totals),
            operations=ledger[0],
            ledger_tokens=int(ledger[1]),
            unresolved=ledger[2],
            complete=complete,
            seconds=round(time.monotonic() - started, 2),
            end=stamp(),
            errors=dict(errors),
        )
        save(parent / "transport.json", usage)
        print(usage, flush=True)
    if not complete:
        raise Pause("Review incomplete run; no automatic retries")
    _, fixtures = controls(parent, keys)
    save(parent / "display.json", fixtures)
    print("Interactive controls including post-action", len(fixtures), flush=True)


def seal(name: str, web: Path) -> None:
    dest, plan, _ = plan_for(name)
    verify_receipts(dest, plan)
    if web_hashes(web) != plan["web"]:
        raise Pause("Changed UI")
    mapping, fixtures = controls(dest, plan["ids"])
    if read(dest / "display.json") != fixtures:
        raise Pause("Replay input mismatch")
    records = []
    if fixtures:
        for line in (dest / "browser.log").read_text(encoding="utf-8-sig").splitlines():
            if not line.startswith("RENDER_RESULT "):
                continue
            x = json.loads(line.split(" ", 1)[1])
            if x["id"] not in mapping or mapping.pop(x["id"])[2] != x["kind"]:
                raise Pause("Wrong or duplicate browser event")
            records.append(x)
    if mapping:
        raise Pause("Missing browser events")
    evidence = dict(
        plan=digest(dest / "plan.json"),
        transport=digest(dest / "transport.json"),
        records={k: digest(dest / (k + ".json")) for k in plan["ids"]},
        fixture=digest(dest / "display.json"),
        browser=digest(dest / "browser.log") if fixtures else None,
        events=records,
        utc=stamp(),
    )
    save(dest / "observations.json", evidence)
    print(
        "Browser",
        sum(x["passed"] is True for x in records),
        "/",
        len(records),
        "Observations",
        digest(dest / "observations.json"),
    )


def report(name: str, limit: int) -> Row:
    if limit < 0:
        raise ValueError("Invalid batch count")
    dest, plan, index = plan_for(name)
    usage = verify_receipts(dest, plan)
    keys = plan["ids"]
    events = browser_results(dest, keys)
    if limit:
        calibration()
    grades, repeat = batches(dest, keys, limit)
    conflicts = [k for k in repeat if repeat[k]["passed"] != grades[k]["passed"]]
    cases = []
    observed: dict[str, list[int]] = {}
    for k in keys:
        v = dict(grades.get(k, {}))
        if k in conflicts or repeat.get(k, {}).get("review"):
            v["review"] = True
        c = read(DIR / k / "input.json")
        row = evaluate(
            c, read(DIR / k / "oracle.json"), read(dest / (k + ".json")), v, index[k]["flags"], events[k]
        )
        called = [t for t in read(dest / (k + ".json"))["turns"] if t["calls"]]
        row["checks"]["parsed"] = bool(
            row["checks"]["completed"]
            and row["checks"]["parsed"]
            and all(t["observed"].get("provider_complete") is True for t in called)
        )
        if not row["checks"]["parsed"]:
            row["pass"] = row["passed"] = False
            row["metrics"]["task_completion_rate"] = [0, 1]
        row.update(id=k, group=c["group"])
        for check in (
            "completed",
            "ledger",
            "parsed",
            "selection",
            "execution",
            "after_action",
            "action_render",
            "memory",
            "required_evidence",
            "render",
        ):
            if check in row["checks"]:
                pair = observed.setdefault(check, [0, 0])
                pair[0] += int(row["checks"][check])
                pair[1] += 1
        cases.append(row)
    scored = [x for x in cases if x["scored"]]
    full = plan["cohort"] == "full" and len(scored) == 300
    summary = aggregate(cases) if full else None
    if summary is not None:
        if len(repeat) != P["batch"] or conflicts:
            summary["blockers"].append("repeat")
        for key in ("parsed", "all_rendered", "action_render"):
            if any(not x["checks"].get(key, True) for x in cases):
                summary["blockers"].append(key)
    return dict(
        as_of=stamp(),
        scope="DEV only",
        name=name,
        cohort=plan["cohort"],
        candidate=plan["candidate"],
        dataset=P["dataset"],
        rubric=P["version"],
        judge=P["model"],
        reasoning=P["reasoning"],
        observations=digest(dest / "observations.json"),
        count=len(keys),
        judged=len(scored),
        semantic=sum(x["checks"]["semantic"] for x in scored),
        combined=sum(x["pass"] for x in scored),
        repeated=len(repeat),
        conflicts=conflicts,
        repeat_mae=sum(abs(grades[k]["score"] - v["score"]) for k, v in repeat.items()) / len(repeat)
        if repeat
        else None,
        review=[x["id"] for x in scored if x["review"]],
        summary=summary,
        usage=usage,
        partial=summarize(scored) if scored else None,
        observed=observed,
        cases=cases,
    )


def main() -> None:
    global POLICY, JUDGE_POLICY, P
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--judge-revision", choices=PROFILES, default="6.1")
    action = parser.add_subparsers(dest="action", required=True)
    infer = action.add_parser("infer")
    infer.add_argument("--cohort", required=True)
    infer.add_argument("--online-tokens", type=int, required=True)
    infer.add_argument("--workers", type=int, default=5)
    infer.add_argument("--web", type=Path, required=True)
    replay = action.add_parser("seal")
    replay.add_argument("--web", type=Path, required=True)
    replay.add_argument("--dev", required=True)
    check = action.add_parser("report")
    check.add_argument("--dev", required=True)
    check.add_argument("--batches", type=int, default=0)
    args = parser.parse_args()
    observations, judge = PROFILES[args.judge_revision]
    POLICY = Path(f"eval/chat/{observations}.json")
    JUDGE_POLICY = Path(f"eval/chat/{judge}.json")
    P = read(JUDGE_POLICY)
    if read(POLICY)["dataset"] != P["dataset"] or read(POLICY)["rubric"] != P["version"]:
        raise Pause("Observation policy mismatch")
    if args.action == "infer":
        if args.cohort not in read(POLICY)["cohorts"]:
            parser.error(f"Unknown cohort for blind-{args.judge_revision}: {args.cohort}")
        run(args.cohort, args.online_tokens, args.web, args.workers)
    elif args.action == "seal":
        seal(args.dev, args.web)
    else:
        with exclusive():
            result = report(args.dev, args.batches)
            label = "diagnostic-" + result["as_of"].replace(":", "_") + ".json"
            save(ROOT / args.dev / label, result)
            print(
                json.dumps(
                    {k: v for k, v in result.items() if k not in ("cases", "summary", "partial", "usage")}
                )
            )


if __name__ == "__main__":
    try:
        main()
    except Pause as e:
        raise SystemExit(str(e)) from None
