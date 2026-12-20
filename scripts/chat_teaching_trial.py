"""A separate prospective paired diagnostic on all DEV teaching dialogues. Not a release score."""

import argparse
import json
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4

from scripts.chat_dev import save
from scripts.chat_eval import fingerprint, read
from scripts.chat_luna import MODEL, evaluation
from scripts.chat_observe import install
from scripts.chat_observe_v5 import record
from scripts.chat_run_v5 import attempt, dependencies
from scripts.chat_v5 import DIR, ROOT, digest, directory, verify

Row = dict[str, Any]
SPEC = {
    "name": "teaching-paired-1",
    "scope": "All 30 reviewed DEV group 3 conversations in the same order. Three turns each.",
    "denominator": "One case per conversation. Keep errors and no-quiz results in denominator.",
    "measures": "All turns delivered. At least one inline question with substantive choices. Any enumerator-only choices. Nonempty visual fallback. These are delivery diagnostics only, not semantic grades.",
    "semantic": "Blind DEV grading remains separate. No claim of learning quality from formatting or tool success.",
}


def measures(row: Row) -> Row:
    turns = row.get("turns", [])
    questions = [b for t in turns for b in t.get("render_blocks", []) if b["kind"] == "quick_check"]

    def incomplete(block: Row) -> bool:
        labels = [a["label"].strip() for a in block["data"]["answers"]]
        return all(re.fullmatch(r"[A-F][.)]?", x, re.I) for x in labels)

    return dict(
        delivered=row.get("status") == "ok" and len(turns) == 3 and all(t["reply"].strip() for t in turns),
        quiz=bool(questions),
        missing_options=any(incomplete(b) for b in questions),
        complete_choices=bool(questions) and not any(incomplete(b) for b in questions),
        text_equivalent=bool(questions) and all(b["fallback"].strip() for b in questions),
    )


def run(baseline: str, cap: int) -> None:
    old = directory(baseline)
    idx = verify()
    plan = read(old / "plan.json")
    keys = [k for k in plan["ids"] if idx[k]["group"] == 3]
    if (
        len(keys) != 30
        or len(set(keys)) != 30
        or cap <= 0
        or not read(old / "transport.json")["complete"]
        or any(digest(old / (k + ".json")) != read(old / (k + ".done"))["digest"] for k in keys)
    ):
        raise ValueError("Incomplete or changed baseline")
    out = ROOT / ("practice-" + uuid4().hex)
    out.mkdir()
    print(out.name, flush=True)
    candidate = fingerprint()
    save(
        out / "plan.json",
        dict(
            candidate=candidate,
            baseline=baseline,
            ids=keys,
            model=MODEL,
            dataset=read(DIR / "manifest.json"),
            spec=SPEC,
            cap=cap,
            harness=dependencies() | {Path(__file__).name: digest(Path(__file__))},
            baseline_hashes={k: digest(old / (k + ".json")) for k in keys},
        ),
    )
    stop, lock = threading.Event(), threading.Lock()
    calls = tokens = 0
    with evaluation(cap) as app:
        install(app)
        send = app.state.chat.provider.transport

        def meter(key: str, body: bytes, attempt_id: str) -> tuple[int, bytes]:
            nonlocal calls, tokens
            status, raw = send(key, body, attempt_id)
            reply = json.loads(raw)
            record(app, attempt_id, body, reply)
            count = reply.get("usage", {}).get("total_tokens")
            with lock:
                calls += 1
                if status != 200 or reply.get("model") != MODEL or not count:
                    stop.set()
                else:
                    tokens += count
            return status, raw

        app.state.chat.provider.transport = meter

        def work(k: str) -> None:
            if stop.is_set():
                return
            save(out / (k + ".started"), dict(id=k))
            attempt(app, DIR / k, out / (k + ".json"), stop)
            save(out / (k + ".done"), dict(digest=digest(out / (k + ".json"))))

        with ThreadPoolExecutor(5) as pool:
            list(pool.map(work, keys))
        with app.state.db.connect() as db:
            count, cost, unknown = db.execute("""SELECT count(*),coalesce(sum(provider_reported_tokens),0),
                count(*) FILTER(WHERE status IN ('held','dispatched','unknown'))
                FROM ai_operations WHERE operation_type='chat' AND is_simulated=0""").fetchone()
        usage = dict(
            calls=calls,
            tokens=tokens,
            ledger=int(cost),
            unresolved=unknown,
            complete=not stop.is_set()
            and calls == count == 90
            and tokens == cost
            and not unknown
            and fingerprint() == candidate,
        )
        save(out / "transport.json", usage)
        print(usage, flush=True)
    if not usage["complete"]:
        raise ValueError("Review incomplete candidate record")
    pairs = [
        dict(id=k, before=measures(read(old / (k + ".json"))), after=measures(read(out / (k + ".json"))))
        for k in keys
    ]
    save(out / "paired.json", pairs)
    for metric in pairs[0]["before"]:
        print(metric, *[sum(r[side][metric] for r in pairs) for side in ("before", "after")])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--online-tokens", required=True, type=int)
    args = parser.parse_args()
    run(args.baseline, args.online_tokens)
