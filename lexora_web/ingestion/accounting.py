"""Transactional upload usage backed by the live token allowance."""
import inspect
import time
import uuid
from datetime import UTC, datetime
from typing import Protocol

import psycopg


class TokenAllowanceAdapter(Protocol):
    def has_available_tokens(self, user_id: str, plan_code: str, *, conn: psycopg.Connection | None = None,
                             now: int | None = None, billing_period: str | None = None) -> tuple[bool, bool]: ...


class DevSampleTokenAllowanceAdapter:
    """Development sample only; replace with the Day 05 Token Ledger adapter."""
    def has_available_tokens(self, user_id: str, plan_code: str, *, conn: psycopg.Connection | None = None,
                             now: int | None = None, billing_period: str | None = None) -> tuple[bool, bool]:
        return True, True


class UploadQuotaError(ValueError):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code, self.code, self.message = status_code, code, message


def current_billing_period(now: int | None = None) -> str:
    return datetime.fromtimestamp(time.time() if now is None else now, UTC).strftime('%Y-%m')


class UploadAccountingService:
    def __init__(self, db, settings, token_adapter: TokenAllowanceAdapter | None = None):
        self.db, self.settings = db, settings
        from lexora_web.ai.adapter import TokenLedgerAllowanceAdapter
        self.token_adapter = token_adapter if token_adapter is not None else TokenLedgerAllowanceAdapter(db, settings)

    def _allowance(self, user, *, conn=None, now=None, billing_period=None):
        method = self.token_adapter.has_available_tokens
        # Preserve explicitly injected legacy two-argument fixtures.
        if 'conn' not in inspect.signature(method).parameters:
            return method(user.id, user.plan_code)
        return method(user.id, user.plan_code, conn=conn, now=now, billing_period=billing_period)

    def get_usage_summary(self, user, now=None) -> dict:
        period = current_billing_period(now)
        with self.db.connect() as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
            used = conn.execute("SELECT COUNT(*) FROM upload_usage WHERE owner_id=%s AND billing_period=%s AND status='committed'", (user.id, period)).fetchone()[0]
            available, sample = self._allowance(user, conn=conn, now=now, billing_period=period)
        limit = self.settings.free_upload_limit if user.plan_code == 'free' else None
        return dict(billing_period=period, plan_code=user.plan_code, used_uploads=used,
                    upload_limit=limit, remaining_uploads=max(0, limit-used) if limit is not None else None,
                    token_allowance_available=available, token_allowance_is_sample_data=sample)

    def check_and_record_upload_in_tx(self, conn, user, operation_id, document_version_id, now):
        if conn.info.transaction_status != psycopg.pq.TransactionStatus.INTRANS:
            raise RuntimeError('Upload accounting requires the caller transaction')
        if conn.execute('SELECT 1 FROM upload_usage WHERE owner_id=%s AND document_version_id=%s', (user.id, document_version_id)).fetchone():
            return
        period = current_billing_period(now)
        if user.plan_code == 'free':
            available, _ = self._allowance(user, conn=conn, now=now, billing_period=period)
            if not available:
                raise UploadQuotaError(429, 'TOKEN_QUOTA_EXCEEDED', 'Tài khoản đã hết hạn mức token trong kỳ này.')
            used = conn.execute("SELECT COUNT(*) FROM upload_usage WHERE owner_id=%s AND billing_period=%s AND status='committed'", (user.id, period)).fetchone()[0]
            if used >= self.settings.free_upload_limit:
                raise UploadQuotaError(429, 'UPLOAD_QUOTA_EXCEEDED', f'Tài khoản Free đã đạt giới hạn {self.settings.free_upload_limit} PDF trong kỳ này.')
        conn.execute("INSERT INTO upload_usage(id,owner_id,billing_period,operation_id,document_version_id,created_at) VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(owner_id,document_version_id) DO NOTHING",
                     ('usage_'+uuid.uuid4().hex, user.id, period, operation_id, document_version_id, now))
