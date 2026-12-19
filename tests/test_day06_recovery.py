"""Process-level durable queue recovery, legacy replay and independent provider measurements."""

import hashlib
import os
import subprocess
import sys

import test_day04_ingestion_backend as fixtures
from test_day04_ingestion_backend import login, pdf_bytes
from test_day06_translation import ingest, upload, worker

app = fixtures.app
client = fixtures.client


def environment(app):
    return {
        **os.environ,
        "PYTHONUTF8": "1",
        "LEXORA_ENV": "test",
        "LEXORA_AI_PROVIDER_MODE": "mock",
        "LEXORA_DATABASE_URL": str(app.state.settings.database_url),
    }


def test_two_real_worker_processes_resume_same_checkpoint(app, client):
    h = login(client)
    vid = upload(client, h).json()["version_id"]
    ingest(app)
    for extra in (["--max-batches", "1"], []):
        result = subprocess.run(
            [sys.executable, "-m", "lexora_web.translation.worker", "--once", *extra],
            env=environment(app),
            capture_output=True,
            text=True,
            timeout=40,
        )
        assert result.returncode == 0, result.stderr
        job = client.get(f"/api/document-versions/{vid}/translation").json()["job"]
        assert job["completed_batches"] == (1 if extra else 3)
    with app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM ai_operations").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM ai_attempts").fetchone()[0] == 3
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM token_ledger_entries WHERE entry_type='settle_plan'"
            ).fetchone()[0]
            == 1
        )


def test_crashed_dispatched_process_becomes_unknown_without_resend(app, client):
    h = login(client)
    vid = upload(client, h).json()["version_id"]
    ingest(app)
    code = """
import os
from lexora_web.database import LexoraDatabase
from lexora_web.config import WebSettings
from lexora_web.translation.worker import TranslationWorker
class CrashAfterJournal:
 def translate(self,*args): os._exit(71)
s=WebSettings.from_env()
TranslationWorker(LexoraDatabase(s.database_url),s,provider=CrashAfterJournal()).process_one_job()
"""
    result = subprocess.run(
        [sys.executable, "-c", code], env=environment(app), capture_output=True, timeout=40
    )
    assert result.returncode == 71
    with app.state.db.transaction() as conn:
        conn.execute("UPDATE translation_jobs SET lease_expires_at=0")
    assert worker(app).process_one_job() is None
    job = client.get(f"/api/document-versions/{vid}/translation").json()["job"]
    assert job["status"] == "unknown"
    with app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM ai_attempts").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM ai_operations WHERE status='unknown'").fetchone()[0] == 1
    assert app.state.ai_gateway.provider.call_count() == 0


def test_legacy_read_only_upload_keys_remain_compatible(app, client):
    h = login(client)
    data = pdf_bytes(3)
    first = upload(client, h, auto=False, data=data).json()
    with app.state.db.transaction() as conn:
        op = conn.execute("SELECT * FROM upload_operations WHERE id=%s", (first["operation_id"],)).fetchone()
        legacy = hashlib.sha256(
            f"{op['notebook_id']}|{op['content_hash']}|day06|default".encode()
        ).hexdigest()
        conn.execute("UPDATE upload_operations SET request_fingerprint=%s WHERE id=%s", (legacy, op["id"]))
    assert upload(client, h, auto=False, data=data).status_code == 200
    assert upload(client, h, auto=True, data=data).status_code == 409
