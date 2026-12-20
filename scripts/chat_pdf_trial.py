"""Paired PDF-only DEV diagnostic. Same locked questions and facts, no acceptance decision."""

import argparse
import json
import re
import time
from contextlib import closing
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.ingestion.worker import IngestionWorker
from scripts.chat_dev import save
from scripts.chat_eval import fingerprint, read
from scripts.chat_judge_v4 import directory
from scripts.chat_luna import MODEL, connect, evaluation
from scripts.chat_observe import observe_turn, remember_provider
from scripts.chat_trace import capture
from scripts.chat_v4 import DIR, ROOT, digest, verify

Row = dict[str, Any]
SPEC = {
    "version": "paired-pdf-1",
    "scope": "DEV groups 4 and 5, all 60 single-turn questions, no exclusions",
    "pair": "Answerable only. Both pre-existing mandatory excerpts in answer AND reopened in original document, correct page. No unknown references.",
    "delta": "Group 5 positive cases whose frozen behavior requires a gap and whose third fact names its value and unit. Require the pair, a single explicit absolute gap and exact unit. Accept percentage points in English or Vietnamese.",
    "negative": "Missing cases. Count explicit insufficient_evidence status with a nonempty refusal and no citations as abstention behavior only.",
    "semantic": "Independent blind-4.1 on original reference, first 10 questions alternating groups 4 and 5 in original DEV order. Repeat first five. No change to prior scores.",
}


def prepare() -> tuple[list[str], Row]:
    index = verify()
    ids = sorted(k for k, v in index.items() if v["group"] in (4, 5))
    gaps = {}
    for k in ids:
        case = read(DIR / k / "input.json")
        truth = read(DIR / k / "oracle.json")
        if len(case["turns"]) != 1 or case["actions"] != ["turn"]:
            raise ValueError("Expected single turn")
        if case["group"] != 5 or truth["missing"] or "chênh" not in truth["behavior"].lower():
            continue
        unit = truth["targets"]["unit"]
        units = ["percentage points", "điểm phần trăm"] if ("percent" in unit or "%" in unit) else [unit]
        fact = truth["facts"][2]
        found = re.findall(r"\b(\d+) (?:" + "|".join(map(re.escape, units)) + r")(?!\w)", fact)
        if len(found) != 1:
            raise ValueError("Ambiguous gap in frozen oracle")
        gaps[k] = dict(value=found[0], units=units)
    if len(ids) != 60 or len(gaps) != 21:
        raise ValueError("Unexpected trial population")
    return ids, gaps


def measure(key: str, record: Row, gaps: Row) -> Row:
    truth = read(DIR / key / "oracle.json")
    turn = record["turns"][0] if record["turns"] else {}
    text = turn.get("reply", "")
    refs = turn.get("refs", [])
    if truth["missing"]:
        return dict(abstain=bool(text.strip() and turn.get("status") == "insufficient_evidence" and not refs))
    valid = {(i, r["page"], r["text"]) for i, doc in enumerate(truth["regions"]) for r in doc}
    actual = {(r["document"], r["page"], r["excerpt"]) for r in refs}
    required = {(v["document"], v["text"]) for v in truth["evidence"]}
    pair = bool(
        len(required) == 2
        and actual <= valid
        and required <= {(i, t) for i, _, t in actual}
        and all(t in text for _, t in required)
    )
    result = dict(pair=pair)
    if key in gaps:
        gap = gaps[key]
        reported = re.findall(r"(?:Absolute difference|Chênh lệch tuyệt đối)\s*=\s*([^\n]+)", text)
        result["delta"] = (
            pair
            and len(reported) == 1
            and reported[0].rstrip(". ") in {gap["value"] + " " + u for u in gap["units"]}
        )
    return result


def infer(app: Any, key: str) -> Row:
    case = read(DIR / key / "input.json")
    with closing(TestClient(app)) as client:
        connect(client)

        def post(url: str, token: str | None = None, **kw: Any) -> Row:
            response = client.post("/api/" + url, headers={"Idempotency-Key": token or uuid4().hex}, **kw)
            response.raise_for_status()
            return dict(response.json())

        book = post("notebooks", json={"title": "Synthetic notes"})["id"]
        versions = []
        for name in case["assets"]:
            version = post(
                f"notebooks/{book}/documents",
                data={"auto_translate": "false"},
                files={"file": (name, (DIR / key / name).read_bytes(), "application/pdf")},
            )["version_id"]
            IngestionWorker(app.state.db, app.state.library.storage).process_one_job()
            versions.append(version)
        scope = dict(type=case["scope"])
        scope.update({"document_version_id": versions[0]} if len(versions) == 1 else {"ids": versions})
        path = "chat/conversations/" + post("chat/conversations", json={})["id"]
        data = dict(text=case["turns"][0], scope=scope)
        token = uuid4().hex
        rid = post(path + "/turns", token, json=data)["run_id"]
        run = client.get("/api/chat/runs/" + rid).json()
        if run["billing_status"] != "settled" or run["is_simulated"]:
            raise RuntimeError("Billing or simulation mismatch")
        if post(path + "/turns", token, json=data)["run_id"] != rid:
            raise RuntimeError("Unexpected replay")
        last = client.get("/api/" + path + "/messages").json()["items"][-1]
        obs = observe_turn(app, rid)
        ledger = client.get("/api/user/usage").json()
        if (
            not obs["checked"]
            or ledger["total"] != 1
            or sum(op["plan_charged_tokens"] for op in ledger["operations"])
            != run["usage"]["plan_charged_tokens"]
        ):
            raise RuntimeError("Ledger mismatch")
        with app.state.db.connect() as c:
            rows = c.execute(
                """SELECT s.version_id,b.text FROM chat_sources s JOIN document_blocks b
              ON b.document_version_id=s.version_id AND b.id=s.ref->>'block_id'
              WHERE s.run_id=%s AND left(s.id,1)='C' ORDER BY s.id LIMIT 10""",
                (rid,),
            ).fetchall()
        payload = (
            capture(client, last, versions)
            if last["role"] == "assistant"
            else dict(reply="", refs=[], render_blocks=[])
        )
        turn = dict(
            **payload,
            observed=obs,
            status=run["status"],
            calls=1,
            tokens=run["usage"]["provider_tokens"],
            ranked=[dict(document=versions.index(v), text=t) for v, t in rows],
        )
        ok = run["status"] in ("completed", "insufficient_evidence")
        return dict(
            group=case["group"],
            turns=[turn],
            attempts_ok=True,
            ledger_ok=True,
            identity=None,
            status="ok" if ok else "failed",
            errors=[] if ok else [run.get("reason")],
        )


