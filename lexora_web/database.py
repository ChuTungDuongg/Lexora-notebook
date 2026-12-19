"""SQLite repository layer for Lexora Web (designed for Day 03 PostgreSQL migration)."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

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


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'staff', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'disabled')),
    plan_code TEXT NOT NULL DEFAULT 'free' CHECK (plan_code IN ('free', 'plus', 'pro', 'ultra')),
    permission_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
);

CREATE TABLE IF NOT EXISTS staff_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    scope TEXT NOT NULL,
    ticket_ids_json TEXT NOT NULL DEFAULT '[]',
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    granted_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_transactions (
    state TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_to TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS dev_idp_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    state TEXT NOT NULL,
    nonce TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    csrf_token TEXT NOT NULL,
    permission_version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT,
    actor_role TEXT,
    action TEXT NOT NULL,
    resource TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
    reason TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS desktop_releases (
    id TEXT PRIMARY KEY,
    os TEXT NOT NULL,
    arch TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('stable', 'beta', 'internal')),
    version TEXT NOT NULL,
    minimum_supported_version TEXT NOT NULL,
    update_policy TEXT NOT NULL CHECK (update_policy IN ('optional', 'recommended', 'required')),
    status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'revoked')),
    release_notes TEXT NOT NULL,
    download_url TEXT NOT NULL,
    published_at TEXT,
    revoked_at TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (os, arch, channel, version)
);
"""


class LexoraDatabase:
    """Thread-safe SQLite store for sessions, RBAC, audit logs, and release fixtures."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = sqlite3.connect(str(self.db_path), timeout=15.0)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA busy_timeout = 15000")
            conn.execute("PRAGMA foreign_keys = ON")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    @contextmanager
    def begin_immediate(self) -> Iterator[sqlite3.Connection]:
        """Serialize read/check/write decisions across API and worker processes."""
        with self.connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            yield conn

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(SCHEMA_SQL)
            from lexora_web.library.schema import migrate
            migrate(conn)
            from lexora_web.ingestion.schema import migrate as migrate_ingestion
            migrate_ingestion(conn)
            from lexora_web.ai.schema import migrate as migrate_ai
            migrate_ai(conn)
            from lexora_web.translation.schema import migrate as migrate_translation
            migrate_translation(conn)
            from lexora_web.admin_ops.schema import migrate as migrate_admin_ops
            migrate_admin_ops(conn)

    def seed_dev_fixtures(self, issuer: str = DEV_ISSUER) -> None:
        """Seed deterministic P0 dev/test identities, staff grants, and desktop releases."""
        now = int(time.time())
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
            for row in users:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO users
                        (id, issuer, subject, email, display_name, role, status, plan_code,
                         permission_version, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*row, now, now),
                )
            for grant in grants:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO staff_grants
                        (id, user_id, scope, ticket_ids_json, expires_at, revoked_at,
                         granted_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'usr_an_admin', ?)
                    """,
                    (*grant, now),
                )
            for rel in releases:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO desktop_releases
                        (id, os, arch, channel, version, minimum_supported_version,
                         update_policy, status, release_notes, download_url,
                         published_at, revoked_at, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*rel, now),
                )

    @staticmethod
    def _row_to_user(row: sqlite3.Row) -> UserRecord:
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
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return self._row_to_user(row) if row else None

    def get_user_by_email(self, email: str) -> UserRecord | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE lower(email) = lower(?)", (email,)
            ).fetchone()
            return self._row_to_user(row) if row else None

    def get_or_create_oidc_user(
        self, issuer: str, subject: str, email: str, display_name: str
    ) -> UserRecord:
        """Map verified OIDC (issuer, subject) to user. New external accounts default to 'user'."""
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE issuer = ? AND subject = ?",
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
                VALUES (?, ?, ?, ?, ?, 'user', 'active', 'free', 1, ?, ?)
                """,
                (user_id, issuer, subject, email, display_name or email, now, now),
            )
            created = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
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
            query += " WHERE user_id = ?"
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
        return [
            g
            for g in self.list_staff_grants(user_id)
            if g.revoked_at is None and g.expires_at > ts
        ]

    def revoke_staff_grant(self, grant_id: str) -> StaffGrantRecord | None:
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM staff_grants WHERE id = ?", (grant_id,)).fetchone()
            if not row:
                return None
            conn.execute(
                "UPDATE staff_grants SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?",
                (now, grant_id),
            )
            updated = conn.execute("SELECT * FROM staff_grants WHERE id = ?", (grant_id,)).fetchone()
            assert updated is not None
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
                VALUES (?, ?, ?, ?, ?)
                """,
                (state, nonce, code_verifier, redirect_to, expires_at),
            )

    def get_auth_transaction(self, state: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM auth_transactions WHERE state = ?", (state,)).fetchone()
            return dict(row) if row else None

    def consume_auth_transaction(self, state: str) -> dict[str, Any] | None:
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM auth_transactions WHERE state = ?", (state,)).fetchone()
            if not row or row["consumed_at"] is not None or int(row["expires_at"]) <= now:
                return None
            cur = conn.execute(
                "UPDATE auth_transactions SET consumed_at = ? WHERE state = ? AND consumed_at IS NULL",
                (now, state),
            )
            if cur.rowcount != 1:
                return None
            return dict(row)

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
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (code, user_id, state, nonce, code_challenge, expires_at),
            )

    def consume_dev_idp_code(self, code: str) -> dict[str, Any] | None:
        now = int(time.time())
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM dev_idp_codes WHERE code = ?", (code,)).fetchone()
            if not row or row["consumed_at"] is not None or int(row["expires_at"]) <= now:
                return None
            cur = conn.execute(
                "UPDATE dev_idp_codes SET consumed_at = ? WHERE code = ? AND consumed_at IS NULL",
                (now, code),
            )
            if cur.rowcount != 1:
                return None
            return dict(row)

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
                VALUES (?, ?, ?, ?, ?, ?, ?)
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
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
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
            conn.execute("UPDATE sessions SET last_seen_at = ? WHERE id = ?", (now, session_id))

    def revoke_session(self, session_id: str) -> bool:
        now = int(time.time())
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?",
                (now, session_id),
            )
            return cur.rowcount > 0

    def expire_session_for_test(self, session_id: str, expires_at: int) -> None:
        with self.connect() as conn:
            conn.execute("UPDATE sessions SET expires_at = ? WHERE id = ?", (expires_at, session_id))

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
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (event_id, actor_user_id, actor_role, action, resource, decision, reason, safe_meta, now),
            )
        return event_id

    def list_audit_logs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT ?",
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
            clauses.append("lower(os) = lower(?)")
            params.append(os_name)
        if arch is not None:
            clauses.append("lower(arch) = lower(?)")
            params.append(arch)
        if channel is not None:
            clauses.append("lower(channel) = lower(?)")
            params.append(channel)
        if status is not None:
            clauses.append("lower(status) = lower(?)")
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
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
