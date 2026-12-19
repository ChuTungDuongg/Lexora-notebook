"""Disposable PostgreSQL corpus. No access to the development schema."""

import os
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest.mock import patch

import psycopg
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from lexora_web.migrations import migrate
from lexora_web.security import SESSION_COOKIE_NAME

PDFS = {"L": Path("sample.pdf"), "M": Path("docs/samples/market-days.pdf")}


@contextmanager
def isolated() -> Iterator[None]:
    url = os.getenv("LEXORA_TEST_DATABASE_URL") or os.environ["LEXORA_DATABASE_URL"]
    if not str(conninfo_to_dict(url).get("dbname", "")).endswith("_test"):
        raise ValueError("Use a dedicated *_test database")
    name = "day08_" + uuid.uuid4().hex
    schema = sql.Identifier(name)
    target = make_conninfo(url, options=f"-csearch_path={name}")
    with (
        psycopg.connect(url, autocommit=True) as admin,
        TemporaryDirectory() as root,
        patch.dict(
            os.environ,
            LEXORA_DATABASE_URL=target,
            LEXORA_ENV="test",
            LEXORA_AI_PROVIDER_MODE="mock",
            LEXORA_AI_ONLINE_BUDGET_TOKENS="0",
            LEXORA_PRIVATE_STORAGE_DIR=root,
        ),
    ):
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        try:
            migrate(target)
            yield
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))


def populate(app: Any, client: TestClient) -> dict[str, str]:
    from lexora_web.ingestion.worker import IngestionWorker

    db = app.state.db
    sid, csrf = uuid.uuid4().hex, uuid.uuid4().hex
    db.create_session(sid, db.get_user_by_id("usr_minh"), csrf, 3600)
    client.cookies.set(SESSION_COOKIE_NAME, sid)
    client.headers.update({"X-CSRF-Token": csrf})
    ids = {}
    for code, path in PDFS.items():
        response = client.post(
            "/api/notebooks/nb_minh_science/documents",
            headers={"Idempotency-Key": code},
            data={"title": {"M": "Market Days", "L": "Light and Color"}[code], "auto_translate": "false"},
            files={"file": (path.name, path.read_bytes(), "application/pdf")},
        )
        response.raise_for_status()
        ids[code] = response.json()["version_id"]
        IngestionWorker(db, app.state.library.storage).run(once=True)
    return ids


@contextmanager
def corpus() -> Iterator[tuple[Any, TestClient, dict[str, str]]]:
    with isolated():
        from lexora_web.app import create_web_app

        app = create_web_app(seed_dev_data=True)
        with TestClient(app) as client:
            yield app, client, populate(app, client)
