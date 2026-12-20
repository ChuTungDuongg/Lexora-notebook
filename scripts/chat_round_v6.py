"""Prospective DEV execution with real provider receipts, post-action messages and pinned UI replay."""

import argparse
import json
import logging
import re
import threading
import time
from collections import Counter
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from scripts import chat_run_v5 as base
from scripts.chat_codex_cli import Pause
from scripts.chat_codex_judge import digest as data_digest
from scripts.chat_codex_judge import read, stamp
from scripts.chat_dev import save
from scripts.chat_eval import fingerprint
from scripts.chat_grade_teaching import batches
from scripts.chat_grade_v5 import P, calibration, exclusive
from scripts.chat_judge_v4 import order
from scripts.chat_luna import MODEL, evaluation
from scripts.chat_observe import install
from scripts.chat_observe_v5 import exercise
from scripts.chat_report_v5 import render_cases, visual_checks
from scripts.chat_score_v4 import aggregate, summarize
from scripts.chat_trace import capture
from scripts.chat_v5 import DIR, ROOT, digest, verify
from scripts.chat_visual_trial import trace, web_hashes

Row = dict[str, Any]
POLICY = Path("eval/chat/observations-v6.json")


def harness() -> Row:
    return base.dependencies() | {
        p.name: digest(p)
        for p in (
            Path(__file__),
            POLICY,
            Path("scripts/chat_grade_teaching.py"),
            Path("scripts/chat_visual_trial.py"),
        )
    }


def cohort(index: Row, name: str) -> list[str]:
    policy = read(POLICY)
    groups = policy["cohorts"][name]
    keys = order(index, sorted(index))
    subset = [k for k in keys if index[k]["group"] in groups]
    if len(subset) != len(groups) * 30 or len(set(subset)) != len(subset):
        raise ValueError("Incomplete cohort")
    return subset


def after_click(client: Any, base_path: str, previous: Row, event: str) -> Row:
    # Read the existing thread. Do not create any extra tool invocation.
    history = client.get("/api/" + base_path + "/messages").json()
    items = history["items"]
    before = previous["items"][-1]
    added = items[len(previous["items"]) :]
    denied = event == "reject"
    if len(added) != (1 if denied else 2):
        raise ValueError("Unexpected post-action messages")
    click = added[0]
    chat = history["conversation"]
    if (
        chat["id"] != previous["conversation"]["id"]
        or previous["conversation"]["last_message_id"] != before["id"]
        or before["role"] != "assistant"
        or click["role"] != "user"
        or click["parent_message_id"] != before["id"]
        or chat["last_message_id"] != added[-1]["id"]
        or click["run_id"] == before["run_id"]
    ):
        raise ValueError("Unbound user action")
    run = client.get("/api/chat/runs/" + click["run_id"]).json()
    if (
        run["conversation_id"] != chat["id"]
        or run["run_id"] != click["run_id"]
        or run["status"] != ("cancelled" if denied else "completed")
        or run["operation_id"] is not None
    ):
        raise ValueError("Unexpected post-action state")
    observation: Row = dict(
        user_action=event,
        status=run["status"],
        same_thread=True,
        no_provider_operation=True,
        reply="",
        render_blocks=[],
        refs=[],
    )
    if not denied:
        reply = added[-1]
        if (
            reply["run_id"] != click["run_id"]
            or reply["parent_message_id"] != click["id"]
            or reply["id"] != run["message_id"]
            or not reply["text"].strip()
        ):
            raise ValueError("Missing post-action answer")
        observation.update(capture(client, reply, []))
    return observation


def observed_exercise(
    app: Any, client: Any, post: Any, case: Row, stats: Row, run_ids: list[str], base: str
) -> Row:
    event = case["actions"][-1]
    pending = event in ("approve", "reject", "run_analysis")
    previous = client.get("/api/" + base + "/messages").json() if pending else None
    result = exercise(app, client, post, case, stats, run_ids, base)
    if previous and result.get("done"):
        try:
            result["after_user_action"] = after_click(client, base, previous, event)
        except (ValueError, KeyError, IndexError, TypeError) as error:
            result["post_action_error"] = type(error).__name__
    return result


@contextmanager
def instrument() -> Iterator[None]:
    """Use the sealed DEV runner and add one read-only observer during this dedicated process."""
    if base.exercise is not exercise:
        raise RuntimeError("Observer already attached")
    base.exercise = observed_exercise
    try:
        yield
    finally:
        base.exercise = exercise


def snapshot(dest: Path, web: Path) -> Row:
    web_files = web_hashes(web)
    path = dest / "candidate-sources.zip"
    with ZipFile(path, "x", compression=ZIP_DEFLATED) as archive:
        for f in sorted(
            [
                *Path("backend").rglob("*.py"),
                *Path("backend/migrations").glob("*.sql"),
                Path("requirements-web.txt"),
                Path("scripts/chat_cases.py"),
            ]
        ):
            archive.write(f, f.as_posix())
        for name in web_files:
            archive.write(web / name, "frontend/web/" + name)
    return dict(candidate=fingerprint(), archive=digest(path), web=web_files)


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


