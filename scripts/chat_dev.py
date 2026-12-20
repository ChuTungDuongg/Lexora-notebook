"""One immutable, budgeted pass through the dev split. No exam reader or production data."""

import argparse
import json
import logging
import os
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.ingestion.worker import IngestionWorker
from scripts.chat_cases import sha
from scripts.chat_eval import PROTOCOL, audit, dev_index, fingerprint, read
from scripts.chat_luna import MODEL, connect, evaluation
from scripts.chat_observe import exercise, install, observe_turn, remember_provider

Row = dict[str, Any]
ingestion = threading.Lock()


def save(path: Path, value: Any) -> None:
    with path.open("x", encoding="utf8") as f:
        f.write(json.dumps(value, ensure_ascii=False))
        f.flush()
        os.fsync(f.fileno())


def attempt(app: Any, folder: Path, output: Path, stop: threading.Event) -> Row:
    case = read(folder / "input.json")
    client = TestClient(app)
    connect(client)
    db = app.state.db
    stats: Row = dict(group=case["group"], status="partial", turns=[], errors=[], identity=None)
    t0 = time.monotonic()

    def post(name: str, key: str | None = None, **kwargs: Any) -> Row:
        result = client.post("/api/" + name, headers={"Idempotency-Key": key or uuid4().hex}, **kwargs)
        if result.status_code not in (200, 201, 202):
            code = result.json().get("detail", {})
            if isinstance(code, dict) and re.fullmatch(r"[A-Z0-9_]+", str(code.get("code", ""))):
                stats["errors"].append(code["code"])
            raise RuntimeError("Unexpected API status")
        return dict(result.json())

    try:
        uploads = []
        versions = []
        book = None
        for name in case["assets"]:
            if not re.fullmatch(r"[0-9a-f]{32}\.(png|pdf)", name):
                raise ValueError
            path = folder / name
            if path.suffix == ".png":
                uploads.append(
                    post("chat/attachments", files={"file": (name, path.read_bytes(), "image/png")})["id"]
                )
            else:
                if book is None:
                    book = post("notebooks", json={"title": "Synthetic notes"})["id"]
                with ingestion:
                    version = post(
                        f"notebooks/{book}/documents",
                        data={"auto_translate": "false"},
                        files={"file": (name, path.read_bytes(), "application/pdf")},
                    )["version_id"]
                    IngestionWorker(db, app.state.library.storage).process_one_job()
                    versions.append(version)
        scope: Row = {"type": case["scope"]}
        if len(versions) == 1:
            scope["document_version_id"] = versions[0]
        elif versions:
            scope["ids"] = versions
        v3 = "feature" in case
        if v3 and case["feature"] == "preference":
            prefs = client.patch(
                "/api/chat/preferences",
                headers={"Idempotency-Key": uuid4().hex},
                json={"enabled": True, "revision": 0},
            ).json()
            post(
                "chat/memory",
                json={"revision": prefs["revision"], "text": "Dùng ví dụ đơn giản, tránh biệt ngữ."},
            )
        if v3 and case["group"] == 3:
            stats["memory_before"] = client.get("/api/chat/memory").json()
        cid = post("chat/conversations", json={"temporary": case.get("feature") == "temporary"})["id"]
        base = "chat/conversations/" + cid
        run_ids: list[str] = []
        parent = None
        billed = 0
        calls = 0
        for index, text in enumerate(case["turns"]):
            if stop.is_set():
                raise InterruptedError
            data = dict(
                text=text,
                parent_message_id=parent,
                scope=scope,
                attachment_ids=uploads if not index else [],
                confirm_images=bool(uploads and not index),
            )
            key = uuid4().hex
            start = time.monotonic()
            first = post(base + "/turns", key, json=data)
            rid = first["run_id"]
            run_ids.append(rid)
            run = client.get("/api/chat/runs/" + rid).json()
            duration = round(time.monotonic() - start, 3)
            if run["billing_status"] == "unknown":
                stop.set()
                stats["errors"].append("USAGE_UNKNOWN")
                raise RuntimeError
            if run["is_simulated"] or post(base + "/turns", key, json=data)["run_id"] != rid:
                stop.set()
                raise RuntimeError
            calls += int(bool(run["operation_id"]))
            billed += run["usage"]["plan_charged_tokens"] or 0
            parent = run["message_id"]
            history = client.get("/api/" + base + "/messages").json()["items"]
            last = history[-1]
            refs = []
            for citation in last["citations"]:
                hit = client.get("/api/chat/messages/" + last["id"] + "/citations/" + citation["id"]).json()
                refs.append(
                    dict(
                        document=versions.index(hit["document_version_id"]),
                        page=hit["page_number"],
                        excerpt=hit["excerpt"],
                    )
                )
            with db.connect() as c:
                passages = c.execute(
                    "SELECT version_id,ref FROM chat_sources WHERE run_id=%s AND left(id,1)='C' ORDER BY id LIMIT 10",
                    (rid,),
                ).fetchall()
                ranks = []
                for version_id, ref in passages:
                    item = c.execute(
                        "SELECT text FROM document_blocks WHERE id=%s AND document_version_id=%s",
                        (ref["block_id"], version_id),
                    ).fetchone()
                    if item:
                        ranks.append(dict(document=versions.index(version_id), text=item[0]))
            stats["turns"].append(
                dict(
                    status=run["status"],
                    reason=run["reason"],
                    seconds=duration,
                    next_action=run["coverage"].get("next_action"),
                    blocks=[b["kind"] for b in last["blocks"]],
                    reply=last["text"] if last["role"] == "assistant" else "",
                    refs=refs,
                    ranked=ranks,
                    observed=observe_turn(app, rid) if v3 else {},
                    render_blocks=last["blocks"] if case["group"] == 8 and not index else [],
                    tokens=run["usage"]["provider_tokens"],
                    calls=int(bool(run["operation_id"])),
                )
            )
            if run["status"] not in ("completed", "insufficient_evidence"):
                stats["errors"].append(run["reason"] or run["status"])
                break
        ledger = client.get("/api/user/usage").json()
        stats["ledger_ok"] = (
            ledger["total"] == calls
            and sum(op["plan_charged_tokens"] for op in ledger["operations"]) == billed
        )
        if not stats["ledger_ok"]:
            stop.set()
        if v3:
            stats["attempts_ok"] = all(t["observed"]["checked"] for t in stats["turns"] if t["calls"])
            stats["behavior"] = exercise(app, client, post, case, stats, run_ids)
        if "change_identity" in case["actions"]:
            connect(client)
            stats["identity"] = client.get("/api/" + base + "/messages").status_code == 404
        stats["status"] = (
            "ok"
            if not stats["errors"] and stats["ledger_ok"] and stats["identity"] is not False
            else "failed"
        )
    except Exception as exc:
        stats["errors"].append(type(exc).__name__)
    finally:
        client.close()
        stats["elapsed"] = round(time.monotonic() - t0, 3)
        save(output, stats)
    return stats


