"""PostgreSQL pool, identity, authorization, audit and desktop release repositories."""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg_pool import ConnectionPool

from lexora_web.migrations import check_schema

logger = logging.getLogger(__name__)

DEV_ISSUER = "https://dev-idp.lexora.local"


@dataclass(frozen=True)
class UserRecord:
    id: str
    issuer: str
    subject: str
    email: str
    display_name: str
    role: str
    status: str
    plan_code: str
    permission_version: int


@dataclass(frozen=True)
class StaffGrantRecord:
    id: str
    user_id: str
    scope: str
    ticket_ids: tuple[str, ...]
    expires_at: int
    revoked_at: int | None
    granted_by: str


@dataclass(frozen=True)
class SessionRecord:
    id: str
    user_id: str
    csrf_token: str
    permission_version: int
    created_at: int
    expires_at: int
    revoked_at: int | None
    last_seen_at: int


@dataclass(frozen=True)
class ReleaseRecord:
    id: str
    os: str
    arch: str
    channel: str
    version: str
    minimum_supported_version: str
    update_policy: str
    status: str
    release_notes: str
    download_url: str
    published_at: str | None
    revoked_at: str | None


class Record:
    """Expose named columns, scalar indexing and tuple unpacking, even with duplicate aliases."""

    def __init__(self, names: tuple[str, ...], values: tuple[Any, ...]) -> None:
        self._names = names
        self._values = values

    def __getitem__(self, key: str | int) -> Any:
        if isinstance(key, str):
            try:
                key = self._names.index(key)
            except ValueError:
                raise KeyError(key) from None
        return self._values[key]

    def keys(self) -> tuple[str, ...]:
        return self._names

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)

    def __len__(self) -> int:
        return len(self._values)


def _row_factory(cursor: psycopg.Cursor[Any]) -> Any:
    names = tuple(c.name for c in cursor.description or ())
    return lambda values: Record(names, tuple(values))


class _TimedCursor(psycopg.Cursor[Any]):
    """Only emit the SQL verb. SQL text and parameters can contain personal data."""

    def execute(self, query: Any, params: Any = None, **kwargs: Any) -> _TimedCursor:
        started = time.monotonic()
        try:
            super().execute(query, params, **kwargs)
            return self
        finally:
            elapsed = time.monotonic() - started
            if elapsed >= 0.5:
                verb = query.lstrip().partition(" ")[0].upper() if isinstance(query, str) else ""
                if verb not in {"SELECT", "INSERT", "UPDATE", "DELETE", "WITH"}:
                    verb = "OTHER"
                logger.warning("database.slow_query verb=%s duration_ms=%d", verb, elapsed * 1000)


def _configure(conn: psycopg.Connection[Any]) -> None:
    conn.execute("SET TIME ZONE 'UTC'")
    conn.execute("SET lock_timeout = '5s'")
    conn.execute("SET statement_timeout = '30s'")
    conn.execute("SET idle_in_transaction_session_timeout = '60s'")
    conn.commit()


def retry_transaction[**P, R](action: Callable[P, R]) -> Callable[P, R]:
    """Retry a complete, database-only unit. Never wrap file I/O or provider dispatch."""
    from functools import wraps

    @wraps(action)
    def wrapped(*args: P.args, **kwargs: P.kwargs) -> R:
        for attempt in range(3):
            try:
                return action(*args, **kwargs)
            except (psycopg.errors.SerializationFailure, psycopg.errors.DeadlockDetected):
                if attempt == 2:
                    raise
                logger.warning("database.retry operation=%s retry=%d", action.__name__, attempt + 1)
                time.sleep(0.025 * (2**attempt))
        raise AssertionError("Unreachable retry state")

    return wrapped


