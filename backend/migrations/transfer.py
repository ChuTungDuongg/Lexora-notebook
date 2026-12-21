"""Read a consistent legacy Web snapshot. One PostgreSQL transaction per import."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import tempfile
from collections.abc import Iterable, Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Any

import psycopg
from psycopg import sql

from backend.migrations import check_schema

# FK dependency order, including the optional table formerly created by the admin route.
TABLES = [
    "users",
    "staff_grants",
    "auth_transactions",
    "dev_idp_codes",
    "sessions",
    "audit_logs",
    "desktop_releases",
    "notebooks",
    "documents",
    "document_versions",
    "document_processing_progress",
    "citations",
    "resource_access_grants",
    "upload_operations",
    "notebook_content_dedup",
    "ingestion_jobs",
    "document_pages",
    "document_blocks",
    "upload_usage",
    "user_plan_states",
    "token_buckets",
    "ai_operations",
    "ai_attempts",
    "ai_usage_events",
    "token_ledger_entries",
    "free_translation_subsidies",
    "subsidy_budget_caps",
    "translation_jobs",
    "translation_batches",
    "translated_blocks",
    "translation_request_keys",
    "worker_heartbeats",
    "storage_reconciliation",
    "provider_key_controls",
    "mlops_evaluation_runs",
    "admin_model_mappings",
]
SEQUENCED = {"audit_logs", "ingestion_jobs", "translation_jobs"}
NEW_COLUMNS = {
    "translation_jobs": {"created_seq", "profile_json"},
    "audit_logs": {"created_seq"},
    "ingestion_jobs": {"created_seq"},
    "translated_blocks": {"sentences_json", "document_version_id", "original_target_text", "edit_revision"},
    "document_blocks": {"sentences_json", "row_links"},
}
BATCH = 256


class TransferError(RuntimeError):
    """A safe error message without user data, SQL or DSNs."""


@contextmanager
def snapshot(source: Path, output: Path | None = None) -> Iterator[sqlite3.Connection]:
    with tempfile.TemporaryDirectory(prefix="lexora-transfer-") as tmp:
        path = output or Path(tmp) / "snapshot.sqlite3"
        if not source.is_file():
            raise TransferError("Missing SQLite source")
        with path.open("xb"):
            pass
        path.chmod(0o600)
        with closing(sqlite3.connect(path)) as target:
            uri = source.resolve().as_uri() + "?mode=ro"
            with closing(sqlite3.connect(uri, uri=True)) as db:
                db.backup(target, pages=256)
            target.execute("PRAGMA trusted_schema=OFF")
            target.execute("PRAGMA query_only=ON")
            if target.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise TransferError("SQLite integrity check failed")
            if target.execute("PRAGMA foreign_key_check").fetchone():
                raise TransferError("SQLite foreign keys invalid")
            yield target


def _digest(rows: Iterable[tuple[Any, ...]]) -> dict[str, Any]:
    digest = hashlib.sha256()
    count = 0
    for row in rows:
        encoded = json.dumps(row, separators=(",", ":"), allow_nan=False, ensure_ascii=False)
        digest.update(encoded.encode() + b"\n")
        count += 1
    return {"count": count, "sha256": digest.hexdigest()}


def _files(conn: Any, root: Path) -> int:
    count = 0
    root = root.resolve(strict=True)
    with closing(conn.cursor()) as cursor:
        cursor.execute("""SELECT owner_id,document_id,version_number,storage_key,file_size,content_hash
                          FROM document_versions""")
        for owner, document, version, key, size, digest in cursor:
            expected = f"owners/{owner}/docs/{document}/v{version}/source.pdf"
            path = (root / key).resolve(strict=True)
            if key != expected or not path.is_relative_to(root) or path.stat().st_size != size:
                raise TransferError("PDF owner, key or size mismatch")
            with path.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                    raise TransferError("PDF SHA-256 mismatch")
            count += 1
    return count


def _balances(conn: Any) -> dict[str, Any]:
    if conn.execute("""SELECT 1 FROM token_buckets GROUP BY user_id,billing_period
                       HAVING count(*) <> 3 LIMIT 1""").fetchone():
        raise TransferError("Missing total, pro or ultra bucket")
    if conn.execute("""WITH ledger AS (
        SELECT user_id,billing_period,bucket,sum(delta_held) AS h,sum(delta_settled) AS s,
               sum(delta_subsidy) AS a
        FROM token_ledger_entries GROUP BY user_id,billing_period,bucket)
        SELECT 1 FROM token_buckets b FULL JOIN ledger l USING(user_id,billing_period,bucket)
        WHERE b.user_id IS NULL OR b.held_tokens <> COALESCE(h,0)
        OR b.settled_tokens <> COALESCE(s,0) OR b.subsidized_tokens <> COALESCE(a,0)
        OR b.held_tokens + b.settled_tokens > b.granted_tokens
        OR b.held_tokens < 0 OR b.settled_tokens < 0 OR b.subsidized_tokens < 0 LIMIT 1""").fetchone():
        raise TransferError("Ledger does not reconcile")
    for query in (
        """SELECT 1 FROM token_ledger_entries e JOIN ai_operations a ON e.operation_id=a.id
           WHERE e.user_id<>a.owner_id OR e.billing_period<>a.billing_period""",
        """SELECT 1 FROM translation_jobs j JOIN ai_operations a ON j.operation_id=a.id
           WHERE j.owner_id<>a.owner_id OR j.document_version_id<>a.document_version_id""",
        """SELECT 1 FROM translated_blocks t JOIN translation_jobs j ON t.job_id=j.id
           JOIN document_blocks b ON t.block_id=b.id WHERE j.document_version_id<>b.document_version_id""",
        """SELECT 1 FROM document_blocks b JOIN document_pages p ON b.page_id=p.id
           WHERE b.document_version_id<>p.document_version_id OR b.page_number<>p.page_number""",
        """SELECT 1 FROM translation_request_keys k JOIN translation_jobs j ON k.job_id=j.id
           WHERE k.owner_id<>j.owner_id""",
        """SELECT 1 FROM ai_usage_events e JOIN ai_attempts a ON a.id=e.attempt_id
           WHERE a.operation_id<>e.operation_id""",
    ):
        if conn.execute(query + " LIMIT 1").fetchone():
            raise TransferError("Owner, operation, period or version mismatch")
    totals = conn.execute("""SELECT COALESCE(sum(held_tokens),0),COALESCE(sum(settled_tokens),0),
        COALESCE(sum(subsidized_tokens),0) FROM token_buckets WHERE bucket='total'""").fetchone()
    result: dict[str, Any] = dict(zip(("held", "settled", "subsidized"), map(int, totals), strict=True))
    result["statuses"] = {
        name: dict(conn.execute(f"SELECT status,count(*) FROM {name} GROUP BY status"))
        for name in (
            "ingestion_jobs",
            "translation_jobs",
            "translation_batches",
            "ai_operations",
            "ai_attempts",
        )
    }
    return result


def _layout(db: sqlite3.Connection, name: str) -> tuple[list[str], list[str]]:
    columns = db.execute(f"PRAGMA table_info({name})").fetchall()
    fields = [c[1] for c in columns]
    keys = [c[1] for c in sorted(columns, key=lambda c: c[5]) if c[5]]
    if not fields and name == "admin_model_mappings":
        return [], []
    if not keys or any(not c.isascii() or not c.isidentifier() for c in fields):
        raise TransferError(f"Invalid source schema for {name}")
    return fields, keys


def _source_rows(db: sqlite3.Connection, name: str) -> sqlite3.Cursor:
    fields, keys = _layout(db, name)
    order = "rowid" if name in SEQUENCED else ", ".join(keys)
    return db.execute(f"SELECT {','.join(fields)} FROM {name} ORDER BY {order}")


def inventory(db: sqlite3.Connection, storage: Path) -> dict[str, Any]:
    objects = db.execute("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").fetchall()
    tables = {name for name, kind in objects if kind == "table"}
    if tables - set(TABLES) or set(TABLES) - tables - {"admin_model_mappings"}:
        raise TransferError("Unexpected tables or missing Day 06 schema")
    if any(kind in ("view", "trigger") for _, kind in objects):
        raise TransferError("Unexpected view/trigger. Review schema before transfer")
    return {
        "schema_version": db.execute("PRAGMA schema_version").fetchone()[0],
        "user_version": db.execute("PRAGMA user_version").fetchone()[0],
        "pdfs": _files(db, storage),
        "balances": _balances(db),
        "tables": {name: _digest(_source_rows(db, name) if name in tables else []) for name in TABLES},
    }


def _load_table(db: sqlite3.Connection, pg: psycopg.Connection, name: str) -> None:
    fields, _ = _layout(db, name)
    if not fields:
        return
    statement = sql.SQL("COPY {} ({}) FROM STDIN").format(
        sql.Identifier(name), sql.SQL(",").join(map(sql.Identifier, fields))
    )
    with closing(_source_rows(db, name)) as source, pg.cursor() as target, target.copy(statement) as copy:
        while rows := source.fetchmany(BATCH):
            for row in rows:
                copy.write_row(row)


def _check_rows(db: sqlite3.Connection, pg: psycopg.Connection, manifest: dict[str, Any]) -> None:
    for name in TABLES:
        fields, keys = _layout(db, name)
        if not fields:
            if pg.execute("SELECT 1 FROM admin_model_mappings LIMIT 1").fetchone():
                raise TransferError("Unexpected admin mappings")
            continue
        columns: dict[str, str] = dict(
            pg.execute(
                """SELECT column_name,data_type FROM information_schema.columns
            WHERE table_schema=current_schema() AND table_name=%s""",
                (name,),
            )
        )
        if set(columns) - NEW_COLUMNS.get(name, set()) != set(fields):
            raise TransferError(f"Columns differ for {name}")
        primary: list[sql.Composable] = [
            sql.Identifier(key) + (sql.SQL(' COLLATE "C"') if columns[key] == "text" else sql.SQL(""))
            for key in keys
        ]
        order = sql.SQL("created_seq") if name in SEQUENCED else sql.SQL(",").join(primary)
        statement = sql.SQL("SELECT {} FROM {} ORDER BY {}").format(
            sql.SQL(",").join(map(sql.Identifier, fields)), sql.Identifier(name), order
        )
        with pg.cursor(name="verify_rows") as cursor:
            cursor.itersize = BATCH
            cursor.execute(statement)
            if _digest(cursor) != manifest["tables"][name]:
                raise TransferError(f"Checksum/count mismatch for {name}")


def transfer(
    source: Path, storage: Path, database_url: str = "", *, apply: bool = False, output: Path | None = None
) -> dict[str, Any]:
    if apply and not database_url:
        raise TransferError("Missing PostgreSQL target")
    with snapshot(source, output) as db:
        manifest = inventory(db, storage)
        if not database_url:
            return manifest
        encoded = json.dumps(manifest, sort_keys=True, separators=(",", ":"))
        digest = hashlib.sha256(encoded.encode()).hexdigest()
        with psycopg.connect(database_url, connect_timeout=5) as pg:
            pg.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            pg.execute("SET LOCAL lock_timeout = '5s'")
            pg.execute("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 702)")
            check_schema(pg)
            tables = sql.SQL(",").join(map(sql.Identifier, [*TABLES, "sqlite_imports"]))
            pg.execute(sql.SQL("LOCK TABLE {} IN SHARE ROW EXCLUSIVE MODE").format(tables))
            previous = pg.execute("SELECT manifest_digest FROM sqlite_imports").fetchall()
            if apply and not previous:
                if db.execute("""SELECT 1 FROM worker_heartbeats
                    WHERE unixepoch()-last_seen_at <= 3*interval_seconds LIMIT 1""").fetchone():
                    raise TransferError("Recent worker heartbeat. Stop writers and wait until stale")
                for name in TABLES:
                    if pg.execute(
                        sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier(name))
                    ).fetchone():
                        raise TransferError("Refusing a nonempty PostgreSQL destination")
                for name in TABLES:
                    _load_table(db, pg, name)
                pg.execute("INSERT INTO sqlite_imports VALUES (%s,%s,DEFAULT)", (digest, encoded))
            elif previous != [(digest,)]:
                raise TransferError("No matching committed import for this snapshot")
            _check_rows(db, pg, manifest)
            if _balances(pg) != manifest["balances"] or _files(pg, storage) != manifest["pdfs"]:
                raise TransferError("Verification failed for ledger, statuses or files")
            return manifest
