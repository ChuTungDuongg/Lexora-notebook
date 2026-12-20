"""Paired DEV diagnostic on every image and diagram, with frozen browser and provider records."""

import argparse
import json
import re
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from scripts.chat_codex_cli import Pause
from scripts.chat_codex_judge import read, save, stamp
from scripts.chat_eval import fingerprint
from scripts.chat_grade_teaching import batches, compare
from scripts.chat_grade_v5 import P, calibration, exclusive
from scripts.chat_judge_v4 import order
from scripts.chat_luna import MODEL, evaluation
from scripts.chat_observe import install
from scripts.chat_observe_v5 import record
from scripts.chat_report_v5 import compute, render_cases, visual_checks
from scripts.chat_run_v5 import attempt, dependencies
from scripts.chat_v5 import DIR, ROOT, digest, directory, verify

Row = dict[str, Any]
SPEC = dict(
    version="visual-paired-1",
    scope="All 30 group 6 and all 30 group 8 DEV dialogues, in the same order as the baseline.",
    semantic="Use unchanged blind-5.1. Review blocks automatic pass. Compare matched graded pairs only.",
    behavior="Use every turn, include failures. Require matching visible, interactive browser events for "
    "every control, including route navigation for branched diagrams. No credit for stated capability.",
    observation="Record provider usage independently of parsing. Malformed output never counts as delivered.",
    qualification="DEV diagnostic only. No merging of candidates.",
)


def web_hashes(web: Path) -> Row:
    files = [
        web / "chat-browser-qa.mjs",
        web / "package-lock.json",
        web / "package.json",
        *(web / "src/components/chat").rglob("*.tsx"),
        *(web / "src/lib").glob("chat*.ts"),
    ]
    if not any(f.name == "ChatBlockRenderer.tsx" for f in files):
        raise ValueError("Expected web application")
    return {f.relative_to(web).as_posix(): digest(f) for f in sorted(files)}


def runner() -> Row:
    return dependencies() | {
        p.name: digest(p) for p in (Path(__file__), Path("scripts/chat_grade_teaching.py"))
    }


def baseline(name: str) -> tuple[list[str], Row]:
    parent = directory(name)
    index = verify()
    plan = read(parent / "plan.json")
    ids = order(index, plan["ids"])
    keys = [k for k in ids if index[k]["group"] in (6, 8)]
    if (
        ids != plan["ids"]
        or len(ids) != 300
        or len(keys) != 60
        or plan["harness"] != dependencies()
        or not read(parent / "transport.json")["complete"]
        or plan["model"] != MODEL
    ):
        raise ValueError("Expected complete frozen baseline")
    hashes = {k: digest(parent / (k + ".json")) for k in keys}
    if any(hashes[k] != read(parent / (k + ".done"))["digest"] for k in keys):
        raise ValueError("Baseline checkpoint mismatch")
    return keys, hashes


def trace(app: Any, attempt_id: str, request: bytes, response: Row) -> None:
    record(app, attempt_id, request, response)
    plans = app.state.dev_plans
    parsed = attempt_id in plans
    usage = response.get("usage") or {}
    observed = plans.setdefault(attempt_id, dict(usage=usage.get("total_tokens")))
    # Never store raw provider output, images, headers, IDs, or exception strings.
    reason = (response.get("incomplete_details") or {}).get("reason")
    observed.update(
        decision_parsed=parsed,
        output_tokens=usage.get("output_tokens"),
        truncated=reason == "max_output_tokens",
        provider_complete=response.get("status") == "completed",
    )


