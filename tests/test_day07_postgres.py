"""Day 07 transfer, isolation and concurrent PostgreSQL acceptance tests."""

from __future__ import annotations

import hashlib
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

import psycopg
import pytest

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.migrations import REVISIONS, migrate
from lexora_web.migrations import transfer as importer
from lexora_web.migrations.transfer import TransferError, transfer


@pytest.fixture
def legacy(tmp_path: Path):
    source = tmp_path / "source.sqlite3"
    root = tmp_path / "storage"
    pdf = root / "owners/u/docs/d/v1/source.pdf"
    pdf.parent.mkdir(parents=True)
    data = Path("sample.pdf").read_bytes()
    pdf.write_bytes(data)
    with closing(sqlite3.connect(source)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(Path("tests/fixtures/day06.sqlite.sql").read_text(encoding="utf-8"))
        db.executescript("""
            INSERT INTO users VALUES('u','issuer','sub','u@example.org','U','user','active','pro',1,1,1);
            INSERT INTO users VALUES('s','issuer','s','s@example.org','S','staff','active','free',1,1,1);
            INSERT INTO staff_grants VALUES('g','s','ops_queue','[]',200,100,'s',1);
            INSERT INTO notebooks VALUES('n','u','N','','active',1,1);
            INSERT INTO documents VALUES('d','u','n','X','x.pdf','G','ready',1,1);
        """)
        db.execute(
            "INSERT INTO document_versions VALUES('v','u','d',1,?,?,3,?,'ready',1)",
            (hashlib.sha256(data).hexdigest(), pdf.relative_to(root).as_posix(), len(data)),
        )
        db.executescript("""
            INSERT INTO document_pages(id,owner_id,document_version_id,page_number,width,height,extraction_status,
                extracted_at) VALUES('p','u','v',1,500.5,800,'extracted',1);
            INSERT INTO document_blocks(id,owner_id,page_id,document_version_id,page_number,block_index,text,
                bbox_json,normalized_bbox_json) VALUES('b','u','p','v',1,0,'Text.','[]','[]');
            INSERT INTO token_buckets VALUES('u','2026-12','total',1000,17,0,0,1);
            INSERT INTO token_buckets VALUES('u','2026-12','pro',100,0,0,0,1);
            INSERT INTO token_buckets VALUES('u','2026-12','ultra',0,0,0,0,1);
            INSERT INTO ai_operations(id,owner_id,idempotency_key,operation_type,request_fingerprint,
                billing_period,plan_code,model_id,document_id,document_version_id,scope,status,
                estimated_tokens,actual_tokens,plan_charged_tokens,created_at,updated_at)
                VALUES('op','u','k','translate','fp','2026-12','pro','model','d','v','document','settled',
                       17,17,17,1,1);
            INSERT INTO token_ledger_entries(id,user_id,billing_period,bucket,operation_id,entry_type,
                delta_settled,created_at) VALUES('entry','u','2026-12','total','op','settle_plan',17,1);
            INSERT INTO translation_jobs(id,owner_id,document_version_id,operation_id,request_fingerprint,
                model,source_language,target_language,context,prompt_version,scope,status,estimated_tokens,
                is_simulated,created_at,updated_at)
                VALUES('j','u','v','op','fp','model','en','vi','general','lexora-general-v1','document',
                       'completed',17,1,1,1);
            INSERT INTO translated_blocks VALUES('j','b','Hiệu đính',2,1);
            INSERT INTO translation_request_keys VALUES('u','k','j','fp');
            INSERT INTO admin_model_mappings VALUES('model','mock','test',1,'u');
        """)
        # Keep WAL open until the import finishes.
        yield source, root


def test_revisions_and_pool(web_database):
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(migrate, [web_database] * 2))
    db = LexoraDatabase(web_database)
    with pytest.raises(psycopg.errors.DivisionByZero), db.transaction() as conn:
        conn.execute("SELECT 1/0")
    with db.connect() as conn:
        assert tuple(conn.execute("SELECT 7,8").fetchone()) == (7, 8)
        assert conn.execute("SELECT count(*) FROM schema_revisions").fetchone()[0] == len(REVISIONS)
        assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == 0
        conn.execute("UPDATE schema_revisions SET checksum='invalid' WHERE revision LIKE '001%'")
    with pytest.raises(RuntimeError, match="checksum"):
        LexoraDatabase(web_database)


