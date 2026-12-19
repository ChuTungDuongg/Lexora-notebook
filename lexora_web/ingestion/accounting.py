"""Transactional upload usage; token availability is explicitly sample data until Day 05."""
import time
import uuid
from datetime import datetime, timezone
from typing import Protocol


class TokenAllowanceAdapter(Protocol):
    def has_available_tokens(self, user_id: str, plan_code: str) -> tuple[bool, bool]: ...


class DevSampleTokenAllowanceAdapter:
    """Development sample only; replace with the Day 05 Token Ledger adapter."""
    def has_available_tokens(self, user_id: str, plan_code: str) -> tuple[bool, bool]:
        return True, True


class UploadQuotaError(ValueError):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code, self.code, self.message = status_code, code, message


def current_billing_period(now: int | None = None) -> str:
    return datetime.fromtimestamp(time.time() if now is None else now, timezone.utc).strftime('%Y-%m')


class UploadAccountingService:
    def __init__(self, db, settings, token_adapter: TokenAllowanceAdapter | None = None):
        self.db, self.settings = db, settings
        self.token_adapter = token_adapter or DevSampleTokenAllowanceAdapter()

    def get_usage_summary(self, user, now=None) -> dict:
        period = current_billing_period(now)
        with self.db.connect() as conn:
            used = conn.execute("SELECT COUNT(*) FROM upload_usage WHERE owner_id=? AND billing_period=? AND status='committed'", (user.id, period)).fetchone()[0]
        limit = self.settings.free_upload_limit if user.plan_code == 'free' else None
        available, sample = self.token_adapter.has_available_tokens(user.id, user.plan_code)
        return dict(billing_period=period, plan_code=user.plan_code, used_uploads=used,
                    upload_limit=limit, remaining_uploads=max(0, limit-used) if limit is not None else None,
                    token_allowance_available=available, token_allowance_is_sample_data=sample)

    def check_and_record_upload_in_tx(self, conn, user, operation_id, document_version_id, now):
        if not conn.in_transaction:
            raise RuntimeError('Upload accounting requires the caller transaction')
        if conn.execute('SELECT 1 FROM upload_usage WHERE owner_id=? AND document_version_id=?', (user.id, document_version_id)).fetchone():
            return
        period = current_billing_period(now)
        if user.plan_code == 'free':
            available, _ = self.token_adapter.has_available_tokens(user.id, user.plan_code)
            if not available:
                raise UploadQuotaError(429, 'TOKEN_QUOTA_EXCEEDED', 'Tài khoản đã hết hạn mức token trong kỳ này.')
            used = conn.execute("SELECT COUNT(*) FROM upload_usage WHERE owner_id=? AND billing_period=? AND status='committed'", (user.id, period)).fetchone()[0]
            if used >= self.settings.free_upload_limit:
                raise UploadQuotaError(429, 'UPLOAD_QUOTA_EXCEEDED', f'Tài khoản Free đã đạt giới hạn {self.settings.free_upload_limit} PDF trong kỳ này.')
        conn.execute("INSERT OR IGNORE INTO upload_usage(id,owner_id,billing_period,operation_id,document_version_id,created_at) VALUES(?,?,?,?,?,?)",
                     ('usage_'+uuid.uuid4().hex, user.id, period, operation_id, document_version_id, now))
