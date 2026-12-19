"""Additive administration metadata; secrets never belong in these tables."""
import sqlite3

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS worker_heartbeats (
 worker_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('ingestion','translation')),
 last_seen_at INTEGER NOT NULL, interval_seconds INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_worker_heartbeat_kind ON worker_heartbeats(kind,last_seen_at DESC);
CREATE TABLE IF NOT EXISTS storage_reconciliation (
 storage_root TEXT NOT NULL, storage_key TEXT NOT NULL, kind TEXT NOT NULL,
 first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, size_bytes INTEGER NOT NULL,
 PRIMARY KEY(storage_root,storage_key));
CREATE TABLE IF NOT EXISTS provider_key_controls (
 provider TEXT PRIMARY KEY CHECK(provider='luna'),
 active_alias TEXT NOT NULL CHECK(active_alias IN ('luna-primary','luna-secondary')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS mlops_evaluation_runs (
 id TEXT PRIMARY KEY, fixture_id TEXT NOT NULL, fixture_version TEXT NOT NULL,
 provider_mode TEXT NOT NULL CHECK(provider_mode IN ('mock','luna')),
 status TEXT NOT NULL CHECK(status IN ('passed','failed')),
 actual_json TEXT NOT NULL, checks_json TEXT NOT NULL,
 model_id TEXT NOT NULL, prompt_version TEXT NOT NULL,
 actor_user_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_mlops_runs_created ON mlops_evaluation_runs(created_at DESC,id);
"""


def migrate(conn: sqlite3.Connection) -> None:
    for statement in SCHEMA_SQL.split(';'):
        if statement.strip():
            conn.execute(statement)