def run(name: str, web: Path, cap: int) -> None:
    keys, previous = baseline(name)
    if cap <= 0:
        raise ValueError("Positive cap required")
    directory_name = "visual-" + uuid4().hex
    dest = ROOT / directory_name
    dest.mkdir()
    print(directory_name, flush=True)
    candidate = fingerprint()
    archive = dest / "candidate-sources.zip"
    with ZipFile(archive, "x", compression=ZIP_DEFLATED) as z:
        for f in [
            *Path("backend").rglob("*.py"),
            *Path("backend/migrations").glob("*.sql"),
            Path("requirements-web.txt"),
        ]:
            z.write(f, f.as_posix())
    plan = dict(
        dataset=read(DIR / "manifest.json"),
        model=MODEL,
        ids=keys,
        baseline=name,
        baseline_hashes=previous,
        spec=SPEC,
        harness=runner(),
        candidate=candidate,
        web=web_hashes(web),
        cap=cap,
        archive=digest(archive),
        start=stamp(),
    )
    save(dest / "plan.json", plan)
    lock, stop = threading.Lock(), threading.Event()
    totals: Counter[str] = Counter()
    with evaluation(cap) as app:
        install(app)
        send = app.state.chat.provider.transport

        def meter(key: str, body: bytes, attempt_id: str) -> tuple[int, bytes]:
            try:
                status, raw = send(key, body, attempt_id)
                response = json.loads(raw)
                trace(app, attempt_id, body, response)
                usage = response.get("usage") or {}
                with lock:
                    totals["requests"] += 1
                    for field in ("total_tokens", "input_tokens", "output_tokens"):
                        totals[field] += usage.get(field, 0)
                    if status != 200 or response.get("model") != MODEL or not usage.get("total_tokens"):
                        stop.set()
                return status, raw
            except Exception:
                stop.set()
                raise

        app.state.chat.provider.transport = meter

        def work(k: str) -> None:
            if stop.is_set():
                return
            save(dest / (k + ".started"), dict(id=k, time=stamp()))
            output = dest / (k + ".json")
            result = attempt(app, DIR / k, output, stop)
            save(dest / (k + ".done"), dict(digest=digest(output)))
            with lock:
                totals["cases"] += 1
                totals["turns"] += len(result["turns"])
                totals["failed"] += int(result["status"] != "ok")
                if totals["cases"] % 10 == 0:
                    print(dict(totals), flush=True)
                if totals["cases"] >= 5 and totals["cases"] == totals["failed"]:
                    stop.set()

        with ThreadPoolExecutor(5) as pool:
            list(pool.map(work, keys))
        with app.state.db.connect() as c:
            calls, cost, unknown = c.execute("""SELECT count(*),coalesce(sum(provider_reported_tokens),0),
              count(*) FILTER(WHERE status IN ('unknown','held','dispatched'))
              FROM ai_operations WHERE operation_type='chat' AND is_simulated=0""").fetchone()
        complete = (
            not stop.is_set()
            and totals["cases"] == 60
            and totals["requests"] == calls
            and 0 < totals["total_tokens"] == cost <= cap
            and not unknown
            and fingerprint() == candidate
            and plan["harness"] == runner()
            and plan["web"] == web_hashes(web)
        )
        summary = dict(
            total=dict(totals),
            ledger=int(cost),
            operations=calls,
            unresolved=unknown,
            complete=complete,
            finish=stamp(),
        )
        save(dest / "transport.json", summary)
        print(summary, flush=True)
    if not complete:
        raise Pause("Review incomplete run")
    _, fixtures = render_cases(dest, keys)
    save(dest / "display.json", fixtures)
    print("Replay controls", len(fixtures), flush=True)