def run(root: Path, cap: int, workers: int, subset: Path | None = None) -> None:
    if not 1 <= workers <= 12 or cap <= 0:
        raise ValueError("Require budget and 1–12 workers")
    logging.getLogger("backend.database").setLevel(logging.ERROR)
    v4 = root.name == "chat-4-dev"
    v3 = v4 or root.name == "chat-3-dev"
    if v4:
        from scripts.chat_v4 import verify as verify_v4

        records = verify_v4()
    elif v3:
        from scripts.chat_v3 import verify

        records = verify()
    else:
        audit(root, read(PROTOCOL))
        records = dev_index(root, read(root / "manifest.json"))
    ids = sorted(records)
    if subset:
        selected = read(subset)
        if (
            not isinstance(selected, list)
            or not selected
            or not set(selected) <= set(ids)
            or len(selected) != len(set(selected))
        ):
            raise ValueError("Invalid dev subset")
        ids = sorted(selected)
    out = root / ("online-" + uuid4().hex)
    out.mkdir()
    if out.resolve().is_relative_to(Path.cwd().resolve()):
        raise ValueError
    print(out.name, flush=True)
    save(
        out / "plan.json",
        dict(
            candidate=fingerprint(),
            dataset=read(root / "locked" / "manifest.json") if v3 else {},
            harness={
                p.name: sha(p.read_bytes())
                for p in [
                    Path("scripts/" + x + ".py") for x in ("chat_dev", "chat_luna", "chat_v3", "chat_observe")
                ]
                + (
                    [
                        Path("eval/chat/judge-v4.json"),
                        Path("eval/chat/protocol-v4.json"),
                        Path("scripts/chat_v4.py"),
                        Path("scripts/chat_score_v4.py"),
                        Path("scripts/chat_judge_v4.py"),
                        Path("scripts/chat_codex_cli.py"),
                        Path("scripts/chat_codex_judge.py"),
                    ]
                    if v4
                    else [Path("eval/chat/judge-v3.json"), Path("eval/chat/protocol-v3.json")]
                )
            },
            count=len(ids),
            model=MODEL,
            cap=cap,
            ids=ids,
        ),
    )
    total: Counter[str] = Counter()
    errors: Counter[str] = Counter()
    stop = threading.Event()
    lock = threading.Lock()
    start = time.monotonic()
    with evaluation(cap) as app:
        if v3:
            install(app)
        transport = app.state.chat.provider.transport

        def measured(key: str, body: bytes, attempt_id: str) -> tuple[int, bytes]:
            status, raw = transport(key, body, attempt_id)
            response = json.loads(raw)
            if v3:
                remember_provider(app, attempt_id, response)
            usage = response.get("usage") or {}
            tokens = usage.get("total_tokens", 0)
            with lock:
                total["requests"] += 1
                total["tokens"] += tokens
                total["input_tokens"] += usage.get("input_tokens", 0)
                total["output_tokens"] += usage.get("output_tokens", 0)
                total["cached_tokens"] += (usage.get("input_tokens_details") or {}).get("cached_tokens", 0)
                if status != 200:
                    errors["http_" + str(status)] += 1
                    if status in (401, 403, 404, 429) or sum(errors.values()) >= 5:
                        stop.set()
                if status == 200 and (response.get("model") != MODEL or not tokens):
                    stop.set()
            return status, raw

        app.state.chat.provider.transport = measured

        def work(cid: str) -> None:
            if stop.is_set():
                return
            result = attempt(app, root / ("locked" if v3 else "dev") / cid, out / (cid + ".json"), stop)
            with lock:
                total["cases"] += 1
                total["turns"] += len(result["turns"])
                total[result["status"]] += 1
                errors.update(result["errors"])
                if total["cases"] in (1, 5) or total["cases"] % 20 == 0:
                    print(json.dumps(dict(metrics=total, errors=errors)), flush=True)
                if total["cases"] >= 5 and total["ok"] == 0:
                    stop.set()

        with ThreadPoolExecutor(workers) as pool:
            list(pool.map(work, ids))
        with app.state.db.connect() as c:
            ledger = c.execute("""SELECT count(*),coalesce(sum(provider_reported_tokens),0),
                          count(*) FILTER(WHERE status IN ('unknown','held','dispatched'))
                          FROM ai_operations WHERE operation_type='chat' AND is_simulated=0""").fetchone()
            summary = dict(
                total=dict(total),
                errors=dict(errors),
                operations=ledger[0],
                ledger_tokens=int(ledger[1]),
                unresolved=ledger[2],
                candidate_unchanged=fingerprint() == read(out / "plan.json")["candidate"],
                time=round(time.monotonic() - start, 1),
                model=MODEL,
                quality="UNSCORED",
                complete=total["cases"] == len(ids) and not stop.is_set(),
            )
            save(out / "transport.json", summary)
            print(json.dumps(summary), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online-tokens", required=True, type=int)
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--subset", type=Path)
    parser.add_argument("--version", choices=["v2", "v3", "v4"], default="v4")
    options = parser.parse_args()
    run(
        Path.home()
        / ".lexora-eval"
        / {"v2": "chat-2", "v3": "chat-3-dev", "v4": "chat-4-dev"}[options.version],
        options.online_tokens,
        options.workers,
        options.subset,
    )


if __name__ == "__main__":
    main()
