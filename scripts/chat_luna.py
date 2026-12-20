"""Opt-in provider probes on an isolated schema. No credentials, raw prompts or answers in output."""

import argparse
import io
import json
import os
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.admin_ops.keys import KEY_ALIASES
from backend.app import create_web_app
from backend.config import WebSettings
from backend.ingestion.worker import IngestionWorker
from backend.security import SESSION_COOKIE_NAME
from scripts.chat_cases import pdf
from scripts.day08_corpus import isolated
from scripts.day09_luna import MODEL, load_key


def connect(client: Any) -> None:
    db = client.app.state.db
    sid, csrf = uuid4().hex, uuid4().hex
    user = db.get_or_create_oidc_user(
        "https://evaluation.invalid", sid, sid + "@example.invalid", "Synthetic reader"
    )
    db.create_session(sid, user, csrf, 3600)
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE_NAME, sid)
    client.headers.update({"X-CSRF-Token": csrf})


@contextmanager
def evaluation(cap: int) -> Iterator[Any]:
    if cap <= 0:
        raise SystemExit("Set a positive per-invocation budget")
    with isolated():
        env = {k: v for k, v in os.environ.items() if k not in KEY_ALIASES.values()}
        env["LEXORA_CHAT_SANDBOX"] = "1"
        load_key(Path(os.environ["LOCALAPPDATA"]) / "LexoraDay09")
        settings = replace(
            WebSettings.from_env(),
            chat_enabled=True,
            chat_multi_agent=True,
            chat_sandbox=True,
            chat_image_verified=True,
            vision_patch_multiplier=10,
            ai_provider_mode="luna",
            ai_luna_model_verified=True,
            ai_luna_model_id=MODEL,
            ai_online_budget_tokens=cap,
            chat_online_budget_tokens=cap,
            cookie_secure=False,
            chat_research="fixture",
        )
        app = create_web_app(settings)
        with TestClient(app):
            worker = subprocess.Popen([sys.executable, "-m", "backend.chat.worker"], env=env)
            try:
                for _ in range(200):
                    if worker.poll() is not None:
                        raise RuntimeError("Sandbox stopped")
                    with app.state.db.connect() as c:
                        if c.execute("SELECT 1 FROM chat_job_worker").fetchone():
                            break
                    time.sleep(0.15)
                else:
                    raise RuntimeError("Sandbox unavailable")
                yield app
            finally:
                worker.terminate()
                worker.wait(timeout=10)


def check(app: Any) -> None:
    client = TestClient(app)
    connect(client)
    transport = app.state.chat.provider.transport
    stats: list[dict[str, Any]] = []
    checks: dict[str, bool] = {}

    def report(key: str, body: bytes, attempt: str) -> tuple[int, bytes]:
        status, raw = transport(key, body, attempt)
        response = json.loads(raw)
        info = dict(
            http=status,
            model_ok=response.get("model") == MODEL,
            status=response.get("status"),
            error=(response.get("error") or {}).get("code"),
            tokens=(response.get("usage") or {}).get("total_tokens"),
        )
        stats.append(info)
        print(json.dumps(info), flush=True)
        return status, raw

    app.state.chat.provider.transport = report

    def post(url: str, **kw: Any) -> Any:
        resp = client.post("/api/" + url, headers={"Idempotency-Key": uuid4().hex}, **kw)
        if resp.status_code not in (200, 201, 202):
            raise SystemExit("API returned " + str(resp.status_code))
        return resp.json()

    def chat() -> str:
        return "chat/conversations/" + str(post("chat/conversations", json={})["id"])

    def ask(route: str, text: str, **kw: Any) -> tuple[Any, Any]:
        run = post(route + "/turns", json=dict(text=text, **kw))
        detail = client.get("/api/chat/runs/" + run["run_id"]).json()
        if detail["billing_status"] == "unknown":
            raise SystemExit("Unresolved usage, stop without retry")
        items = client.get("/api/" + route + "/messages").json()["items"]
        if detail["is_simulated"]:
            raise SystemExit("Unexpected mock")
        return detail, items[-1]

    route = chat()
    first, message = ask(route, "Tính 18 nhân 7. Chỉ trả một số nguyên.")
    checks["direct"] = message["text"].strip() == "126"
    _, message = ask(route, "Sửa 7 thành 9, chỉ trả số.", parent_message_id=first["message_id"])
    checks["correction"] = message["text"].strip() == "162"

    png = io.BytesIO()
    picture = Image.new("RGB", (390, 250), "white")
    pen = ImageDraw.Draw(picture)
    for n in range(4):
        pen.rectangle([20 + 90 * n, 20 + 15 * n, 65 + 90 * n, 208], fill="navy")
    picture.save(png, "PNG")
    attachment = post("chat/attachments", files={"file": ("columns.png", png.getvalue(), "image/png")})["id"]
    _, message = ask(
        chat(), "Đếm số cột màu xanh, chỉ trả một chữ số.", attachment_ids=[attachment], confirm_images=True
    )
    checks["image"] = message["text"].strip() == "4"
    with TemporaryDirectory() as folder:
        file = Path(folder) / "measurements.pdf"
        pdf(file, "mineral samples", "kg", 23.7, 48.6, 1)
        book = post("notebooks", json={"title": "Synthetic"})["id"]
        version = post(
            f"notebooks/{book}/documents",
            data={"auto_translate": "false"},
            files={"file": (file.name, file.read_bytes(), "application/pdf")},
        )["version_id"]
        IngestionWorker(app.state.db, app.state.library.storage).process_one_job()
    scope = dict(type="document", document_version_id=version)
    detail, message = ask(chat(), "What is the second reading in kg?", scope=scope, mode="multi_agent")
    checks["review"] = (
        len(detail["usage"]["calls"]) == 3 and "48.6 kg" in message["text"] and bool(message["citations"])
    )
    checks["reopen"] = any(
        client.get("/api/chat/messages/" + message["id"] + "/citations/" + c["id"])
        .json()
        .get("document_version_id")
        == version
        for c in message["citations"]
    )
    detail, _ = ask(chat(), "What was the maintenance budget for these mineral samples?", scope=scope)
    checks["abstain"] = detail["status"] == "insufficient_evidence"
    total = sum(x["tokens"] or 0 for x in stats)
    ledger = client.get("/api/user/usage").json()
    checks["ledger"] = sum(x["plan_charged_tokens"] for x in ledger["operations"]) == total
    print(json.dumps(dict(checks=checks, calls=len(stats), tokens=total)), flush=True)
    if not all(checks.values()):
        raise SystemExit("Some probes did not pass")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online-tokens", required=True, type=int)
    args = parser.parse_args()
    with evaluation(args.online_tokens) as app:
        check(app)


if __name__ == "__main__":
    main()