def report(name: str, web: Path, limit: int) -> Row:
    if not re.fullmatch(r"visual-[a-f0-9]{32}", name) or limit < 0:
        raise ValueError("Invalid visual diagnostic")
    dest = ROOT / name
    if dest.resolve() != dest or (dest / P["version"]).resolve() != dest / P["version"]:
        raise ValueError("Unexpected location")
    plan = read(dest / "plan.json")
    keys, prev = baseline(plan["baseline"])
    usage = read(dest / "transport.json")
    if (
        plan["dataset"] != read(DIR / "manifest.json")
        or plan["spec"] != SPEC
        or plan["harness"] != runner()
        or plan["model"] != MODEL
        or plan["web"] != web_hashes(web)
        or keys != plan["ids"]
        or prev != plan["baseline_hashes"]
        or plan["archive"] != digest(dest / "candidate-sources.zip")
        or not usage["complete"]
        or usage["unresolved"]
        or usage["operations"] != usage["total"]["requests"]
        or usage["ledger"] != usage["total"]["total_tokens"]
        or any(digest(dest / (k + ".json")) != read(dest / (k + ".done"))["digest"] for k in keys)
    ):
        raise Pause("Invalid visual snapshot")
    mapping, fixtures = render_cases(dest, keys)
    if read(dest / "display.json") != fixtures:
        raise Pause("Unexpected replay inputs")
    events: dict[str, list[Row]] = {k: [] for k in keys}
    for line in (dest / "browser.log").read_text(encoding="utf-8-sig").splitlines():
        if line.startswith("RENDER_RESULT "):
            item = json.loads(line.split(" ", 1)[1])
            k, i, kind = mapping.pop(item["id"])
            if kind != item["kind"]:
                raise Pause("Unexpected render type")
            events[k].append(dict(item, index=i))
    if limit:
        calibration()
    grades, repeat = batches(dest, keys, limit)
    index = verify()
    old = compute(plan["baseline"])
    prior = {r["id"]: r for r in old["cases"] if r["id"] in keys}
    conflicts = [k for k in repeat if grades[k]["passed"] != repeat[k]["passed"]]
    review = [
        k for k, v in grades.items() if k in conflicts or v["review"] or repeat.get(k, {}).get("review")
    ]
    scored = {}
    for k in keys:
        verdict = dict(grades[k], review=k in review) if k in grades else {}
        scored[k] = visual_checks(
            read(DIR / k / "input.json"),
            read(DIR / k / "oracle.json"),
            read(dest / (k + ".json")),
            verdict,
            index[k]["flags"],
            events[k],
        )
    checks = {}
    for metric in ("visual", "render", "ledger", "completed", "all_rendered"):
        counts = []
        for side in (prior, scored):
            active = [r["checks"][metric] for r in side.values() if metric in r["checks"]]
            counts.append([sum(active), len(active)])
        checks[metric] = counts
    return dict(
        name=name,
        as_of=stamp(),
        candidate=plan["candidate"],
        dataset=P["dataset"],
        judge=P["model"],
        reasoning=P["reasoning"],
        rubric=P["version"],
        qualification=SPEC["qualification"],
        judged=len(grades),
        combined=sum(r["pass"] for r in scored.values()),
        semantic=sum(r["checks"]["semantic"] for r in scored.values()),
        matched=compare(
            {k: r["pass"] for k, r in prior.items() if r["scored"]}, {k: scored[k]["pass"] for k in grades}
        ),
        repeated=len(repeat),
        conflicts=conflicts,
        review=review,
        repeat_mae=sum(abs(grades[k]["score"] - v["score"]) for k, v in repeat.items()) / len(repeat)
        if repeat
        else None,
        checks=checks,
        render_missing=len(mapping),
        cases=scored,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", required=True, type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--baseline")
    group.add_argument("--report")
    parser.add_argument("--online-tokens", type=int, default=0)
    parser.add_argument("--batches", type=int, default=0)
    args = parser.parse_args()
    if args.baseline and not args.batches:
        run(args.baseline, args.web, args.online_tokens)
    elif args.report and not args.online_tokens:
        with exclusive():
            result = report(args.report, args.web, args.batches)
            save(ROOT / args.report / ("assessment-" + result["as_of"].replace(":", "_") + ".json"), result)
            print(json.dumps({k: v for k, v in result.items() if k != "cases"}))
    else:
        raise SystemExit("Keep grading and inference separate")
