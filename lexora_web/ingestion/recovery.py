"""Error classification, bounded exponential backoff, and storage/lease recovery helpers."""

from __future__ import annotations

import time
from dataclasses import dataclass

import psycopg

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
    if isinstance(exc, (psycopg.OperationalError, TimeoutError, OSError)):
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


def reconcile_private_storage(db, storage, *, max_age_seconds=3600, now=None):
    """Non-destructive recovery inventory. Never infer a missing document's metadata.

    The storage advisory lock fences the publish/commit boundary used by admission. Keep originals
    (including old staging and retired locks) in place: age alone cannot prove an upload
    is inactive. Operators can recover identified objects without any automatic deletion.
    """
    if not hasattr(storage, 'root'):
        return {}
    now = int(time.time() if now is None else now)
    counts = {'orphan_pdf': 0, 'stale_staging': 0, 'retired_publish_lock': 0}
    root = str(storage.root)
    with db.transaction() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(701,1)")
        referenced = {r[0] for r in conn.execute('SELECT storage_key FROM document_versions')}
        first_seen = {r['storage_key']: r['first_seen_at'] for r in conn.execute(
            'SELECT storage_key,first_seen_at FROM storage_reconciliation WHERE storage_root=%s', (root,))}
        conn.execute('DELETE FROM storage_reconciliation WHERE storage_root=%s', (root,))
        # Fixed traversal patterns; _path rejects linked directories and objects.
        candidates = [(p, 'orphan_pdf') for p in storage.root.glob('owners/*/docs/*/v*/source.pdf')]
        candidates += [(p, 'stale_staging') for p in storage.root.glob('.staging/*.tmp')]
        candidates += [(p, 'retired_publish_lock') for p in storage.root.glob('owners/*/docs/*/v*/*.publish-lock')]
        for path, kind in candidates:
            key = path.relative_to(storage.root).as_posix()
            try:
                checked = storage._path(key)
                stat = checked.stat()
                if not checked.is_file() or stat.st_mtime > now - max(1, max_age_seconds):
                    continue
                if kind == 'orphan_pdf' and key in referenced:
                    continue
                conn.execute('INSERT INTO storage_reconciliation VALUES(%s,%s,%s,%s,%s,%s)',
                             (root, key, kind, first_seen.get(key, now), now, stat.st_size))
                counts[kind] += 1
            except (ValueError, FileNotFoundError):
                continue
    return counts


def main():
    """Explicit maintenance inventory, using the same DB/root settings as workers."""
    import json

    from lexora_web.config import WebSettings
    from lexora_web.database import LexoraDatabase
    from lexora_web.library.storage import LocalPrivateStorage

    settings = WebSettings.from_env()
    from contextlib import closing
    with closing(LexoraDatabase(settings.database_url)) as db:
        counts = reconcile_private_storage(db, LocalPrivateStorage.from_settings(settings))
    print(json.dumps(counts))


if __name__ == '__main__':
    main()