def test_import_round_trip_with_edits_and_ledger(legacy, web_database, tmp_path):
    source, storage = legacy
    backup = tmp_path / "frozen.sqlite3"
    expected = transfer(source, storage, output=backup)
    assert expected["balances"]["settled"] == 17 and expected["pdfs"] == 1
    for apply in (True, True, False):
        assert transfer(backup, storage, web_database, apply=apply) == expected
    db = LexoraDatabase(web_database)
    assert db.get_active_staff_grants("s", now=110) == []
    with pytest.raises(RuntimeError, match="imported"):
        db.seed_dev_fixtures()
    with db.transaction() as conn:
        row = conn.execute("SELECT * FROM translated_blocks").fetchone()
        assert (row["document_version_id"], row["target_text"], row["edited_at"]) == ("v", "Hiệu đính", 2)
        assert conn.execute("SELECT provider FROM admin_model_mappings").fetchone()[0] == "test"
        conn.execute("UPDATE translated_blocks SET target_text='changed'")
    for apply in (False, True):
        with pytest.raises(TransferError, match="translated_blocks"):
            transfer(source, storage, web_database, apply=apply)
    with closing(sqlite3.connect(backup)) as old:
        assert old.execute("SELECT target_text FROM translated_blocks").fetchone() == ("Hiệu đính",)
        assert old.execute("SELECT sum(delta_settled) FROM token_ledger_entries").fetchone() == (17,)
    assert transfer(backup, storage) == expected


def test_failed_load_rolls_back_and_retries(legacy, web_database, monkeypatch):
    source, storage = legacy
    original = importer._load_table

    def interrupt(db, pg, name):
        if name == "translation_request_keys":
            raise RuntimeError("Interrupted after translated_blocks")
        original(db, pg, name)

    with monkeypatch.context() as patch:
        patch.setattr(importer, "_load_table", interrupt)
        with pytest.raises(RuntimeError, match="Interrupted"):
            transfer(source, storage, web_database, apply=True)
    with psycopg.connect(web_database) as pg:
        assert pg.execute("SELECT count(*) FROM sqlite_imports").fetchone() == (0,)
        assert pg.execute("SELECT count(*) FROM users").fetchone() == (0,)
    transfer(source, storage, web_database, apply=True)
    assert transfer(source, storage, web_database)["tables"]["translation_jobs"]["count"] == 1


def test_reject_nonempty_and_bad_storage(legacy, web_database):
    source, storage = legacy
    db = LexoraDatabase(web_database)
    db.seed_dev_fixtures()
    with pytest.raises(TransferError, match="nonempty"):
        transfer(source, storage, web_database, apply=True)
    file = storage / "owners/u/docs/d/v1/source.pdf"
    file.write_bytes(b"!" * file.stat().st_size)
    with pytest.raises(TransferError, match="SHA-256"):
        transfer(source, storage)


def test_atomic_code_and_oidc_account(web_database):
    db = LexoraDatabase(web_database)
    db.create_auth_transaction("state", "nonce", "verifier", "/")
    barrier = Barrier(2)

    def worker(_):
        barrier.wait()
        user = db.get_or_create_oidc_user("iss", "sub", "a@example.org", "A")
        return user.id, db.consume_auth_transaction("state") is not None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(worker, range(2)))
    assert results[0][0] == results[1][0]
    assert sum(success for _, success in results) == 1


def test_database_url_is_mandatory(monkeypatch, tmp_path):
    monkeypatch.delenv("LEXORA_DATABASE_URL", raising=False)
    old_path = tmp_path / "unused.sqlite3"
    monkeypatch.setenv("LEXORA_DB_PATH", str(old_path))
    with pytest.raises(RuntimeError, match="LEXORA_DATABASE_URL"):
        WebSettings.from_env()
    with pytest.raises(RuntimeError, match="Malformed"):
        LexoraDatabase("invalid-url-with-secret")
    assert not old_path.exists()


def test_read_imported_translation_through_api(legacy, web_database):
    from dataclasses import replace

    from fastapi.testclient import TestClient

    from lexora_web.app import create_web_app

    source, storage = legacy
    transfer(source, storage, web_database, apply=True)
    settings = replace(WebSettings.from_env(), private_storage_dir=storage)
    app = create_web_app(settings)
    with TestClient(app) as client:
        db = app.state.db
        db.create_session("test-read", db.get_user_by_id("u"), "test-csrf", 60)
        client.cookies.set("lexora_session", "test-read")
        route = "/api/document-versions/v"
        response = client.get(route + "/translation")
        assert response.status_code == 200
        block = response.json()["blocks"][0]
        assert block["target_text"] == "Hiệu đính" and block["sentences"] == []
        assert block["source_text"] == "Text." and block["page_number"] == 1
        assert client.get(route + "/content").content == Path("sample.pdf").read_bytes()
        assert app.state.ai_gateway.provider.call_count() == 0


def test_lost_postgres_connection_never_creates_sqlite(web_database, tmp_path, monkeypatch):
    old_path = tmp_path / "fallback.db"
    monkeypatch.setenv("LEXORA_DB_PATH", str(old_path))
    db = LexoraDatabase(web_database)
    with pytest.raises(psycopg.OperationalError), db.connect() as conn:
        pid = conn.info.backend_pid
        with psycopg.connect(web_database, autocommit=True) as admin:
            assert admin.execute("SELECT pg_terminate_backend(%s, 3000)", (pid,)).fetchone()[0]
        conn.execute("SELECT 1")
    with db.connect() as conn:
        assert conn.info.backend_pid != pid
        assert conn.execute("SELECT current_database()").fetchone()[0].endswith("_test")
    assert not old_path.exists()
