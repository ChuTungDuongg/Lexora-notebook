"""Error classification, bounded exponential backoff, and storage/lease recovery helpers."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass

from lexora_web.ingestion.extraction import ExtractionError

PERMANENT_ERROR_CODES = frozenset(
    {
        "CORRUPTED_PDF",
        "INVALID_PDF",
        "UNSUPPORTED_FILE_TYPE",
        "PASSWORD_PROTECTED_PDF",
        "PAGE_LIMIT_EXCEEDED",
        "PAGE_OUT_OF_RANGE",
        "SOURCE_MISSING",
    }
)


@dataclass(frozen=True)
class FailureDecision:
    error_code: str
    error_message: str
    retryable: bool
    retry_delay_seconds: int


def backoff_seconds(attempt: int, base: int = 2, cap: int = 60) -> int:
    """Bounded exponential backoff for transient worker failures."""
    safe_attempt = max(1, int(attempt))
    return min(cap, base * (2 ** (safe_attempt - 1)))


def classify_worker_error(exc: Exception, attempt: int) -> FailureDecision:
    """Classify worker exceptions into permanent vs. bounded-retry transient failures."""
    if isinstance(exc, ExtractionError):
        retryable = bool(exc.retryable) and exc.code not in PERMANENT_ERROR_CODES
        return FailureDecision(
            error_code=exc.code,
            error_message=exc.message,
            retryable=retryable,
            retry_delay_seconds=backoff_seconds(attempt) if retryable else 0,
        )
    if isinstance(exc, (sqlite3.OperationalError, TimeoutError, OSError)):
        return FailureDecision(
            error_code="TRANSIENT_RUNTIME_ERROR",
            error_message="Lỗi tài nguyên tạm thời khi xử lý tài liệu; hệ thống sẽ tự thử lại.",
            retryable=True,
            retry_delay_seconds=backoff_seconds(attempt),
        )
    return FailureDecision(
        error_code="EXTRACTION_FAILED",
        error_message="Không thể hoàn tất trích xuất nội dung tài liệu.",
        retryable=False,
        retry_delay_seconds=0,
    )


def reconcile_staging_objects(storage: object, max_age_seconds: int = 3600) -> int:
    """Safely clean stale staging files left behind by interrupted uploads."""
    reconciler = getattr(storage, "reconcile_orphaned_staging", None)
    if callable(reconciler):
        return int(reconciler(max_age_seconds=max_age_seconds))
    return 0
