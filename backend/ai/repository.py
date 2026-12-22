"""Transactional PostgreSQL token ledger. All decisions share a write transaction."""

from __future__ import annotations

import hashlib
import time
import uuid
from contextlib import nullcontext
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import psycopg

from backend.config import WebSettings
from backend.database import LexoraDatabase, UserRecord
from backend.ingestion.accounting import current_billing_period

from .policy import (
    MODELS_BY_ID,
    build_quota_summary_vi,
    next_billing_period_reset_ts,
    normalize_model_id,
    plan_spec,
)

Row = dict[str, Any]


class LedgerError(ValueError):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code, self.code, self.message = status_code, code, message


def timestamp(now: int | None) -> int:
    return int(time.time()) if now is None else now


def available(bucket: Row) -> int:
    return int(bucket["granted_tokens"] - bucket["held_tokens"] - bucket["settled_tokens"])


def require_tx(conn: psycopg.Connection[Any]) -> None:
    if conn.info.transaction_status != psycopg.pq.TransactionStatus.INTRANS:
        raise RuntimeError("Token ledger requires an active transaction")


class TokenLedgerRepository:
    # Explicit fixture grants apply to every repository for that test database.
    # Production admission never populates this registry.
    _fixture_grants: dict[str, dict[tuple[str, str, str], tuple[int, int]]] = {}

    def __init__(self, db: LexoraDatabase, settings: WebSettings) -> None:
        self.db, self.settings = db, settings
        self._test_grants = (
            self._fixture_grants.setdefault(hashlib.sha256(settings.database_url.encode()).hexdigest(), {})
            if settings.env == "test"
            else {}
        )

    def _plan(
        self, conn: psycopg.Connection[Any], user: UserRecord, now: int, require_active: bool = True
    ) -> tuple[UserRecord, bool]:
        state = conn.execute("SELECT * FROM user_plan_states WHERE user_id=%s", (user.id,)).fetchone()
        active = user.status == "active" and (
            state is None
            or (
                state["plan_status"] == "active"
                and (state["expires_at"] is None or state["expires_at"] > now)
            )
        )
        if require_active and not active:
            raise LedgerError(403, "PLAN_INACTIVE", "Gói tài khoản không còn hoạt động.")
        return replace(user, plan_code=state["plan_code"]) if state else user, active

    def ensure_user_buckets_in_tx(
        self,
        conn: psycopg.Connection[Any],
        user: UserRecord,
        billing_period: str,
        now: int,
        *,
        require_active: bool = True,
    ) -> dict[str, Row]:
        require_tx(conn)
        user, _ = self._plan(conn, user, now, require_active)
        spec = plan_spec(user.plan_code)
        for bucket in ("total", "pro", "ultra"):
            grant = getattr(spec, bucket)
            override = self._test_grants.get((user.id, billing_period, bucket))
            if override and grant <= override[1]:
                grant = override[0]
            conn.execute(
                """INSERT INTO token_buckets(user_id,billing_period,bucket,granted_tokens,updated_at)
                VALUES(%s,%s,%s,%s,%s) ON CONFLICT(user_id,billing_period,bucket) DO UPDATE SET
                granted_tokens=GREATEST(token_buckets.granted_tokens,excluded.granted_tokens),updated_at=excluded.updated_at""",
                (user.id, billing_period, bucket, grant, now),
            )
        return self._buckets(conn, user.id, billing_period)

    def _buckets(self, conn: psycopg.Connection[Any], user_id: str, period: str) -> dict[str, Row]:
        return {
            r["bucket"]: dict(r)
            for r in conn.execute(
                "SELECT * FROM token_buckets WHERE user_id=%s AND billing_period=%s ORDER BY CASE bucket WHEN 'total' THEN 0 WHEN 'pro' THEN 1 ELSE 2 END FOR UPDATE",
                (user_id, period),
            )
        }

    def set_bucket_grant_for_test(
        self, user_id: str, billing_period: str, bucket: str, granted_tokens: int
    ) -> None:
        if self.settings.env != "test":
            raise RuntimeError("Test grants require a test environment")
        with self.db.transaction() as conn:
            row = conn.execute("SELECT plan_code FROM users WHERE id=%s", (user_id,)).fetchone()
            if row is None:
                raise LedgerError(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.")
            state = conn.execute(
                "SELECT plan_code FROM user_plan_states WHERE user_id=%s", (user_id,)
            ).fetchone()
            limit = getattr(plan_spec(state[0] if state else row[0]), bucket)
            conn.execute(
                """INSERT INTO token_buckets(user_id,billing_period,bucket,granted_tokens,updated_at)
                VALUES(%s,%s,%s,%s,%s) ON CONFLICT(user_id,billing_period,bucket)
                DO UPDATE SET granted_tokens=excluded.granted_tokens,updated_at=excluded.updated_at""",
                (user_id, billing_period, bucket, granted_tokens, timestamp(None)),
            )
        self._test_grants[(user_id, billing_period, bucket)] = (granted_tokens, limit)

    def set_subsidy_cap(self, billing_period: str, cap_tokens: int) -> None:
        with self.db.transaction() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(702,hashtext(%s))", (billing_period,))
            conn.execute(
                "INSERT INTO subsidy_budget_caps VALUES(%s,%s,%s) ON CONFLICT(billing_period) DO UPDATE SET cap_tokens=excluded.cap_tokens,updated_at=excluded.updated_at",
                (billing_period, cap_tokens, timestamp(None)),
            )

    def get_subsidy_cap_in_tx(self, conn: psycopg.Connection[Any], billing_period: str) -> int:
        require_tx(conn)
        row = conn.execute(
            "SELECT cap_tokens FROM subsidy_budget_caps WHERE billing_period=%s", (billing_period,)
        ).fetchone()
        return row[0] if row else self.settings.free_subsidy_budget_cap

    def set_plan_state(
        self, user_id: str, plan_code: str, plan_status: str = "active", expires_at: int | None = None
    ) -> None:
        plan_spec(plan_code)
        with self.db.transaction() as conn:
            conn.execute("SELECT id FROM users WHERE id=%s FOR NO KEY UPDATE", (user_id,))
            conn.execute(
                "INSERT INTO user_plan_states VALUES(%s,%s,%s,%s,%s) ON CONFLICT(user_id) DO UPDATE SET plan_code=excluded.plan_code,plan_status=excluded.plan_status,expires_at=excluded.expires_at,updated_at=excluded.updated_at",
                (user_id, plan_code, plan_status, expires_at, timestamp(None)),
            )
            conn.execute(
                "UPDATE users SET plan_code=%s,updated_at=%s WHERE id=%s",
                (plan_code, timestamp(None), user_id),
            )

    def _admit_subsidy(
        self, conn: psycopg.Connection[Any], user_id: str, period: str, potential: int
    ) -> None:
        conn.execute("SELECT pg_advisory_xact_lock(702,hashtext(%s))", (period,))
        if conn.execute(
            """SELECT 1 FROM free_translation_subsidies
            WHERE owner_id=%s AND billing_period=%s AND status='active'""",
            (user_id, period),
        ).fetchone():
            raise LedgerError(
                409,
                "FREE_SUBSIDY_BUSY",
                "Đang có lượt dịch hỗ trợ Free khác đang xử lý. Vui lòng chờ hoàn tất.",
            )
        used = next(
            conn.execute(
                """SELECT COALESCE(SUM(subsidized_tokens+reserved_cap_tokens),0)
            FROM free_translation_subsidies WHERE billing_period=%s AND status IN ('active','settled')""",
                (period,),
            )
        )[0]
        if potential > 0 and used + potential > self.get_subsidy_cap_in_tx(conn, period):
            raise LedgerError(429, "SUBSIDY_CAP_REACHED", "Đã chạm trần hỗ trợ mô phỏng của kỳ này.")

    def check_free_upload_and_subsidy_admission_in_tx(
        self,
        conn: psycopg.Connection[Any],
        user: UserRecord,
        billing_period: str,
        now: int,
        *,
        with_translate: bool = False,
        estimated_tokens: int = 0,
    ) -> None:
        buckets = self.ensure_user_buckets_in_tx(conn, user, billing_period, now)
        user, _ = self._plan(conn, user, now)
        balance = available(buckets["total"])
        if balance <= 0:
            raise LedgerError(429, "TOKEN_QUOTA_EXCEEDED", "Đã hết hạn mức token trong kỳ này.")
        if with_translate and user.plan_code == "free":
            self._admit_subsidy(conn, user.id, billing_period, max(0, estimated_tokens - balance))

    def _operation(self, conn: psycopg.Connection[Any], owner_id: str, operation_id: str) -> Row:
        row = conn.execute(
            "SELECT * FROM ai_operations WHERE id=%s AND owner_id=%s FOR UPDATE", (operation_id, owner_id)
        ).fetchone()
        if row is None:
            raise LedgerError(404, "OPERATION_NOT_FOUND", "Không tìm thấy thao tác AI.")
        result = dict(row)
        result["attempts"] = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM ai_attempts WHERE operation_id=%s ORDER BY attempt_number", (operation_id,)
            )
        ]
        return result

    def _insert(self, conn: psycopg.Connection[Any], table: str, values: Row) -> None:
        require_tx(conn)
        # Identifiers come exclusively from internal constants.
        conn.execute(
            f"INSERT INTO {table}({','.join(values)}) VALUES({','.join('%s' for _ in values)})",
            tuple(values.values()),
        )

    def _entry(
        self,
        conn: psycopg.Connection[Any],
        op: Row,
        bucket: str,
        kind: str,
        now: int,
        *,
        held: int = 0,
        settled: int = 0,
        subsidy: int = 0,
        attempt_id: str | None = None,
    ) -> None:
        self._insert(
            conn,
            "token_ledger_entries",
            dict(
                id=uuid.uuid4().hex,
                user_id=op["owner_id"],
                billing_period=op["billing_period"],
                bucket=bucket,
                operation_id=op["id"],
                attempt_id=attempt_id,
                entry_type=kind,
                delta_held=held,
                delta_settled=settled,
                delta_subsidy=subsidy,
                created_at=now,
            ),
        )

    def _adjust(
        self,
        conn: psycopg.Connection[Any],
        op: Row,
        bucket: str,
        now: int,
        *,
        held: int = 0,
        settled: int = 0,
        subsidy: int = 0,
    ) -> None:
        require_tx(conn)
        conn.execute(
            """UPDATE token_buckets SET held_tokens=held_tokens+%s,
            settled_tokens=settled_tokens+%s,subsidized_tokens=subsidized_tokens+%s,updated_at=%s
            WHERE user_id=%s AND billing_period=%s AND bucket=%s""",
            (held, settled, subsidy, now, op["owner_id"], op["billing_period"], bucket),
        )

    def reserve_operation(
        self,
        user: UserRecord,
        *,
        idempotency_key: str,
        operation_type: str,
        request_fingerprint: str,
        model_id: str,
        document_id: str | None,
        document_version_id: str | None,
        scope: str,
        estimated_tokens: int,
        client_source: str = "web",
        now: int | None = None,
        allow_free_subsidy_override: bool | None = None,
        conn: psycopg.Connection[Any] | None = None,
    ) -> tuple[Row, bool]:
        now = timestamp(now)
        with nullcontext(conn) if conn is not None else self.db.transaction() as conn:
            row = conn.execute("SELECT * FROM users WHERE id=%s FOR NO KEY UPDATE", (user.id,)).fetchone()
            if not row or row["status"] != "active" or row["permission_version"] != user.permission_version:
                raise LedgerError(403, "ACCESS_REVOKED", "Quyền truy cập đã thay đổi.")
            user = self.db._row_to_user(row)
            old = conn.execute(
                """SELECT * FROM ai_operations WHERE owner_id=%s
                AND idempotency_key=%s""",
                (user.id, idempotency_key),
            ).fetchone()
            if old:
                if (
                    old["request_fingerprint"] != request_fingerprint
                    or old["operation_type"] != operation_type
                ):
                    raise LedgerError(
                        409, "IDEMPOTENCY_CONFLICT", "Khóa yêu cầu đã được dùng cho nội dung khác."
                    )
                return self._operation(conn, user.id, old["id"]), True
            if conn.execute(
                "SELECT 1 FROM vision_keys WHERE owner_id=%s AND request_key=%s "
                "UNION ALL SELECT 1 FROM qa_answers WHERE owner_id=%s AND request_key=%s",
                (user.id, idempotency_key, user.id, idempotency_key),
            ).fetchone():
                raise LedgerError(409, "IDEMPOTENCY_CONFLICT", "Khóa yêu cầu đã được dùng cho nội dung khác.")
            if estimated_tokens < 0:
                raise LedgerError(400, "INVALID_TOKEN_ESTIMATE", "Ước tính token không hợp lệ.")
            user, _ = self._plan(conn, user, now)
            model_id = normalize_model_id(model_id)
            if model_id == "vinai_offline":
                raise LedgerError(400, "OFFLINE_MODEL_LOCAL_ONLY", "VinAI chỉ chạy ngoại tuyến.")
            model = MODELS_BY_ID.get(model_id)
            if model is None:
                raise LedgerError(400, "MODEL_NOT_FOUND", "Mô hình không hợp lệ.")
            if model.sub_bucket and getattr(plan_spec(user.plan_code), model.sub_bucket) == 0:
                raise LedgerError(403, "MODEL_NOT_IN_PLAN", "Mô hình không thuộc gói hiện tại.")
            period = current_billing_period(now)
            buckets = self.ensure_user_buckets_in_tx(conn, user, period, now)
            count = next(
                conn.execute(
                    """SELECT COUNT(*) FROM ai_operations WHERE owner_id=%s
                AND status IN ('held','dispatched','unknown')""",
                    (user.id,),
                )
            )[0]
            if count >= self.settings.ai_max_concurrent_ops:
                raise LedgerError(429, "CONCURRENCY_LIMIT_REACHED", "Đã đạt giới hạn thao tác đồng thời.")
            balance = available(buckets["total"])
            eligible = (
                user.plan_code == "free"
                and operation_type == "translate"
                and model_id == "lexora_ai"
                and balance > 0
                and not conn.execute(
                    "SELECT 1 FROM free_translation_subsidies WHERE owner_id=%s AND document_id=%s",
                    (user.id, document_id),
                ).fetchone()
            )
            if allow_free_subsidy_override is False:
                eligible = False
            if balance <= 0 or (estimated_tokens > balance and not eligible):
                raise LedgerError(429, "TOKEN_QUOTA_EXCEEDED", "Đã hết hạn mức token trong kỳ này.")
            if eligible and estimated_tokens >= balance:
                self._admit_subsidy(conn, user.id, period, max(0, estimated_tokens - balance))
            if model.sub_bucket and available(buckets[model.sub_bucket]) < estimated_tokens:
                raise LedgerError(429, "MODEL_QUOTA_EXCEEDED", "Đã hết hạn mức mô hình trong kỳ này.")
            hold = min(estimated_tokens, balance)
            sub_hold = estimated_tokens if model.sub_bucket else 0
            op: Row = dict(
                id=uuid.uuid4().hex,
                owner_id=user.id,
                idempotency_key=idempotency_key,
                operation_type=operation_type,
                request_fingerprint=request_fingerprint,
                billing_period=period,
                plan_code=user.plan_code,
                model_id=model_id,
                sub_bucket=model.sub_bucket,
                document_id=document_id,
                document_version_id=document_version_id,
                scope=scope,
                client_source=client_source,
                status="held",
                estimated_tokens=estimated_tokens,
                held_total_tokens=hold,
                held_sub_tokens=sub_hold,
                subsidy_eligible=int(eligible),
                created_at=now,
                updated_at=now,
            )
            self._insert(conn, "ai_operations", op)
            for bucket, amount in [("total", hold)] + (
                [(model.sub_bucket, sub_hold)] if model.sub_bucket else []
            ):
                self._adjust(conn, op, bucket, now, held=amount)
                self._entry(conn, op, bucket, "hold", now, held=amount)
            if eligible:
                self._insert(
                    conn,
                    "free_translation_subsidies",
                    dict(
                        id=uuid.uuid4().hex,
                        owner_id=user.id,
                        billing_period=period,
                        document_id=document_id,
                        document_version_id=document_version_id,
                        operation_id=op["id"],
                        scope=scope,
                        status="active",
                        reserved_cap_tokens=max(0, estimated_tokens - hold),
                        created_at=now,
                        updated_at=now,
                    ),
                )
            return self._operation(conn, user.id, op["id"]), False

    def mark_dispatched(
        self,
        owner_id: str,
        operation_id: str,
        now: int | None = None,
        *,
        conn: psycopg.Connection[Any] | None = None,
    ) -> Row:
        now = timestamp(now)
        with nullcontext(conn) if conn is not None else self.db.transaction() as conn:
            updated = conn.execute(
                """UPDATE ai_operations SET status='dispatched',updated_at=%s
                WHERE id=%s AND owner_id=%s AND status='held'""",
                (now, operation_id, owner_id),
            ).rowcount
            if not updated:
                raise LedgerError(409, "DISPATCH_ALREADY_CLAIMED", "Thao tác đã được nhận xử lý.")
            attempt = dict(
                id=uuid.uuid4().hex,
                operation_id=operation_id,
                attempt_number=1,
                status="dispatched",
                dispatched_at=now,
            )
            self._insert(conn, "ai_attempts", attempt)
            return dict(next(conn.execute("SELECT * FROM ai_attempts WHERE id=%s", (attempt["id"],))))

    def _attempt(self, conn: psycopg.Connection[Any], op: Row, attempt_id: str) -> Row:
        row = conn.execute(
            "SELECT * FROM ai_attempts WHERE id=%s AND operation_id=%s", (attempt_id, op["id"])
        ).fetchone()
        if row is None:
            raise LedgerError(404, "ATTEMPT_NOT_FOUND", "Không tìm thấy lần xử lý.")
        return dict(row)

    def mark_unknown(
        self,
        owner_id: str,
        operation_id: str,
        attempt_id: str,
        error_code: str,
        error_message: str,
        *,
        partial_event_id: str | None = None,
        partial_tokens: int = 0,
        now: int | None = None,
    ) -> Row:
        now = timestamp(now)
        with self.db.transaction() as conn:
            op = self._operation(conn, owner_id, operation_id)
            self._attempt(conn, op, attempt_id)
            if op["status"] not in ("dispatched", "unknown"):
                return op
            if partial_event_id and partial_tokens > 0:
                self._record(
                    conn, op, attempt_id, partial_event_id, partial_tokens, False, 1, False, None, None, now
                )
            conn.execute(
                """UPDATE ai_operations SET status='unknown',error_code=%s,error_message=%s,updated_at=%s
                WHERE id=%s""",
                (error_code, error_message, now, operation_id),
            )
            conn.execute(
                "UPDATE ai_attempts SET status='unknown',error_code=%s WHERE id=%s", (error_code, attempt_id)
            )
            return self._operation(conn, owner_id, operation_id)

    def record_usage_event_and_settle(
        self,
        owner_id: str,
        operation_id: str,
        attempt_id: str,
        *,
        event_id: str,
        reported_tokens: int,
        is_cumulative: bool = False,
        sequence_no: int = 1,
        is_final: bool = True,
        result_text: str | None = None,
        termination_reason: str | None = None,
        now: int | None = None,
    ) -> Row:
        with self.db.transaction() as conn:
            op = self._operation(conn, owner_id, operation_id)
            if op['operation_type'] == 'chat':
                raise LedgerError(409, 'CHAT_RECONCILIATION_REQUIRED', 'Đối soát qua dịch vụ chat.')
            if (
                op["operation_type"] == "qa"
                and conn.execute("SELECT 1 FROM qa_meter WHERE operation_id=%s", (operation_id,)).fetchone()
            ):
                raise LedgerError(409, "QA_RECONCILIATION_REQUIRED", "Đối soát qua dịch vụ hỏi đáp.")
            if op["operation_type"] in ("vision_ocr", "table_extraction", "figure_understanding"):
                raise LedgerError(409, "VISION_RECONCILIATION_REQUIRED", "Đối soát tại checkpoint Vision.")
            if conn.execute(
                "SELECT 1 FROM translation_jobs WHERE operation_id=%s", (operation_id,)
            ).fetchone():
                raise LedgerError(
                    409, "BATCH_RECONCILIATION_REQUIRED", "Đối soát yêu cầu dịch qua checkpoint batch."
                )
            return self._record(
                conn,
                op,
                attempt_id,
                event_id,
                reported_tokens,
                is_cumulative,
                sequence_no,
                is_final,
                result_text,
                termination_reason,
                timestamp(now),
            )

    def _record(
        self,
        conn: psycopg.Connection[Any],
        op: Row,
        attempt_id: str,
        event_id: str,
        reported: int,
        cumulative: bool,
        sequence: int,
        final: bool,
        result: str | None,
        reason: str | None,
        now: int,
    ) -> Row:
        require_tx(conn)
        conn.execute("SELECT pg_advisory_xact_lock(704,hashtext(%s))", (event_id,))
        previous = conn.execute(
            "SELECT attempt_id FROM ai_usage_events WHERE event_id=%s", (event_id,)
        ).fetchone()
        if previous:
            if previous[0] != attempt_id:
                raise LedgerError(409, "USAGE_EVENT_CONFLICT", "Mã đối soát đã được sử dụng.")
            return op
        attempt = self._attempt(conn, op, attempt_id)
        if op["status"] in ("settled", "released"):
            return op
        if op["status"] not in ("dispatched", "unknown"):
            raise LedgerError(409, "OPERATION_NOT_DISPATCHED", "Thao tác chưa được gửi xử lý.")
        if reported < 0:
            raise LedgerError(400, "INVALID_USAGE", "Số token không hợp lệ.")
        delta = max(0, reported - attempt["max_cumulative_tokens"]) if cumulative else reported
        self._insert(
            conn,
            "ai_usage_events",
            dict(
                event_id=event_id,
                operation_id=op["id"],
                attempt_id=attempt_id,
                sequence_no=sequence,
                is_cumulative=int(cumulative),
                reported_tokens=reported,
                delta_tokens=delta,
                is_final=int(final),
                created_at=now,
            ),
        )
        conn.execute(
            "UPDATE ai_attempts SET verified_tokens=verified_tokens+%s,max_cumulative_tokens=%s WHERE id=%s",
            (
                delta,
                max(attempt["max_cumulative_tokens"], reported)
                if cumulative
                else attempt["max_cumulative_tokens"],
                attempt_id,
            ),
        )
        measured = next(
            conn.execute(
                "SELECT COALESCE(SUM(verified_tokens),0)::bigint FROM ai_attempts WHERE operation_id=%s",
                (op["id"],),
            )
        )[0]
        conn.execute("UPDATE ai_operations SET provider_reported_tokens=%s WHERE id=%s", (measured, op["id"]))
        if not final:
            return self._operation(conn, op["owner_id"], op["id"])
        actual = measured
        buckets = self._buckets(conn, op["owner_id"], op["billing_period"])
        hold = op["held_total_tokens"]
        charge = min(actual, hold + available(buckets["total"]))
        subsidy = max(0, actual - charge) if op["subsidy_eligible"] else 0
        durable_translation = conn.execute(
            "SELECT 1 FROM translation_jobs WHERE operation_id=%s", (op["id"],)
        ).fetchone()
        if op["operation_type"] in ("vision_ocr", "table_extraction", "figure_understanding"):
            charge = min(actual, hold)
        if durable_translation:
            # Day 06 consent reserves a whole-file ceiling once. Provider overrun remains
            # measurable without silently expanding the user's accepted reservation.
            charge = min(actual, hold)
            cap = conn.execute(
                "SELECT reserved_cap_tokens FROM free_translation_subsidies WHERE operation_id=%s",
                (op["id"],),
            ).fetchone()
            subsidy = min(max(0, actual - charge), cap[0]) if op["subsidy_eligible"] and cap else 0
        # Preserve the independent provider measurement even when the plan cannot pay it all.
        overrun = max(0, measured - charge - subsidy)
        if not durable_translation and not op["subsidy_eligible"]:
            # Preserve Day 05's package usage contract. The independent provider
            # measurement is retained losslessly in provider_reported_tokens/events.
            actual = charge
        released = max(0, hold - charge)
        for bucket, held, paid in [("total", hold, charge)] + (
            [
                (
                    op["sub_bucket"],
                    op["held_sub_tokens"],
                    min(charge, op["held_sub_tokens"] + available(buckets[op["sub_bucket"]])),
                )
            ]
            if op["sub_bucket"]
            else []
        ):
            refund = max(0, held - paid)
            self._adjust(
                conn, op, bucket, now, held=-held, settled=paid, subsidy=subsidy if bucket == "total" else 0
            )
            self._entry(
                conn,
                op,
                bucket,
                "settle_plan",
                now,
                held=-(held - refund),
                settled=paid,
                attempt_id=attempt_id,
            )
            if refund:
                self._entry(conn, op, bucket, "release", now, held=-refund, attempt_id=attempt_id)
        if subsidy:
            self._entry(conn, op, "total", "settle_subsidy", now, subsidy=subsidy, attempt_id=attempt_id)
        conn.execute(
            """UPDATE free_translation_subsidies SET status=%s,reserved_cap_tokens=0,
            subsidized_tokens=%s,updated_at=%s WHERE operation_id=%s""",
            ("settled" if subsidy else "closed", subsidy, now, op["id"]),
        )
        conn.execute(
            "UPDATE ai_attempts SET status='settled',finished_at=%s WHERE operation_id=%s", (now, op["id"])
        )
        conn.execute(
            """UPDATE ai_operations SET status='settled',actual_tokens=%s,plan_charged_tokens=%s,
            subsidized_tokens=%s,released_tokens=%s,result_text=%s,termination_reason=%s,usage_overrun_tokens=%s,updated_at=%s WHERE id=%s""",
            (actual, charge, subsidy, released, result, reason, overrun, now, op["id"]),
        )
        return self._operation(conn, op["owner_id"], op["id"])

    def _release(
        self,
        conn: psycopg.Connection[Any],
        op: Row,
        reason: str,
        allow: bool,
        now: int,
        *,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> Row:
        require_tx(conn)
        if op["status"] in ("released", "settled"):
            return op
        permitted = op["status"] == "held" or (
            op["status"] == "dispatched" and allow and not any(a["verified_tokens"] for a in op["attempts"])
        )
        if not permitted:
            raise LedgerError(409, "OPERATION_NOT_RELEASABLE", "Chưa xác định được chi phí xử lý.")
        for bucket, held in [("total", op["held_total_tokens"])] + (
            [(op["sub_bucket"], op["held_sub_tokens"])] if op["sub_bucket"] else []
        ):
            self._adjust(conn, op, bucket, now, held=-held)
            self._entry(conn, op, bucket, "release", now, held=-held)
        conn.execute(
            """UPDATE free_translation_subsidies SET status='closed',reserved_cap_tokens=0,
            updated_at=%s WHERE operation_id=%s""",
            (now, op["id"]),
        )
        conn.execute(
            """UPDATE ai_operations SET status='released',released_tokens=%s,termination_reason=%s,
            error_code=COALESCE(%s,error_code),error_message=COALESCE(%s,error_message),updated_at=%s WHERE id=%s""",
            (op["held_total_tokens"], reason, error_code, error_message, now, op["id"]),
        )
        conn.execute(
            "UPDATE ai_attempts SET status='failed',error_code=COALESCE(%s,error_code),finished_at=%s WHERE operation_id=%s",
            (error_code, now, op["id"]),
        )
        if op["operation_type"] == "qa":
            conn.execute(
                """UPDATE qa_answers SET state=%s,available_after=(
                SELECT granted_tokens-held_tokens-settled_tokens FROM token_buckets
                WHERE user_id=%s AND billing_period=%s AND bucket='total')
                WHERE operation_id=%s""",
                (
                    "cancelled" if reason == "cancelled_before_dispatch" else "provider_error",
                    op["owner_id"],
                    op["billing_period"],
                    op["id"],
                ),
            )
        return self._operation(conn, op["owner_id"], op["id"])

    def release_operation(
        self,
        owner_id: str,
        operation_id: str,
        *,
        reason: str = "released_before_dispatch",
        allow_from_dispatched_zero_usage: bool = False,
        error_code: str | None = None,
        error_message: str | None = None,
        now: int | None = None,
    ) -> Row:
        with self.db.transaction() as conn:
            return self._release(
                conn,
                self._operation(conn, owner_id, operation_id),
                reason,
                allow_from_dispatched_zero_usage,
                timestamp(now),
                error_code=error_code,
                error_message=error_message,
            )

    def cancel_operation(self, owner_id: str, operation_id: str, now: int | None = None) -> Row:
        now = timestamp(now)
        with self.db.transaction() as conn:
            durable = conn.execute(
                "SELECT id,status FROM translation_jobs WHERE owner_id=%s AND operation_id=%s FOR UPDATE",
                (owner_id, operation_id),
            ).fetchone()
            conn.execute(
                "SELECT operation_id FROM vision_jobs WHERE owner_id=%s AND operation_id=%s FOR UPDATE",
                (owner_id, operation_id),
            )
            op = self._operation(conn, owner_id, operation_id)
            if durable:
                if durable["status"] not in ("completed", "partial", "failed", "cancelled", "unknown"):
                    conn.execute(
                        "UPDATE translation_jobs SET status='cancel_requested',updated_at=%s WHERE id=%s",
                        (now, durable["id"]),
                    )
                return op
            if op["operation_type"] in ("vision_ocr", "table_extraction", "figure_understanding"):
                if op["status"] == "held":
                    conn.execute(
                        "UPDATE vision_jobs SET state='cancelled' WHERE operation_id=%s", (operation_id,)
                    )
                elif op["status"] in ("dispatched", "unknown"):
                    conn.execute(
                        "UPDATE ai_operations SET cancel_requested_at=%s WHERE id=%s", (now, operation_id)
                    )
                    return self._operation(conn, owner_id, operation_id)
            if op["status"] == "held":
                return self._release(conn, op, "cancelled_before_dispatch", False, now)
            if op["status"] in ("settled", "released"):
                return op
            attempt = op["attempts"][-1]
            if attempt["verified_tokens"] > 0:
                return self._record(
                    conn,
                    op,
                    attempt["id"],
                    "cancel_" + op["id"],
                    0,
                    False,
                    1,
                    True,
                    None,
                    "cancelled_partial",
                    now,
                )
            conn.execute(
                "UPDATE ai_operations SET cancel_requested_at=%s,status='unknown',updated_at=%s WHERE id=%s",
                (now, now, operation_id),
            )
            conn.execute("UPDATE ai_attempts SET status='unknown' WHERE id=%s", (attempt["id"],))
            return self._operation(conn, owner_id, operation_id)

    def get_quota_summary(
        self, user: UserRecord, now: int | None = None, *, conn: psycopg.Connection[Any] | None = None
    ) -> Row:
        now = timestamp(now)
        period = current_billing_period(now)
        with self.db.transaction() if conn is None else nullcontext(conn) as tx:
            require_tx(tx)
            user, active = self._plan(tx, user, now, False)
            buckets = self.ensure_user_buckets_in_tx(tx, user, period, now, require_active=False)
            total = buckets["total"]
            balance = available(total)
            used = next(
                tx.execute(
                    """SELECT COUNT(*) FROM upload_usage WHERE owner_id=%s
                AND billing_period=%s AND status='committed'""",
                    (user.id, period),
                )
            )[0]
            limit = plan_spec(user.plan_code).free_pdf_limit
            upload = dict(
                used_uploads=used,
                upload_limit=limit,
                remaining_uploads=max(0, limit - used) if limit is not None else None,
            )
            public_buckets = {
                name: dict(
                    granted=row["granted_tokens"],
                    used=row["settled_tokens"],
                    held=row["held_tokens"],
                    available=available(row),
                )
                for name, row in buckets.items()
            }
            return dict(
                user_id=user.id,
                plan_code=user.plan_code,
                plan_active=active,
                billing_period=period,
                **public_buckets,
                lexora_subsidized=total["subsidized_tokens"],
                reset_at=next_billing_period_reset_ts(period),
                buckets=buckets,
                plan_tokens=total["granted_tokens"],
                settled_tokens=total["settled_tokens"],
                used_tokens=total["settled_tokens"],
                held_tokens=total["held_tokens"],
                subsidized_tokens=total["subsidized_tokens"],
                available_tokens=balance,
                upload_usage=upload,
                can_use_ai=active and balance > 0,
                can_upload_new_pdf=active and balance > 0 and (limit is None or used < limit),
                can_read_existing_pdfs=True,
                is_sample_data=False,
                status_summary_vi=build_quota_summary_vi(
                    total["granted_tokens"], total["settled_tokens"], total["subsidized_tokens"], balance
                ),
            )

    def get_operation(self, owner_id: str, operation_id: str) -> Row | None:
        with self.db.connect() as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            try:
                return self._operation(conn, owner_id, operation_id)
            except LedgerError as exc:
                if exc.status_code == 404:
                    return None
                raise

    def list_operations(
        self, owner_id: str, *, billing_period: str | None = None, limit: int = 50, offset: int = 0
    ) -> Row:
        if not 1 <= limit <= 200 or offset < 0:
            raise LedgerError(400, "INVALID_PAGINATION", "Phân trang không hợp lệ.")
        where, args = "owner_id=%s", [owner_id]
        if billing_period is not None:
            where += " AND billing_period=%s"
            args.append(billing_period)
        with self.db.connect() as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            count = next(conn.execute(f"SELECT COUNT(*) FROM ai_operations WHERE {where}", args))[0]
            operations = [
                dict(row)
                for row in conn.execute(
                    f"SELECT * FROM ai_operations WHERE {where} ORDER BY created_at DESC,id LIMIT %s OFFSET %s",
                    [*args, limit, offset],
                )
            ]
            by_id = {op["id"]: op for op in operations}
            for op in operations:
                op["attempts"] = []
            if by_id:
                placeholders = ",".join("%s" for _ in by_id)
                for row in conn.execute(
                    f"SELECT * FROM ai_attempts WHERE operation_id IN ({placeholders}) ORDER BY attempt_number",
                    list(by_id),
                ):
                    by_id[row["operation_id"]]["attempts"].append(dict(row))
            return dict(operations=operations, total=count, limit=limit, offset=offset, is_sample_data=False)

    def daily_usage(self, user_id: str, days: int, *, now: int | None = None) -> list[Row]:
        seconds_per_day = 24 * 60 * 60
        end = timestamp(now) // seconds_per_day + 1
        start = end - days
        with self.db.connect() as conn:
            usage = dict(conn.execute(
                """SELECT created_at / %s AS day, SUM(delta_settled)
                   FROM token_ledger_entries
                   WHERE user_id=%s AND bucket='total' AND entry_type='settle_plan'
                     AND created_at >= %s AND created_at < %s
                   GROUP BY 1""",
                (seconds_per_day, user_id, start * seconds_per_day, end * seconds_per_day),
            ).fetchall())
        return [
            dict(date=datetime.fromtimestamp(day * seconds_per_day, UTC).date(), tokens=usage.get(day, 0))
            for day in range(start, end)
        ]

    def verify_ledger_invariants(self, user_id: str, billing_period: str) -> Row:
        with self.db.connect() as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            buckets = self._buckets(conn, user_id, billing_period)
            assert set(buckets) == {"total", "pro", "ultra"}
            for bucket, row in buckets.items():
                sums = conn.execute(
                    """SELECT COALESCE(SUM(delta_held),0),COALESCE(SUM(delta_settled),0),
                    COALESCE(SUM(delta_subsidy),0) FROM token_ledger_entries
                    WHERE user_id=%s AND billing_period=%s AND bucket=%s""",
                    (user_id, billing_period, bucket),
                ).fetchone()
                assert sums is not None and tuple(sums) == (
                    row["held_tokens"],
                    row["settled_tokens"],
                    row["subsidized_tokens"],
                )
                assert available(row) >= 0
            return dict(user_id=user_id, billing_period=billing_period, valid=True, buckets=buckets)