def controls(dest: Path, keys: list[str]) -> tuple[Row, list[Row]]:
    mapping, fixtures = render_cases(dest, keys)
    for k in keys:
        row = read(dest / (k + ".json"))
        outcome = row.get("behavior", {}).get("after_user_action", {})
        blocks = outcome.get("render_blocks", [])
        for i, b in enumerate(blocks):
            if b["kind"] == "text":
                continue
            alias = data_digest([dest.name, k, "after_user_action", i, blocks])[:20]
            if alias in mapping:
                raise ValueError("Repeated replay ID")
            mapping[alias] = (k, -1, b["kind"])
            fixtures.append(dict(id=alias, expected_kind=b["kind"], blocks=blocks))
    return mapping, fixtures


def verify_receipts(dest: Path, plan: Row) -> Row:
    usage = read(dest / "transport.json")
    calls = tokens = turn_count = 0
    for k in plan["ids"]:
        path = dest / (k + ".json")
        if not (dest / (k + ".started")).is_file() or digest(path) != read(dest / (k + ".done"))["digest"]:
            raise Pause("Missing or changed response")
        for t in read(path)["turns"]:
            calls += t["calls"]
            tokens += t["tokens"] or 0
            turn_count += 1
    if (
        not usage["complete"]
        or usage["unresolved"]
        or usage["total"]["cases"] != len(plan["ids"])
        or turn_count != usage["total"]["turns"]
        or not 0 < tokens == usage["total"]["total_tokens"] == usage["ledger_tokens"] <= plan["cap"]
        or not calls == usage["total"]["requests"] == usage["operations"]
    ):
        raise Pause("Ledger and observed attempts disagree")
    return dict(usage)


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


def browser_results(dest: Path, keys: list[str]) -> dict[str, list[Row]]:
    evidence = read(dest / "observations.json")
    mapping, fixtures = controls(dest, keys)
    if (
        evidence["plan"] != digest(dest / "plan.json")
        or evidence["transport"] != digest(dest / "transport.json")
        or evidence["fixture"] != digest(dest / "display.json")
        or read(dest / "display.json") != fixtures
        or evidence["records"] != {k: digest(dest / (k + ".json")) for k in keys}
        or evidence["browser"] != (digest(dest / "browser.log") if fixtures else None)
    ):
        raise Pause("Changed observations")
    events = []
    if fixtures:
        events = [
            json.loads(line.split(" ", 1)[1])
            for line in (dest / "browser.log").read_text(encoding="utf-8-sig").splitlines()
            if line.startswith("RENDER_RESULT ")
        ]
    if evidence["events"] != events:
        raise Pause("Changed event set")
    replay: dict[str, list[Row]] = {k: [] for k in keys}
    for x in events:
        k, i, kind = mapping.pop(x["id"])
        if kind != x["kind"]:
            raise Pause("Wrong browser event")
        replay[k].append(dict(x, index=i))
    if mapping:
        raise Pause("Unrecorded controls")
    return replay


def evaluate(c: Row, o: Row, r: Row, v: Row, flags: list[str], events: list[Row]) -> Row:
    verdict = visual_checks(c, o, r, v, flags, [x for x in events if x["index"] >= 0])
    checks, metrics = verdict["checks"], verdict["metrics"]
    turns = r.get("turns", [])
    checks["parsed"] = all(
        t["observed"].get("decision_parsed") is True and not t["observed"].get("truncated")
        for t in turns
        if t["calls"]
    )
    if "tools" in flags:
        post = r.get("behavior", {}).get("after_user_action", {})
        reject = c["actions"][-1] == "reject"
        blocks = post.get("render_blocks", [])
        outcome = [x for x in events if x["index"] == -1]
        expected = [b["kind"] for b in blocks if b["kind"] != "text"]
        checks["after_action"] = bool(
            post.get("user_action") == c["actions"][-1]
            and post.get("same_thread") is True
            and post.get("no_provider_operation") is True
            and post.get("status") == ("cancelled" if reject else "completed")
            and (
                (reject and not blocks and post.get("reply") == "")
                or (
                    not reject
                    and blocks
                    and post.get("reply", "").strip()
                    and post["reply"] == "\n\n".join(b["fallback"] for b in blocks)
                )
            )
        )
        checks["action_render"] = bool(
            sorted(expected) == sorted(x["kind"] for x in outcome)
            and all(all(x.get(k) is True for k in ("visible", "interactive", "passed")) for x in outcome)
        )
        if expected:
            metrics["action_controls"] = [sum(x["passed"] is True for x in outcome), len(expected)]
    passed = all(checks.values()) and verdict["critical_errors"] == 0
    verdict["pass"] = verdict["passed"] = passed
    metrics["task_completion_rate"] = [int(passed), 1]
    return verdict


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
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_subparsers(dest="action", required=True)
    infer = action.add_parser("infer")
    infer.add_argument("--cohort", choices=list(read(POLICY)["cohorts"]), required=True)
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
    if args.action == "infer":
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