class LexoraDatabase:
    """One bounded pool per process. A context commits once or rolls back on failure."""

    def __init__(self, database_url: str) -> None:
        if not isinstance(database_url, str) or not database_url.strip():
            raise RuntimeError("LEXORA_DATABASE_URL is required for PostgreSQL.")
        try:
            psycopg.conninfo.conninfo_to_dict(database_url)
        except psycopg.Error:
            raise RuntimeError("Malformed LEXORA_DATABASE_URL for PostgreSQL.") from None
        self.database_url = database_url
        self._pid = os.getpid()
        self.pool = ConnectionPool(
            database_url,
            min_size=0,
            max_size=8,
            timeout=5,
            open=False,
            kwargs={"connect_timeout": 4, "row_factory": _row_factory, "cursor_factory": _TimedCursor},
            configure=_configure,
            check=ConnectionPool.check_connection,
        )
        try:
            self.pool.open()
            with self.connect() as conn:
                check_schema(conn)
        except Exception:
            self.close()
            raise

    def close(self) -> None:
        self.pool.close()

    @contextmanager
    def connect(self) -> Iterator[psycopg.Connection[Any]]:
        if self._pid != os.getpid():
            raise RuntimeError("Open a new PostgreSQL pool in each process.")
        started = time.monotonic()
        with self.pool.connection() as conn:
            acquired = time.monotonic()
            try:
                with conn.transaction():
                    yield conn
            except psycopg.errors.LockNotAvailable:
                logger.warning("database.lock_timeout")
                raise
            finally:
                elapsed = time.monotonic() - acquired
                if elapsed >= 1 or acquired - started >= 0.1:
                    logger.warning(
                        "database.pool_wait_ms=%d checkout_ms=%d", 1000 * (acquired - started), 1000 * elapsed
                    )

    transaction = connect

    def seed_dev_fixtures(self, issuer: str = DEV_ISSUER) -> None:
        """Seed deterministic P0 dev/test identities, staff grants, and desktop releases."""
        now = int(time.time())
        if os.environ.get("LEXORA_ENV", "development").strip().lower() not in {"development", "test"}:
            raise RuntimeError("Dev fixtures are prohibited outside dev/test.")
        future = now + 7 * 24 * 3600
        past = now - 3600

        users = [
            (
                "usr_minh",
                issuer,
                "dev-sub-user-minh",
                "minh.nguyen@lexora.local",
                "Nguyễn Minh (Sinh viên)",
                "user",
                "active",
                "free",
                1,
            ),
            (
                "usr_linh",
                issuer,
                "dev-sub-staff-linh",
                "linh.tran@lexora.local",
                "Trần Linh (Nhân viên vận hành)",
                "staff",
                "active",
                "plus",
                1,
            ),
            (
                "usr_huy_expired",
                issuer,
                "dev-sub-staff-huy",
                "huy.le@lexora.local",
                "Lê Huy (Nhân viên hết hạn quyền)",
                "staff",
                "active",
                "free",
                1,
            ),
            (
                "usr_an_admin",
                issuer,
                "dev-sub-admin-an",
                "an.pham@lexora.local",
                "Phạm An (Quản trị hệ thống)",
                "admin",
                "active",
                "ultra",
                1,
            ),
        ]

        grants = [
            ("gr_linh_support", "usr_linh", "support_tickets", '["TK-104", "TK-109"]', future, None),
            ("gr_linh_queue", "usr_linh", "ops_queue", "[]", future, None),
            ("gr_linh_alerts", "usr_linh", "ops_alerts", "[]", future, None),
            ("gr_linh_eval", "usr_linh", "eval_samples", "[]", future, None),
            ("gr_huy_expired", "usr_huy_expired", "support_tickets", '["TK-088"]', past, None),
        ]

        releases = [
            (
                "rel_win_x64_stable_1_2_0",
                "windows",
                "x64",
                "stable",
                "1.2.0",
                "1.2.0",
                "optional",
                "published",
                "Bản gốc Song Ngữ / Lexora Desktop 1.2.0 hỗ trợ đọc song ngữ và sao lưu ZIP.",
                "https://downloads.lexora.vn/desktop/stable/1.2.0/Lexora-Setup-1.2.0-x64.exe",
                "2026-12-18T10:00:00Z",
                None,
            ),
            (
                "rel_win_x64_stable_1_3_0",
                "windows",
                "x64",
                "stable",
                "1.3.0",
                "1.2.0",
                "recommended",
                "published",
                "Cải thiện khả năng đọc tài liệu nhiều cột và bổ sung kiểm tra phiên bản chính thức.",
                "https://downloads.lexora.vn/desktop/stable/1.3.0/Lexora-Setup-1.3.0-x64.exe",
                "2026-12-18T12:00:00Z",
                None,
            ),
            (
                "rel_win_x64_stable_1_3_1_revoked",
                "windows",
                "x64",
                "stable",
                "1.3.1",
                "1.2.0",
                "recommended",
                "revoked",
                "Bản sửa lỗi tạm thời đã bị thu hồi do sự cố kiểm tra phông chữ.",
                "https://downloads.lexora.vn/desktop/stable/1.3.1/Lexora-Setup-1.3.1-x64.exe",
                "2026-12-18T13:00:00Z",
                "2026-12-18T14:00:00Z",
            ),
            (
                "rel_win_x64_stable_1_4_0_draft",
                "windows",
                "x64",
                "stable",
                "1.4.0",
                "1.2.0",
                "optional",
                "draft",
                "Bản nháp chưa công bố cho đợt tiếp theo.",
                "https://downloads.lexora.vn/desktop/stable/1.4.0/Lexora-Setup-1.4.0-x64.exe",
                None,
                None,
            ),
            (
                "rel_win_x64_beta_1_4_0",
                "windows",
                "x64",
                "beta",
                "1.4.0",
                "1.2.0",
                "optional",
                "published",
                "Bản Beta thử nghiệm giao diện kiểm tra trích dẫn đa ngành.",
                "https://downloads.lexora.vn/desktop/beta/1.4.0/Lexora-Beta-1.4.0-x64.exe",
                "2026-12-18T15:00:00Z",
                None,
            ),
            (
                "rel_win_x64_internal_1_5_0",
                "windows",
                "x64",
                "internal",
                "1.5.0",
                "1.3.0",
                "optional",
                "published",
                "Bản Internal dành riêng cho nhóm kỹ thuật kiểm thử gói tải nền P1.",
                "https://downloads.lexora.vn/desktop/internal/1.5.0/Lexora-Internal-1.5.0-x64.exe",
                "2026-12-18T16:00:00Z",
                None,
            ),
        ]

        with self.connect() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 702)")
            if conn.execute("SELECT 1 FROM sqlite_imports LIMIT 1").fetchone():
                raise RuntimeError("Refusing to seed imported data.")
            for row in users:
                conn.execute(
                    """
                    INSERT INTO users
                        (id, issuer, subject, email, display_name, role, status, plan_code,
                         permission_version, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (*row, now, now),
                )
            for grant in grants:
                conn.execute(
                    """
                    INSERT INTO staff_grants
                        (id, user_id, scope, ticket_ids_json, expires_at, revoked_at,
                         granted_by, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, 'usr_an_admin', %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (*grant, now),
                )
            for rel in releases:
                conn.execute(
                    """
                    INSERT INTO desktop_releases
                        (id, os, arch, channel, version, minimum_supported_version,
                         update_policy, status, release_notes, download_url,
                         published_at, revoked_at, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (*rel, now),
                )

    @staticmethod
    def _row_to_user(row: Record) -> UserRecord:
        return UserRecord(
            id=row["id"],
            issuer=row["issuer"],
            subject=row["subject"],
            email=row["email"],
            display_name=row["display_name"],
            role=row["role"],
            status=row["status"],
            plan_code=row["plan_code"],
            permission_version=int(row["permission_version"]),
        )

    def get_user_by_id(self, user_id: str) -> UserRecord | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = %s", (user_id,)).fetchone()
            return self._row_to_user(row) if row else None

    def get_user_by_email(self, email: str) -> UserRecord | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE lower(email) = lower(%s)", (email,)).fetchone()
            return self._row_to_user(row) if row else None

    def get_or_create_oidc_user(self, issuer: str, subject: str, email: str, display_name: str) -> UserRecord:
        """Map verified OIDC (issuer, subject) to user. New external accounts default to 'user'."""
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE issuer = %s AND subject = %s",
                (issuer, subject),
            ).fetchone()
            if row:
                return self._row_to_user(row)
            user_id = f"usr_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO users
                    (id, issuer, subject, email, display_name, role, status, plan_code,
                     permission_version, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, 'user', 'active', 'free', 1, %s, %s)
                ON CONFLICT (issuer, subject) DO NOTHING
                """,
                (user_id, issuer, subject, email, display_name or email, now, now),
            )
            created = conn.execute(
                "SELECT * FROM users WHERE issuer = %s AND subject = %s", (issuer, subject)
            ).fetchone()
            assert created is not None
            return self._row_to_user(created)

    def list_users(self) -> list[UserRecord]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM users ORDER BY role, email").fetchall()
            return [self._row_to_user(r) for r in rows]

    def list_staff_grants(self, user_id: str | None = None) -> list[StaffGrantRecord]:
        query = "SELECT * FROM staff_grants"
        params: tuple[Any, ...] = ()
        if user_id is not None:
            query += " WHERE user_id = %s"
            params = (user_id,)
        query += " ORDER BY created_at DESC, id ASC"
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [
                StaffGrantRecord(
                    id=r["id"],
                    user_id=r["user_id"],
                    scope=r["scope"],
                    ticket_ids=tuple(json.loads(r["ticket_ids_json"] or "[]")),
                    expires_at=int(r["expires_at"]),
                    revoked_at=int(r["revoked_at"]) if r["revoked_at"] is not None else None,
                    granted_by=r["granted_by"],
                )
                for r in rows
            ]

    def get_active_staff_grants(self, user_id: str, now: int | None = None) -> list[StaffGrantRecord]:
        ts = int(time.time()) if now is None else now
        return [g for g in self.list_staff_grants(user_id) if g.revoked_at is None and g.expires_at > ts]

    def revoke_staff_grant(self, grant_id: str) -> StaffGrantRecord | None:
        now = int(time.time())
        with self.connect() as conn:
            updated = conn.execute(
                "UPDATE staff_grants SET revoked_at = COALESCE(revoked_at, %s) WHERE id = %s RETURNING *",
                (now, grant_id),
            ).fetchone()
            if not updated:
                return None
            return StaffGrantRecord(
                id=updated["id"],
                user_id=updated["user_id"],
                scope=updated["scope"],
                ticket_ids=tuple(json.loads(updated["ticket_ids_json"] or "[]")),
                expires_at=int(updated["expires_at"]),
                revoked_at=int(updated["revoked_at"]) if updated["revoked_at"] is not None else None,
                granted_by=updated["granted_by"],
            )

    def create_auth_transaction(
        self, state: str, nonce: str, code_verifier: str, redirect_to: str, ttl_seconds: int = 600
    ) -> None:
        expires_at = int(time.time()) + ttl_seconds
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO auth_transactions (state, nonce, code_verifier, redirect_to, expires_at)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (state, nonce, code_verifier, redirect_to, expires_at),
            )

    def get_auth_transaction(self, state: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM auth_transactions WHERE state = %s", (state,)).fetchone()
            return dict(row) if row else None

    def consume_auth_transaction(self, state: str) -> dict[str, Any] | None:
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute(
                """UPDATE auth_transactions SET consumed_at = %s
                   WHERE state = %s AND consumed_at IS NULL AND expires_at > %s RETURNING *""",
                (now, state, now),
            ).fetchone()
            return dict(row) if row else None

    def create_dev_idp_code(
        self,
        code: str,
        user_id: str,
        state: str,
        nonce: str,
        code_challenge: str,
        ttl_seconds: int = 180,
    ) -> None:
        expires_at = int(time.time()) + ttl_seconds
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO dev_idp_codes (code, user_id, state, nonce, code_challenge, expires_at)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (code, user_id, state, nonce, code_challenge, expires_at),
            )

    def consume_dev_idp_code(self, code: str) -> dict[str, Any] | None:
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute(
                """UPDATE dev_idp_codes SET consumed_at = %s
                   WHERE code = %s AND consumed_at IS NULL AND expires_at > %s RETURNING *""",
                (now, code, now),
            ).fetchone()
            return dict(row) if row else None

    def create_session(
        self,
        session_id: str,
        user: UserRecord,
        csrf_token: str,
        ttl_seconds: int,
    ) -> SessionRecord:
        now = int(time.time())
        expires_at = now + ttl_seconds
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO sessions
                    (id, user_id, csrf_token, permission_version, created_at, expires_at, last_seen_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (session_id, user.id, csrf_token, user.permission_version, now, expires_at, now),
            )
        return SessionRecord(
            id=session_id,
            user_id=user.id,
            csrf_token=csrf_token,
            permission_version=user.permission_version,
            created_at=now,
            expires_at=expires_at,
            revoked_at=None,
            last_seen_at=now,
        )

    def get_session(self, session_id: str) -> SessionRecord | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = %s", (session_id,)).fetchone()
            if not row:
                return None
            return SessionRecord(
                id=row["id"],
                user_id=row["user_id"],
                csrf_token=row["csrf_token"],
                permission_version=int(row["permission_version"]),
                created_at=int(row["created_at"]),
                expires_at=int(row["expires_at"]),
                revoked_at=int(row["revoked_at"]) if row["revoked_at"] is not None else None,
                last_seen_at=int(row["last_seen_at"]),
            )

    def touch_session(self, session_id: str) -> None:
        now = int(time.time())
        with self.connect() as conn:
            conn.execute("UPDATE sessions SET last_seen_at = %s WHERE id = %s", (now, session_id))

    def revoke_session(self, session_id: str) -> bool:
        now = int(time.time())
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE sessions SET revoked_at = COALESCE(revoked_at, %s) WHERE id = %s",
                (now, session_id),
            )
            return cur.rowcount > 0

    def expire_session_for_test(self, session_id: str, expires_at: int) -> None:
        with self.connect() as conn:
            conn.execute("UPDATE sessions SET expires_at = %s WHERE id = %s", (expires_at, session_id))

    def log_audit(
        self,
        *,
        actor_user_id: str | None,
        actor_role: str | None,
        action: str,
        resource: str,
        decision: str,
        reason: str,
        metadata: dict[str, Any] | None = None,
    ) -> str:
        event_id = f"aud_{uuid.uuid4().hex[:12]}"
        now = int(time.time())
        safe_meta = json.dumps(metadata or {}, ensure_ascii=False)
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_logs
                    (id, actor_user_id, actor_role, action, resource, decision, reason,
                     metadata_json, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (event_id, actor_user_id, actor_role, action, resource, decision, reason, safe_meta, now),
            )
        return event_id

    def list_audit_logs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM audit_logs ORDER BY created_at DESC, created_seq DESC LIMIT %s",
                (limit,),
            ).fetchall()
            return [
                {
                    "id": r["id"],
                    "actor_user_id": r["actor_user_id"],
                    "actor_role": r["actor_role"],
                    "action": r["action"],
                    "resource": r["resource"],
                    "decision": r["decision"],
                    "reason": r["reason"],
                    "metadata": json.loads(r["metadata_json"] or "{}"),
                    "created_at": int(r["created_at"]),
                }
                for r in rows
            ]

    def list_releases(
        self,
        *,
        os_name: str | None = None,
        arch: str | None = None,
        channel: str | None = None,
        status: str | None = None,
    ) -> list[ReleaseRecord]:
        clauses: list[str] = []
        params: list[Any] = []
        if os_name is not None:
            clauses.append("lower(os) = lower(%s)")
            params.append(os_name)
        if arch is not None:
            clauses.append("lower(arch) = lower(%s)")
            params.append(arch)
        if channel is not None:
            clauses.append("lower(channel) = lower(%s)")
            params.append(channel)
        if status is not None:
            clauses.append("lower(status) = lower(%s)")
            params.append(status)

        sql = "SELECT * FROM desktop_releases"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY created_at DESC, id ASC"
        with self.connect() as conn:
            rows = conn.execute(sql, tuple(params)).fetchall()
            return [
                ReleaseRecord(
                    id=r["id"],
                    os=r["os"],
                    arch=r["arch"],
                    channel=r["channel"],
                    version=r["version"],
                    minimum_supported_version=r["minimum_supported_version"],
                    update_policy=r["update_policy"],
                    status=r["status"],
                    release_notes=r["release_notes"],
                    download_url=r["download_url"],
                    published_at=r["published_at"],
                    revoked_at=r["revoked_at"],
                )
                for r in rows
            ]

    def upsert_release(self, release: ReleaseRecord) -> None:
        now = int(time.time())
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO desktop_releases
                    (id, os, arch, channel, version, minimum_supported_version,
                     update_policy, status, release_notes, download_url,
                     published_at, revoked_at, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT(os, arch, channel, version) DO UPDATE SET
                    minimum_supported_version = excluded.minimum_supported_version,
                    update_policy = excluded.update_policy,
                    status = excluded.status,
                    release_notes = excluded.release_notes,
                    download_url = excluded.download_url,
                    published_at = excluded.published_at,
                    revoked_at = excluded.revoked_at
                """,
                (
                    release.id,
                    release.os.lower(),
                    release.arch.lower(),
                    release.channel.lower(),
                    release.version,
                    release.minimum_supported_version,
                    release.update_policy,
                    release.status,
                    release.release_notes,
                    release.download_url,
                    release.published_at,
                    release.revoked_at,
                    now,
                ),
            )
