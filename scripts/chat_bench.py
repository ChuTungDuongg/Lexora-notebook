"""Mock transport exercise through the application API. Never consumes an oracle or a real token."""

import json
import subprocess
import sys
import time
from collections import Counter
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.app import create_web_app
from backend.config import WebSettings
from backend.ingestion.worker import IngestionWorker
from backend.security import SESSION_COOKIE_NAME
from scripts.day08_corpus import isolated

Row = dict[str, Any]


def scenario(client: Any, folder: Path, case: Row) -> Row:
    db = client.app.state.db
    sid, csrf = uuid4().hex, uuid4().hex
    user = db.get_or_create_oidc_user(
        "https://evaluation.invalid", sid, sid + "@example.invalid", "Synthetic reader"
    )
    db.create_session(sid, user, csrf, 3600)
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE_NAME, sid)
    client.headers.update({"X-CSRF-Token": csrf})

    def post(path: str, key: str | None = None, **options: Any) -> Row:
        response = client.post("/api/" + path, headers={"Idempotency-Key": key or uuid4().hex}, **options)
        response.raise_for_status()
        return dict(response.json())

    uploads = []
    versions = []
    book = None
    for file in case["assets"]:
        path = folder / file
        if path.parent != folder:
            raise ValueError
        if path.suffix == ".pdf":
            if book is None:
                book = post("notebooks", json={"title": "Reports"})["id"]
            version = post(
                f"notebooks/{book}/documents",
                data={"auto_translate": "false"},
                files={"file": (file, path.read_bytes(), "application/pdf")},
            )["version_id"]
            IngestionWorker(db, client.app.state.library.storage).process_one_job()
            versions.append(version)
        elif path.suffix == ".png":
            uploads.append(
                post("chat/attachments", files={"file": (file, path.read_bytes(), "image/png")})["id"]
            )
        else:
            raise ValueError
    scope: Row = {"type": case["scope"]}
    if len(versions) == 1:
        scope["document_version_id"] = versions[0]
    elif versions:
        scope["ids"] = versions
    cid = post("chat/conversations", json={})["id"]
    route = "chat/conversations/" + cid + "/turns"
    parent = None
    charged = 0
    calls = 0
    statuses = []
    for ix, text in enumerate(case["turns"]):
        body = dict(
            text=text, scope=scope, parent_message_id=parent, attachment_ids=uploads if not ix else []
        )
        key = uuid4().hex
        initial = post(route, key, json=body)
        run = client.get("/api/chat/runs/" + initial["run_id"]).json()
        replay = post(route, key, json=body)
        if replay["run_id"] != run["run_id"] or not run["is_simulated"]:
            raise ValueError
        if run["status"] not in ("completed", "insufficient_evidence"):
            raise RuntimeError(run["status"])
        statuses.append(run["status"])
        calls += int(bool(run["operation_id"]))
        charged += run["usage"]["plan_charged_tokens"]
        parent = run["message_id"]
    history = client.get("/api/chat/conversations/" + cid + "/messages").json()["items"]
    sources = 0
    for message in history:
        for citation in message["citations"]:
            ref = client.get("/api/chat/messages/" + message["id"] + "/citations/" + citation["id"])
            if ref.json()["document_version_id"] not in versions:
                raise ValueError
            sources += 1
    ledger = client.get("/api/user/usage").json()
    if ledger["total"] != calls or sum(x["plan_charged_tokens"] for x in ledger["operations"]) != charged:
        raise ValueError
    return dict(
        turns=len(statuses),
        calls=calls,
        simulated_tokens=charged,
        opened=sources,
        images=len(uploads),
        pdfs=len(versions),
    )


def run(root: Path, records: Row) -> Row:
    total: Counter[str] = Counter()
    failures: Counter[str] = Counter()
    start = time.monotonic()
    with isolated():
        settings = replace(
            WebSettings.from_env(),
            chat_enabled=True,
            chat_sandbox=True,
            chat_research="off",
            chat_online_budget_tokens=0,
            cookie_secure=False,
        )
        if settings.ai_provider_mode != "mock" or settings.ai_online_budget_tokens:
            raise ValueError
        app = create_web_app(settings)
        with TestClient(app) as client:
            import os

            worker = subprocess.Popen(
                [sys.executable, "-m", "backend.chat.worker"], env={**os.environ, "LEXORA_CHAT_SANDBOX": "1"}
            )
            try:
                for _ in range(100):
                    if worker.poll() is not None:
                        raise RuntimeError("Sandbox worker stopped")
                    with app.state.db.connect() as c:
                        if c.execute("SELECT 1 FROM chat_job_worker").fetchone():
                            break
                    time.sleep(0.1)
                else:
                    raise RuntimeError("Sandbox worker unavailable")
                for n, cid in enumerate(records, 1):
                    folder = root / "dev" / cid
                    try:
                        stats = scenario(client, folder, json.loads((folder / "input.json").read_bytes()))
                        total.update(stats)
                        total["http_complete"] += 1
                    except Exception as exc:
                        failures[type(exc).__name__] += 1
                    if n % 25 == 0:
                        print(f"{n}/{len(records)} complete={total['http_complete']}", flush=True)
            finally:
                worker.terminate()
                worker.wait(timeout=10)
    report = dict(
        mode="mock_transport_only",
        attempted=len(records),
        errors=dict(failures),
        metrics=dict(total),
        elapsed_s=round(time.monotonic() - start, 1),
        quality="UNSCORED",
        online_tokens=0,
    )
    (root / "mock-summary.json").write_text(json.dumps(report), encoding="utf8")
    return report
