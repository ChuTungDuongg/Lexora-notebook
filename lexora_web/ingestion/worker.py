"""Persistent background PDF ingestion worker with lease fencing and page-level checkpoints.

Run standalone:
    python -m lexora_web.ingestion.worker
    python -m lexora_web.ingestion.worker --once
    python -m lexora_web.ingestion.worker --db tmp/lexora-web.sqlite3 --poll-interval 0.5
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import socket
import time
import uuid
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.ingestion.extraction import DesktopPdfExtractionAdapter
from lexora_web.ingestion.recovery import classify_worker_error, reconcile_private_storage
from lexora_web.worker_health import WorkerHeartbeat, with_heartbeat
from lexora_web.ingestion.repository import IngestionRepository
from lexora_web.library.storage import LocalPrivateStorage

log = logging.getLogger("lexora_web.ingestion.worker")


@dataclass(frozen=True)
class WorkerRunSummary:
    worker_id: str
    jobs_claimed: int
    jobs_completed: int
    jobs_failed: int
    jobs_retry_wait: int
    pages_extracted: int
    pages_skipped_from_checkpoint: int
    stopped_early: bool


class IngestionWorker:
    """Durable SQLite-backed worker claiming jobs via fenced leases and committing page checkpoints."""

    def __init__(
        self,
        db: LexoraDatabase,
        storage: Any,
        *,
        extractor: DesktopPdfExtractionAdapter | None = None,
        worker_id: str | None = None,
        lease_seconds: int = 60,
        poll_interval: float = 0.5,
        on_page_committed: Callable[[dict[str, Any], int], None] | None = None,
    ) -> None:
        self.db = db
        self.repo = IngestionRepository(db)
        self.storage = storage
        self.extractor = extractor or DesktopPdfExtractionAdapter()
        self.worker_id = worker_id or f"wrk-{socket.gethostname()}-{os.getpid()}-{uuid.uuid4().hex[:8]}"
        self.lease_seconds = max(5, int(lease_seconds))
        self.poll_interval = max(0.05, float(poll_interval))
        self.on_page_committed = on_page_committed
        self._stop_requested = False
        self.heartbeat = WorkerHeartbeat(db, self.worker_id, 'ingestion')

    def request_stop(self) -> None:
        self._stop_requested = True

    def _audit(
        self,
        action: str,
        job: dict[str, Any],
        *,
        decision: str = "allow",
        reason: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        meta: dict[str, Any] = {
            "job_id": job["id"],
            "document_version_id": job["document_version_id"],
            "worker_id": self.worker_id,
            "attempt": job.get("attempts", 1),
        }
        if extra:
            meta.update(extra)
        self.db.log_audit(
            actor_user_id=job["owner_id"],
            actor_role="user",
            action=action,
            resource="ingestion_job",
            decision=decision,
            reason=reason or action,
            metadata=meta,
        )

    def process_one_job(
        self,
        *,
        max_pages: int | None = None,
        now: int | None = None,
    ) -> dict[str, Any] | None:
        """Claim and execute a single eligible job. Returns execution summary or None if idle."""
        self.heartbeat.beat()
        job = self.repo.claim_next_job(self.worker_id, self.lease_seconds, now=now)
        if job is None:
            return None

        job_id = str(job["id"])
        version_id = str(job["document_version_id"])
        owner_id = str(job["owner_id"])
        lease_token = str(job["lease_token"])
        total_pages = int(job["total_pages"])
        started_monotonic = time.monotonic()

        if job.get("was_recovered"):
            self._audit("ingestion.job.recovered", job)
            log.info(
                "worker=%s job_id=%s version_id=%s stage=recovered attempt=%s",
                self.worker_id,
                job_id,
                version_id,
                job.get("attempts"),
            )
        else:
            self._audit("ingestion.job.started", job)
            log.info(
                "worker=%s job_id=%s version_id=%s stage=started attempt=%s total_pages=%s",
                self.worker_id,
                job_id,
                version_id,
                job.get("attempts"),
                total_pages,
            )

        completed_before = self.repo.completed_page_numbers(version_id)
        extracted_now = 0
        skipped_now = len(completed_before)
        stopped_early = False

        try:
            with self.extractor.prepare_workspace(self.storage, str(job["storage_key"]), job_id) as workdir:
                for page_num in range(1, total_pages + 1):
                    if self._stop_requested:
                        stopped_early = True
                        break
                    if page_num in completed_before:
                        continue
                    if max_pages is not None and extracted_now >= max_pages:
                        stopped_early = True
                        break

                    # Renew lease before heavy page work so active workers do not lose ownership.
                    if not self.repo.renew_lease(job_id, lease_token, self.lease_seconds):
                        log.warning(
                            "worker=%s job_id=%s version_id=%s stage=lease_lost_before_page page=%s",
                            self.worker_id,
                            job_id,
                            version_id,
                            page_num,
                        )
                        return {
                            "job_id": job_id,
                            "version_id": version_id,
                            "outcome": "lease_lost",
                            "pages_extracted": extracted_now,
                            "pages_skipped": skipped_now,
                            "stopped_early": True,
                        }

                    page_started = time.monotonic()
                    result = self.extractor.extract_page(workdir, page_num)
                    committed = self.repo.commit_page_checkpoint(
                        job_id=job_id,
                        lease_token=lease_token,
                        owner_id=owner_id,
                        version_id=version_id,
                        page_data=result.page_dict(),
                        blocks=[b.to_dict() for b in result.blocks],
                        total_pages=total_pages,
                    )
                    if not committed:
                        log.warning(
                            "worker=%s job_id=%s version_id=%s stage=lease_fenced page=%s",
                            self.worker_id,
                            job_id,
                            version_id,
                            page_num,
                        )
                        return {
                            "job_id": job_id,
                            "version_id": version_id,
                            "outcome": "lease_lost",
                            "pages_extracted": extracted_now,
                            "pages_skipped": skipped_now,
                            "stopped_early": True,
                        }

                    extracted_now += 1
                    page_ms = int((time.monotonic() - page_started) * 1000)
                    log.info(
                        "worker=%s job_id=%s version_id=%s stage=checkpoint page=%s/%s status=%s blocks=%s duration_ms=%s",
                        self.worker_id,
                        job_id,
                        version_id,
                        page_num,
                        total_pages,
                        result.extraction_status,
                        len(result.blocks),
                        page_ms,
                    )
                    if self.on_page_committed is not None:
                        self.on_page_committed(job, page_num)

            if stopped_early:
                # Release lease promptly on graceful stop so a restarted worker can resume immediately
                # without waiting for the full lease timeout.
                releaser = getattr(self.repo, "release_lease_for_resume", None)
                if callable(releaser):
                    releaser(job_id, lease_token)
                else:
                    self.repo.fail_or_retry_job(
                        job_id=job_id,
                        lease_token=lease_token,
                        version_id=version_id,
                        error_code="WORKER_INTERRUPTED",
                        error_message="Tiến trình xử lý tạm dừng; đang chờ tiếp tục từ mốc trang đã lưu.",
                        retryable=True,
                        retry_delay_seconds=0,
                    )
                return {
                    "job_id": job_id,
                    "version_id": version_id,
                    "outcome": "interrupted",
                    "pages_extracted": extracted_now,
                    "pages_skipped": skipped_now,
                    "stopped_early": True,
                }

            finalized = self.repo.finalize_job_completed(job_id, lease_token, version_id)
            if not finalized:
                return {
                    "job_id": job_id,
                    "version_id": version_id,
                    "outcome": "lease_lost",
                    "pages_extracted": extracted_now,
                    "pages_skipped": skipped_now,
                    "stopped_early": True,
                }

            total_ms = int((time.monotonic() - started_monotonic) * 1000)
            self._audit(
                "ingestion.job.completed",
                job,
                extra={"pages_extracted": extracted_now, "pages_skipped": skipped_now, "duration_ms": total_ms},
            )
            log.info(
                "worker=%s job_id=%s version_id=%s stage=completed pages_extracted=%s pages_skipped=%s duration_ms=%s",
                self.worker_id,
                job_id,
                version_id,
                extracted_now,
                skipped_now,
                total_ms,
            )
            return {
                "job_id": job_id,
                "version_id": version_id,
                "outcome": "completed",
                "pages_extracted": extracted_now,
                "pages_skipped": skipped_now,
                "stopped_early": False,
            }
        except Exception as exc:
            decision = classify_worker_error(exc, int(job.get("attempts", 1)))
            outcome = self.repo.fail_or_retry_job(
                job_id=job_id,
                lease_token=lease_token,
                version_id=version_id,
                error_code=decision.error_code,
                error_message=decision.error_message,
                retryable=decision.retryable,
                retry_delay_seconds=decision.retry_delay_seconds,
            )
            if outcome == "failed":
                self._audit(
                    "ingestion.job.failed",
                    job,
                    decision="deny",
                    reason=decision.error_code,
                    extra={"error_code": decision.error_code},
                )
            log.warning(
                "worker=%s job_id=%s version_id=%s stage=%s error_code=%s retryable=%s",
                self.worker_id,
                job_id,
                version_id,
                outcome or "lease_lost",
                decision.error_code,
                decision.retryable,
            )
            return {
                "job_id": job_id,
                "version_id": version_id,
                "outcome": outcome or "lease_lost",
                "error_code": decision.error_code,
                "pages_extracted": extracted_now,
                "pages_skipped": skipped_now,
                "stopped_early": False,
            }

    @with_heartbeat
    def run(
        self,
        *,
        once: bool = False,
        max_jobs: int | None = None,
        max_pages_per_run: int | None = None,
    ) -> WorkerRunSummary:
        """Main polling loop; non-destructive recovery inventory on boot."""
        log.info('storage_reconciliation=%s', reconcile_private_storage(self.db, self.storage))
        claimed = 0
        completed = 0
        failed = 0
        retry_wait = 0
        pages_extracted = 0
        pages_skipped = 0
        stopped_early = False

        while not self._stop_requested:
            remaining_pages = (
                max(0, max_pages_per_run - pages_extracted)
                if max_pages_per_run is not None
                else None
            )
            if remaining_pages == 0:
                stopped_early = True
                break

            result = self.process_one_job(max_pages=remaining_pages)
            if result is None:
                if once:
                    break
                time.sleep(self.poll_interval)
                continue

            claimed += 1
            pages_extracted += int(result["pages_extracted"])
            pages_skipped += int(result["pages_skipped"])
            outcome = result["outcome"]
            if outcome == "completed":
                completed += 1
            elif outcome == "failed":
                failed += 1
            elif outcome == "retry_wait":
                retry_wait += 1
            elif result.get("stopped_early"):
                stopped_early = True
                break

            if max_jobs is not None and claimed >= max_jobs:
                break
            if once:
                # Drain any remaining queued jobs when --once without --max-pages-per-run?
                # Keep --once deterministic: drain queue until idle unless max_pages_per_run stops early.
                continue

        return WorkerRunSummary(
            worker_id=self.worker_id,
            jobs_claimed=claimed,
            jobs_completed=completed,
            jobs_failed=failed,
            jobs_retry_wait=retry_wait,
            pages_extracted=pages_extracted,
            pages_skipped_from_checkpoint=pages_skipped,
            stopped_early=stopped_early,
        )


def build_worker_from_settings(
    settings: WebSettings,
    *,
    worker_id: str | None = None,
    poll_interval: float = 0.5,
) -> IngestionWorker:
    db = LexoraDatabase(settings.db_path)
    storage = LocalPrivateStorage.from_settings(settings)
    lease_seconds = int(getattr(settings, "job_lease_seconds", 60))
    return IngestionWorker(
        db,
        storage,
        worker_id=worker_id,
        lease_seconds=lease_seconds,
        poll_interval=poll_interval,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Lexora persistent PDF ingestion worker.")
    parser.add_argument("--db", type=Path, default=None, help="Override SQLite DB path.")
    parser.add_argument("--storage-dir", type=Path, default=None, help="Override private storage dir.")
    parser.add_argument("--worker-id", type=str, default=None, help="Explicit worker identifier.")
    parser.add_argument("--poll-interval", type=float, default=0.5, help="Idle poll interval in seconds.")
    parser.add_argument("--lease-seconds", type=int, default=None, help="Lease duration in seconds.")
    parser.add_argument("--once", action="store_true", help="Process eligible jobs then exit when idle.")
    parser.add_argument("--max-jobs", type=int, default=None, help="Stop after processing N jobs.")
    parser.add_argument(
        "--max-pages-per-run",
        type=int,
        default=None,
        help="Gracefully stop after committing N page checkpoints (for recovery testing).",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

    if args.storage_dir is not None:
        os.environ["LEXORA_PRIVATE_STORAGE_DIR"] = str(args.storage_dir.resolve())

    settings = WebSettings.from_env()
    if args.db is not None:
        settings = replace(settings, db_path=args.db.resolve())

    worker = build_worker_from_settings(
        settings,
        worker_id=args.worker_id,
        poll_interval=args.poll_interval,
    )
    if args.lease_seconds is not None:
        worker.lease_seconds = max(5, args.lease_seconds)

    def _handle_stop(_signum: int, _frame: object) -> None:
        log.info("worker=%s received stop signal; finishing current checkpoint safely", worker.worker_id)
        worker.request_stop()

    signal.signal(signal.SIGINT, _handle_stop)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_stop)

    summary = worker.run(
        once=args.once,
        max_jobs=args.max_jobs,
        max_pages_per_run=args.max_pages_per_run,
    )
    log.info("worker_exit=%s", summary)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
