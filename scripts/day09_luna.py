"""Opt-in local Market Days demo. Credentials are entered on this machine only."""

import hashlib
import http.client
import json
import os
import threading
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from backend.ai.policy import resolve_model_spec
from backend.qa.evidence import error
from backend.qa.provider import Provider
from backend.qa.schemas import Question
from backend.qa.service import Questions

MODEL = resolve_model_spec("lexora_ai").model
CAP = 15000
TRANSLATION_CAP = 14_030
VERSION = "ver_lan_market_v1"
OWNER = "usr_lan"
KEY_NAME = "LEXORA_SERVER_LUNA_API_KEY"


@dataclass(frozen=True)
class DemoLimit:
    calls: int | None = None
    spent: int = 0

    def __post_init__(self) -> None:
        if (self.calls is not None and self.calls < 1) or not 0 <= self.spent < CAP:
            raise ValueError("Invalid demo allowance")

    @property
    def remaining(self) -> int:
        return CAP - self.spent


def verify(key: str) -> str | None:
    if not key or not key.isascii() or any(ord(ch) < 33 or ord(ch) > 126 for ch in key):
        return "Khóa trống hoặc sai định dạng."
    conn = http.client.HTTPSConnection("api.openai.com", timeout=12)
    try:
        conn.request("GET", "/v1/models/" + MODEL, headers={"Authorization": "Bearer " + key})
        response = conn.getresponse()
        if response.status != 200:
            return {
                401: "Khóa không hợp lệ hoặc đã hết hạn.",
                403: "Khóa thiếu quyền xem model.",
                404: "Dự án chưa có quyền dùng Luna.",
            }.get(response.status, "Không kiểm tra được Luna. HTTP " + str(response.status))
        if json.loads(response.read(65536)).get("id") != MODEL:
            return "Mã model trả về không trùng cấu hình."
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        return "Không kết nối được tới OpenAI."
    finally:
        conn.close()
    return None


class MarketDemo(Questions):
    def ask(self, ctx: Any, q: Question, key: str) -> dict[str, Any]:
        if ctx.user.id != OWNER or q.document_version_id != VERSION:
            raise error("DEMO_MARKET_DAYS_ONLY", 403)
        return super().ask(ctx, q, key)


def enable(app: Any, limit: DemoLimit = DemoLimit(), *, translation_used: int = 0) -> None:
    qa = MarketDemo(app.state.ai_gateway, app.state.retrieval)
    qa.settings = replace(
        qa.settings,
        ai_provider_mode="luna",
        ai_luna_model_id=MODEL,
        ai_luna_model_verified=True,
        ai_online_budget_tokens=limit.remaining + translation_used,
    )
    qa.provider = Provider(qa.db, qa.settings)
    qa.max_online_requests = limit.calls
    app.state.qa = qa


def load_key(folder: Path) -> None:
    """Read the one server credential. Never source arbitrary dotenv commands."""
    env = folder / ".env"
    value = os.environ.get(KEY_NAME, "").strip()
    if not value and env.is_file():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            name, sep, content = line.partition("=")
            if sep and name.strip() == KEY_NAME:
                value = content.strip().strip("\"'")
                break
    if not value:
        raise SystemExit(f"Set {KEY_NAME} in the backend environment or {env}.")
    failure = verify(value)
    if failure:
        raise SystemExit(failure)
    os.environ[KEY_NAME] = value


def prepare(folder: Path) -> Any:
    """Persistent, local-only sample database. Never use the developer schema."""
    import psycopg
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    from backend.app import create_web_app
    from backend.ingestion.worker import IngestionWorker
    from backend.migrations import migrate
    from scripts.day09_demo import index_samples

    url = os.getenv("LEXORA_TEST_DATABASE_URL") or os.environ["LEXORA_DATABASE_URL"]
    if not str(conninfo_to_dict(url).get("dbname", "")).endswith("_test"):
        raise SystemExit("Expected a dedicated *_test database.")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("CREATE SCHEMA IF NOT EXISTS day09_reader")
    target = make_conninfo(url, options="-csearch_path=day09_reader")
    os.environ.update(
        LEXORA_DATABASE_URL=target,
        LEXORA_ENV="test",
        LEXORA_APP_BASE_URL="http://127.0.0.1:3109",
        LEXORA_VISION_ENABLED="0",
        LEXORA_AI_PROVIDER_MODE="mock",
        LEXORA_AI_ONLINE_BUDGET_TOKENS="0",
        LEXORA_PRIVATE_STORAGE_DIR=str(folder / "reader-files"),
    )
    migrate(target)
    app = create_web_app(seed_dev_data=True)
    with app.state.db.transaction() as c:
        index_samples(c)
    ingestion = IngestionWorker(app.state.db, app.state.library.storage)
    for _ in range(3):
        if not ingestion.process_one_job():
            break
    return app


