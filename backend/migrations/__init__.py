"""Ordered, atomic PostgreSQL DDL revisions. No startup writes."""

from __future__ import annotations

import hashlib
from pathlib import Path

import psycopg

REVISIONS = (
    "001_day06.sql", "002_reader.sql", "003_retrieval.sql", "004_vision.sql", "005_qa.sql",
    "006_chat.sql", "007_chat_jobs.sql", "008_chat_steps.sql", "009_translation_edit.sql",
    "010_chat_quick_check.sql", "011_chat_activity.sql",
)


def _revision(name: str) -> tuple[str, str]:
    body = Path(__file__).with_name(name).read_text(encoding="utf-8")
    return body, hashlib.sha256(body.encode()).hexdigest()


def check_schema(conn: psycopg.Connection, *, require_head: bool = True) -> int:
    try:
        rows = conn.execute("SELECT revision, checksum FROM schema_revisions ORDER BY revision").fetchall()
    except psycopg.errors.UndefinedTable:
        raise RuntimeError("PostgreSQL schema missing. Run python -m backend.postgres migrate.") from None
    actual = [(row[0], row[1]) for row in rows]
    expected = [(name, _revision(name)[1]) for name in REVISIONS]
    if actual != expected[: len(actual)] or (require_head and actual != expected):
        raise RuntimeError("PostgreSQL revision/checksum mismatch. Check migrations before startup.")
    return len(actual)


def migrate(database_url: str, target: int = len(REVISIONS)) -> None:
    if not database_url or not 0 < target <= len(REVISIONS):
        raise ValueError("Expected LEXORA_DATABASE_URL and a known revision.")
    with psycopg.connect(database_url, connect_timeout=5) as conn:
        conn.execute("SET LOCAL lock_timeout = '10s'")
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 702)")
        conn.execute("""CREATE TABLE IF NOT EXISTS schema_revisions (
            revision TEXT PRIMARY KEY, checksum TEXT NOT NULL,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
        count = check_schema(conn, require_head=False)
        if count > target:
            raise ValueError("Downgrades are unsupported.")
        for name in REVISIONS[count:target]:
            body, checksum = _revision(name)
            conn.execute(body)
            conn.execute("INSERT INTO schema_revisions(revision, checksum) VALUES (%s,%s)", (name, checksum))