def launch(before: str, cap: int) -> None:
    ids, gaps = prepare()
    base = directory(before)
    if not read(base / "transport.json")["complete"] or not set(ids) <= set(read(base / "plan.json")["ids"]):
        raise ValueError("Incomplete baseline")
    out = ROOT / ("online-" + uuid4().hex)
    out.mkdir()
    print(out.name, flush=True)
    harness = {
        p.name: digest(p)
        for p in [
            Path(__file__),
            Path("scripts/chat_trace.py"),
            Path("scripts/chat_luna.py"),
            Path("scripts/chat_observe.py"),
            Path("scripts/chat_judge_v4.py"),
            Path("scripts/chat_codex_cli.py"),
            Path("scripts/chat_codex_judge.py"),
            Path("scripts/chat_score_v4.py"),
        ]
    }
    candidate = fingerprint()
    save(
        out / "plan.json",
        dict(
            candidate=candidate,
            dataset=read(DIR / "manifest.json"),
            model=MODEL,
            harness=harness,
            cap=cap,
            ids=ids,
            count=len(ids),
            baseline=before,
            spec=SPEC,
            gaps=gaps,
            baseline_hashes={k: digest(base / (k + ".json")) for k in ids},
        ),
    )
    total = 0
    calls = 0
    started = time.monotonic()
    with evaluation(cap) as app:
        app.state.dev_plans = {}
        original = app.state.chat.provider.transport

        def measured(secret: str, body: bytes, attempt: str) -> tuple[int, bytes]:
            nonlocal total, calls
            status, raw = original(secret, body, attempt)
            obj = json.loads(raw)
            calls += 1
            remember_provider(app, attempt, obj)
            if obj.get("model") == MODEL:
                total += (obj.get("usage") or {}).get("total_tokens", 0)
            return status, raw

        app.state.chat.provider.transport = measured
        try:
            for i, k in enumerate(ids, 1):
                try:
                    record = infer(app, k)
                except Exception as exc:
                    save(out / (k + ".json"), dict(status="error", errors=[type(exc).__name__], turns=[]))
                    raise
                save(out / (k + ".json"), record)
                if i != calls or total <= 0:
                    raise RuntimeError("Unexpected provider calls")
                if i == 1 or i % 10 == 0:
                    print("saved", i, "tokens", total, flush=True)
        finally:
            with app.state.db.connect() as db:
                n, tokens, pending = db.execute("""SELECT count(*),coalesce(sum(provider_reported_tokens),0),
                count(*) filter(where status in ('unknown','held','dispatched'))
                FROM ai_operations WHERE operation_type='chat' AND is_simulated=0""").fetchone()
            summary = dict(
                complete=n == calls == len(ids) and total == tokens and not pending,
                candidate_unchanged=fingerprint() == candidate,
                operations=n,
                unresolved=pending,
                ledger_tokens=int(tokens),
                model=MODEL,
                total=dict(requests=calls, tokens=total),
                time=round(time.monotonic() - started, 1),
            )
            save(out / "transport.json", summary)
            print(summary, flush=True)
    if not summary["complete"] or not summary["candidate_unchanged"]:
        raise RuntimeError("Incomplete")
    report(out.name)


def report(name: str) -> None:
    d = directory(name)
    plan = read(d / "plan.json")
    base = directory(plan["baseline"])
    ids, gaps = prepare()
    if (
        ids != plan["ids"]
        or gaps != plan["gaps"]
        or plan["spec"] != SPEC
        or digest(Path(__file__)) != plan["harness"][Path(__file__).name]
    ):
        raise RuntimeError("Frozen comparison changed")
    rows: list[Row] = []
    for k in ids:
        if digest(base / (k + ".json")) != plan["baseline_hashes"][k]:
            raise RuntimeError("Baseline changed")
        rows.append(
            dict(
                id=k,
                before=measure(k, read(base / (k + ".json")), gaps),
                after=measure(k, read(d / (k + ".json")), gaps),
            )
        )
    for metric in ["pair", "delta", "abstain"]:
        cohort = [(x["before"][metric], x["after"][metric]) for x in rows if metric in x["before"]]
        print(
            metric,
            len(cohort),
            "before",
            sum(a for a, b in cohort),
            "after",
            sum(b for a, b in cohort),
            "gains",
            sum(not a and b for a, b in cohort),
            "losses",
            sum(a and not b for a, b in cohort),
        )
    if not (d / "paired.json").exists():
        save(d / "paired.json", rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline")
    parser.add_argument("--online-tokens", type=int)
    parser.add_argument("--report")
    args = parser.parse_args()
    if args.report:
        report(args.report)
    elif args.baseline and args.online_tokens:
        launch(args.baseline, args.online_tokens)
    else:
        print(len(prepare()[0]), "DEV cases, no model calls")