def translate_sample(app: Any, *, send: bool, transport: Any = None) -> int:
    """Authorize one sample translation only. Reloads only read the durable result."""
    from backend.translation.provider import LunaBatchProvider
    from backend.translation.service import TranslationService, configuration, make_batches
    from backend.translation.worker import TranslationWorker

    db = app.state.db
    user = db.get_user_by_id(OWNER)
    settings = replace(
        app.state.settings,
        ai_provider_mode="luna",
        ai_luna_model_id=MODEL,
        ai_luna_model_verified=True,
        ai_online_budget_tokens=TRANSLATION_CAP,
    )
    service = TranslationService(db, settings, app.state.ai_gateway)
    with db.connect() as c:
        prior = c.execute(
            """SELECT j.status, o.provider_reported_tokens FROM translation_jobs j
               JOIN ai_operations o ON o.id=j.operation_id WHERE j.is_simulated=0
               AND j.owner_id=%s AND j.document_version_id=%s""",
            (OWNER, VERSION),
        ).fetchall()
        if prior:
            if len(prior) != 1 or prior[0][0] != "completed":
                raise SystemExit("A live job exists. Review its status before any further action.")
            print("SAVED_TRANSLATION", prior[0][1], flush=True)
            return int(prior[0][1])
        source = c.execute(
            "SELECT content_hash FROM document_versions WHERE owner_id=%s AND id=%s", (OWNER, VERSION)
        ).fetchone()
        if (
            not source
            or source[0] != hashlib.sha256(Path("docs/samples/market-days.pdf").read_bytes()).hexdigest()
        ):
            raise SystemExit("Unexpected PDF version.")
        blocks = service._blocks(c, OWNER, VERSION, configuration())
        batches = make_batches(blocks, configuration())
    quote = service.estimate(user, VERSION)
    cost = quote["estimated_tokens"]
    print("TRANSLATION_QUOTE", cost, "BATCHES", len(batches), "BLOCKS", len(blocks), flush=True)
    if len(batches) != 1 or not 0 < cost <= TRANSLATION_CAP or not quote["available"]:
        raise SystemExit("Translation unavailable or outside approved scope.")
    if not send:
        return 0
    job = service.create(
        user, VERSION, "day09-market-general-v1", confirmed=True, estimate_id=quote["estimate_id"]
    )
    if job["reused"]:
        raise SystemExit("A translation job has already been created.")
    provider = LunaBatchProvider(db, settings, transport=transport)
    worker = TranslationWorker(db, settings, app.state.ai_gateway, provider=provider)
    result = worker.process_one_job(max_batches=1)
    if not result or result["id"] != job["id"] or result["status"] != "completed":
        raise SystemExit("Translation did not complete. No automatic retry.")
    return translate_sample(app, send=False)


def use_saved_translation(app: Any, used: int) -> None:
    # The manual web session must never mask a paid page with a later mock.
    # Reuse existing results by fingerprint. All extra paid work is blocked
    # by the already consumed translation budget, including upload requests.
    from backend.translation.service import TranslationService

    settings = replace(
        app.state.settings,
        ai_provider_mode="luna",
        ai_luna_model_id=MODEL,
        ai_luna_model_verified=True,
        ai_online_budget_tokens=used,
    )
    service = TranslationService(app.state.db, settings, app.state.ai_gateway)
    app.state.translation = service
    app.state.ingestion.translation = service


def main() -> None:
    import argparse

    import uvicorn

    from backend.ingestion.worker import IngestionWorker
    from backend.translation.worker import TranslationWorker

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18120)
    parser.add_argument("--spent", type=int, default=0, help="Prior QA usage outside this schema")
    parser.add_argument(
        "--translate-market", action="store_true", help="One approved Market Days translation"
    )
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    limit = DemoLimit(spent=args.spent)
    folder = Path(os.getenv("LOCALAPPDATA") or Path.home() / ".local" / "share") / "LexoraDay09"
    load_key(folder)
    app = prepare(folder)
    try:
        used = translate_sample(app, send=args.translate_market)
        if args.prepare_only:
            return
        enable(app, limit, translation_used=used)
        use_saved_translation(app, used)
        ingestion = IngestionWorker(app.state.db, app.state.library.storage)
        translation = TranslationWorker(app.state.db, app.state.translation.settings, app.state.ai_gateway)
        stop = threading.Event()

        def jobs() -> None:
            while not stop.wait(0.5):
                ingestion.process_one_job()
                translation.process_one_job()
                app.state.qa.recover()

        worker = threading.Thread(target=jobs)
        worker.start()
        try:
            uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False, lifespan="off")
        finally:
            stop.set()
            worker.join()
    finally:
        app.state.db.close()
        os.environ.pop(KEY_NAME, None)


if __name__ == "__main__":
    main()
