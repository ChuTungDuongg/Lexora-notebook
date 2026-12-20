"""Standalone translation worker; durable outbox, fenced leases, per-batch atomic settlement."""

from __future__ import annotations

import argparse
import json
import logging
import signal
import time
import uuid
from contextlib import closing

from fastapi import HTTPException

from backend.ai.repository import LedgerError
from backend.database import retry_transaction
from backend.worker_health import WorkerHeartbeat

from .provider import MOCK_PREFIX, BatchResult, LunaBatchProvider, MockBatchProvider, provider_availability
from .quality import quality_warnings
from .service import configuration, fingerprint, make_batches, sentence_inputs

log = logging.getLogger(__name__)


def publish(conn, job, blocks, translations, now):
    profile = json.loads(job["profile_json"])
    context = profile["effective_context"]
    records = []
    precise = fallback = warnings = 0
    for block in blocks:
        sentences = []
        review_text = []
        for source in block["sentences"]:
            target = translations[source["source_sentence_id"]]
            # A simulated status label contains "chưa", not a negation in the translated text.
            review_text.append(target.removeprefix(MOCK_PREFIX) if job["is_simulated"] else target)
            codes = quality_warnings(source["source_text"], review_text[-1], context)
            sentences.append(dict(source, target_text=target, warnings=codes))
            precise += source["precision"] == "sentence"
            fallback += source["precision"] == "block"
        text = " ".join(item["target_text"] for item in sentences)
        for code in quality_warnings(block["text"], " ".join(review_text), context):
            if not any(code in item["warnings"] for item in sentences):
                for item in sentences:
                    item["warnings"].append(code)
        warnings += sum(bool(item["warnings"]) for item in sentences)
        records.append(
            (
                job["id"],
                block["id"],
                text,
                now,
                json.dumps(sentences, ensure_ascii=False),
                job["document_version_id"],
            )
        )
    with conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO translated_blocks(job_id,block_id,target_text,created_at,sentences_json,document_version_id)
            VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(job_id,block_id) DO NOTHING""",
            records,
        )
    log.info(
        "job=%s operation=%s profile=%s fallback=%s sentence=%d block=%d review=%d",
        job["id"],
        job["operation_id"],
        context,
        profile["fallback_reason"],
        precise,
        fallback,
        warnings,
    )


def owns_lease(conn, job):
    return conn.execute(
        """SELECT * FROM translation_jobs WHERE id=%s AND lease_token=%s
        AND lease_generation=%s AND lease_expires_at>%s FOR UPDATE""",
        (job["id"], job["lease_token"], job["lease_generation"], int(time.time())),
    ).fetchone()


class TranslationWorker:
    def __init__(self, db, settings, gateway=None, *, provider=None, lease_seconds=180):
        from backend.ai.service import AiGatewayService

        from .service import TranslationService

        self.db, self.settings = db, settings
        self.gateway = gateway or AiGatewayService(db, settings)
        self.service = TranslationService(db, settings, self.gateway)
        self.ledger = self.gateway.repo
        self.provider = provider or (
            MockBatchProvider(self.gateway)
            if settings.ai_provider_mode == "mock"
            else LunaBatchProvider(db, settings)
        )
        self.lease_seconds = max(120, lease_seconds)
        self.stopped = False
        self.worker_id = "translate-" + uuid.uuid4().hex[:12]
        self.heartbeat = WorkerHeartbeat(db, self.worker_id, "translation")

    def _finish(self, conn, job, status, code=None):
        now = int(time.time())
        op = self.ledger._operation(conn, job["owner_id"], job["operation_id"])
        if op["status"] == "held":
            self.ledger._release(conn, op, status, False, now)
        elif op["status"] == "dispatched":
            attempt = op["attempts"][-1]
            self.ledger._record(
                conn, op, attempt["id"], "finish_" + job["id"], 0, False, 999999, True, None, status, now
            )
        conn.execute(
            """UPDATE translation_jobs SET status=%s,error_code=%s,error_message=%s,lease_token=NULL,
              lease_expires_at=NULL,updated_at=%s WHERE id=%s""",
            (
                status,
                code,
                "Không thể tiếp tục dịch. Bản gốc được giữ nguyên." if code else None,
                now,
                job["id"],
            ),
        )

    @retry_transaction
    def claim(self):
        now = int(time.time())
        with self.db.transaction() as conn:
            for row in conn.execute(
                "SELECT o.* FROM ai_operations o WHERE o.client_source='web_translation' AND o.status='held' AND NOT EXISTS (SELECT 1 FROM translation_jobs j WHERE j.operation_id=o.id) LIMIT 8 FOR UPDATE SKIP LOCKED"
            ).fetchall():
                self.ledger._release(
                    conn,
                    self.ledger._operation(conn, row["owner_id"], row["id"]),
                    "resource_removed",
                    False,
                    now,
                )
            # The durable intent itself is the outbox; this recovery scan is safe after any crash.
            conn.execute(
                """UPDATE translation_jobs SET status='queued',updated_at=%s WHERE id IN (
                   SELECT j.id FROM translation_jobs j JOIN document_versions v ON j.document_version_id=v.id
                   WHERE j.status='waiting_ingestion' AND v.status='ready'
                   ORDER BY j.created_seq LIMIT 8 FOR UPDATE OF j SKIP LOCKED)""",
                (now,),
            )
            for row in conn.execute("""SELECT j.* FROM translation_jobs j JOIN document_versions v
                  ON v.id=j.document_version_id WHERE j.status='waiting_ingestion' AND v.status='failed' LIMIT 8 FOR UPDATE OF j SKIP LOCKED """).fetchall():
                self._finish(conn, dict(row), "failed", "INGESTION_FAILED")
            for row in conn.execute(
                "SELECT * FROM translation_jobs WHERE lease_token IS NOT NULL AND lease_expires_at<=%s ORDER BY created_seq LIMIT 8 FOR UPDATE SKIP LOCKED",
                (now,),
            ).fetchall():
                job = dict(row)
                log.warning("lease_expired job=%s generation=%d", job["id"], job["lease_generation"])
                sent = conn.execute(
                    "SELECT attempt_id FROM translation_batches WHERE job_id=%s AND status='dispatched'",
                    (job["id"],),
                ).fetchone()
                if sent:
                    conn.execute(
                        "UPDATE translation_batches SET status='unknown',error_code='WORKER_DISPATCH_INTERRUPTED' WHERE job_id=%s AND status='dispatched'",
                        (job["id"],),
                    )
                    conn.execute(
                        "UPDATE ai_operations SET status='unknown',error_code='WORKER_DISPATCH_INTERRUPTED' WHERE id=%s",
                        (job["operation_id"],),
                    )
                    conn.execute("UPDATE ai_attempts SET status='unknown' WHERE id=%s", (sent[0],))
                    conn.execute(
                        "UPDATE translation_jobs SET status='unknown',error_code='WORKER_DISPATCH_INTERRUPTED',lease_token=NULL,lease_expires_at=NULL,updated_at=%s WHERE id=%s",
                        (now, job["id"]),
                    )
                else:
                    conn.execute(
                        "UPDATE translation_jobs SET status=CASE WHEN status='running' THEN 'queued' ELSE status END,lease_token=NULL,lease_expires_at=NULL WHERE id=%s",
                        (job["id"],),
                    )
            for row in conn.execute(
                "SELECT * FROM translation_jobs WHERE status='cancel_requested' AND lease_token IS NULL LIMIT 8 FOR UPDATE SKIP LOCKED"
            ).fetchall():
                self._finish(conn, dict(row), "cancelled")
            job = conn.execute(
                "SELECT * FROM translation_jobs WHERE status='queued' AND lease_token IS NULL ORDER BY created_at,created_seq LIMIT 1 FOR UPDATE SKIP LOCKED"
            ).fetchone()
            if not job:
                return None
            log.info("claim job=%s generation=%d", job["id"], job["lease_generation"] + 1)
            token = uuid.uuid4().hex
            conn.execute(
                "UPDATE translation_jobs SET status='running',lease_token=%s,lease_generation=lease_generation+1,lease_expires_at=%s,worker_id=%s,updated_at=%s WHERE id=%s",
                (token, now + self.lease_seconds, self.worker_id, now, job["id"]),
            )
            return dict(conn.execute("SELECT * FROM translation_jobs WHERE id=%s", (job["id"],)).fetchone())

    def _authorized(self, job):
        user = self.db.get_user_by_id(job["owner_id"])
        if not user or user.status != "active" or user.role != "user":
            raise HTTPException(403, detail={"code": "ACCESS_REVOKED"})
        self.gateway._authorize_document_version(user, job["document_version_id"], owner_only=True)
        with self.db.connect() as conn:
            self.ledger._plan(conn, user, int(time.time()))
            version = conn.execute(
                "SELECT content_hash FROM document_versions WHERE owner_id=%s AND id=%s",
                (user.id, job["document_version_id"]),
            ).fetchone()
            if not version:
                raise HTTPException(403, detail={"code": "ACCESS_REVOKED"})
            source = self.service._source(conn, job["document_version_id"], version[0])
        if bool(job["is_simulated"]) != (self.settings.ai_provider_mode == "mock"):
            raise HTTPException(409, detail={"code": "PROVIDER_CONFIGURATION_CHANGED"})
        config = configuration(**{**job, "block_ids": json.loads(job["block_ids_json"])})
        if json.loads(job["profile_json"]) != config["profile"]:
            raise HTTPException(409, detail={"code": "TRANSLATION_PROFILE_CHANGED"})
        expected = fingerprint(
            {
                "version": job["document_version_id"],
                "content_hash": version[0],
                **config,
                "provider_mode": self.settings.ai_provider_mode,
                "provider_model": self.settings.ai_luna_model_id,
            }
        )
        if len(source) > 2:
            expected = fingerprint([expected, source])
        if expected != job["request_fingerprint"]:
            raise HTTPException(409, detail={"code": "PROVIDER_CONFIGURATION_CHANGED"})
        ok, reason = provider_availability(self.db, self.settings)
        if not ok:
            raise HTTPException(503, detail={"code": reason})

    def process_one_job(self, *, max_batches=None):
        self.heartbeat.beat()
        job = self.claim()
        if not job:
            return None
        done = 0
        try:
            self._authorized(job)
            config = configuration(**{**job, "block_ids": json.loads(job["block_ids_json"])})
            config["_job_id"] = job["id"]
            with self.db.transaction() as conn:
                if not owns_lease(conn, job):
                    return {"status": "lease_lost"}
                blocks = self.service._blocks(conn, job["owner_id"], job["document_version_id"], config)
                batches = make_batches(blocks, config)
                if sum(b["estimated_tokens"] for b in batches) > job["estimated_tokens"]:
                    self._finish(conn, job, "failed", "ESTIMATE_RECONFIRMATION_REQUIRED")
                    return dict(
                        conn.execute("SELECT * FROM translation_jobs WHERE id=%s", (job["id"],)).fetchone()
                    )
                for i, b in enumerate(batches):
                    conn.execute(
                        """INSERT INTO translation_batches(id,job_id,batch_number,block_ids_json,
                         max_output_tokens,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(job_id,batch_number) DO NOTHING""",
                        (
                            job["id"] + "_" + str(i + 1),
                            job["id"],
                            i + 1,
                            json.dumps([x["id"] for x in sentence_inputs(b["blocks"])]),
                            b["max_output_tokens"],
                            int(time.time()),
                            int(time.time()),
                        ),
                    )
                conn.execute(
                    "UPDATE translation_jobs SET total_batches=%s WHERE id=%s", (len(batches), job["id"])
                )
                if not batches:
                    self._finish(conn, job, "partial", "NO_TRANSLATABLE_TEXT")
            while batches:
                self._authorized(job)
                with self.db.transaction() as conn:
                    current = owns_lease(conn, job)
                    if not current:
                        return {"status": "lease_lost"}
                    if current["status"] == "cancel_requested":
                        self._finish(conn, current, "cancelled")
                        break
                    if (
                        current["status"] == "paused"
                        or self.stopped
                        or (max_batches is not None and done >= max_batches)
                    ):
                        conn.execute(
                            "UPDATE translation_jobs SET status=CASE WHEN status='running' THEN 'queued' ELSE status END,lease_token=NULL,lease_expires_at=NULL WHERE id=%s",
                            (job["id"],),
                        )
                        break
                    batch = conn.execute(
                        "SELECT * FROM translation_batches WHERE job_id=%s AND status='queued' ORDER BY batch_number LIMIT 1",
                        (job["id"],),
                    ).fetchone()
                    if not batch:
                        break
                    batch = dict(batch)
                    consumed = conn.execute(
                        "SELECT COALESCE(SUM(reported_tokens),0) FROM translation_batches WHERE job_id=%s",
                        (job["id"],),
                    ).fetchone()[0]
                    pending_estimate = sum(
                        b["estimated_tokens"] for b in batches[batch["batch_number"] - 1 :]
                    )
                    if consumed + pending_estimate > job["estimated_tokens"]:
                        self._finish(conn, current, "failed", "ESTIMATE_RECONFIRMATION_REQUIRED")
                        break
                    now = int(time.time())
                    aid = "att_" + uuid.uuid4().hex
                    claimed = conn.execute(
                        "UPDATE ai_operations SET status='dispatched',updated_at=%s WHERE id=%s AND status IN ('held','dispatched')",
                        (now, job["operation_id"]),
                    ).rowcount
                    if not claimed:
                        self._finish(conn, current, "cancelled", "PARENT_OPERATION_CLOSED")
                        break
                    conn.execute(
                        "INSERT INTO ai_attempts(id,operation_id,attempt_number,status,dispatched_at) VALUES(%s,%s,%s,'dispatched',%s)",
                        (aid, job["operation_id"], batch["batch_number"], now),
                    )
                    conn.execute(
                        "UPDATE translation_batches SET status='dispatched',attempt_id=%s,dispatched_at=%s,updated_at=%s WHERE id=%s",
                        (aid, now, now, batch["id"]),
                    )
                    conn.execute(
                        "UPDATE translation_jobs SET lease_expires_at=%s,updated_at=%s WHERE id=%s",
                        (now + self.lease_seconds, now, job["id"]),
                    )
                    batch["attempt_id"] = aid
                    ids = set(json.loads(batch["block_ids_json"]))
                    selected = batches[batch["batch_number"] - 1]["blocks"]
                    units = sentence_inputs(selected)
                    if ids != {item["id"] for item in units}:
                        raise HTTPException(409, detail={"code": "TRANSLATION_SOURCE_CHANGED"})
                # No database transaction crosses the provider boundary.
                try:
                    started = time.monotonic()
                    result = self.gateway.translate_batch(self.provider, job, batch, units)
                    log.info(
                        "job=%s batch=%s attempt=%s latency_ms=%d reported=%d simulated=%s",
                        job["id"],
                        batch["id"],
                        aid,
                        1000 * (time.monotonic() - started),
                        result.reported_tokens,
                        result.is_simulated,
                    )
                except Exception:
                    result = BatchResult(
                        "unknown_disconnect",
                        error_code="PROVIDER_RESPONSE_UNKNOWN",
                        is_simulated=bool(job["is_simulated"]),
                    )
                with self.db.transaction() as conn:
                    current = owns_lease(conn, job)
                    if not current:
                        return {"status": "lease_lost"}
                    now = int(time.time())
                    op = self.ledger._operation(conn, job["owner_id"], job["operation_id"])
                    if result.outcome == "unknown_disconnect":
                        log.warning("unknown job=%s batch=%s attempt=%s", job["id"], batch["id"], aid)
                        if result.reported_tokens:
                            self.ledger._record(
                                conn,
                                op,
                                aid,
                                batch["id"] + "_partial",
                                result.reported_tokens,
                                False,
                                1,
                                False,
                                None,
                                None,
                                now,
                            )
                        conn.execute(
                            "UPDATE ai_operations SET status='unknown',error_code=%s WHERE id=%s",
                            (result.error_code, job["operation_id"]),
                        )
                        conn.execute(
                            "UPDATE ai_attempts SET status='unknown',error_code=%s WHERE id=%s",
                            (result.error_code, aid),
                        )
                        conn.execute(
                            "UPDATE translation_batches SET status='unknown',error_code=%s,updated_at=%s WHERE id=%s",
                            (result.error_code, now, batch["id"]),
                        )
                        conn.execute(
                            "UPDATE translation_jobs SET status='unknown',error_code=%s,error_message='Cần đối soát usage trước khi gửi lại.',lease_token=NULL,lease_expires_at=NULL,updated_at=%s WHERE id=%s",
                            (result.error_code, now, job["id"]),
                        )
                        break
                    valid = (
                        result.outcome == "completed"
                        and set(result.translations) == ids
                        and all(isinstance(v, str) and v.strip() for v in result.translations.values())
                    )
                    last = current["completed_batches"] + 1 == len(batches)
                    terminal = last or not valid or current["status"] == "cancel_requested"
                    self.ledger._record(
                        conn,
                        op,
                        aid,
                        batch["id"] + "_usage",
                        result.reported_tokens,
                        False,
                        batch["batch_number"],
                        terminal,
                        None,
                        None,
                        now,
                    )
                    conn.execute(
                        """UPDATE ai_operations SET provider_input_tokens=provider_input_tokens+%s,
                         provider_output_tokens=provider_output_tokens+%s WHERE id=%s""",
                        (
                            result.input_tokens,
                            result.output_tokens,
                            job["operation_id"],
                        ),
                    )
                    conn.execute(
                        "UPDATE ai_attempts SET status=%s,finished_at=%s WHERE id=%s",
                        ("settled" if valid else "failed", now, aid),
                    )
                    conn.execute(
                        """UPDATE translation_batches SET status=%s,input_tokens=%s,output_tokens=%s,reported_tokens=%s,
                         result_json=%s,error_code=%s,finished_at=%s,updated_at=%s WHERE id=%s""",
                        (
                            "completed" if valid else "failed",
                            result.input_tokens,
                            result.output_tokens,
                            result.reported_tokens,
                            json.dumps(result.translations, ensure_ascii=False) if valid else None,
                            result.error_code if not valid else None,
                            now,
                            now,
                            batch["id"],
                        ),
                    )
                    if valid:
                        publish(conn, job, selected, result.translations, now)
                        conn.execute(
                            "UPDATE translation_jobs SET completed_batches=completed_batches+1,updated_at=%s WHERE id=%s",
                            (now, job["id"]),
                        )
                    if terminal:
                        ocr = conn.execute(
                            "SELECT 1 FROM document_pages WHERE document_version_id=%s AND extraction_status='needs_ocr' LIMIT 1",
                            (job["document_version_id"],),
                        ).fetchone()
                        status = (
                            "cancelled"
                            if current["status"] == "cancel_requested"
                            else ("partial" if ocr else "completed")
                            if valid
                            else "failed"
                        )
                        self._finish(
                            conn,
                            current,
                            status,
                            None if valid else result.error_code or "TRANSLATION_BLOCK_IDS_INVALID",
                        )
                        break
                done += 1
        except (HTTPException, LedgerError) as exc:
            code = (
                exc.detail.get("code", "TRANSLATION_FAILED") if isinstance(exc, HTTPException) else exc.code
            )
            with self.db.transaction() as conn:
                current = owns_lease(conn, job)
                if current:
                    self._finish(conn, dict(current), "failed", code)
        with self.db.connect() as conn:
            return dict(conn.execute("SELECT * FROM translation_jobs WHERE id=%s", (job["id"],)).fetchone())

    def reconcile_batch(self, job_id, batch_number, *, event_id, input_tokens, output_tokens, translations):
        """Trusted server-only late acknowledgement. Never re-dispatch an UNKNOWN batch."""
        with self.db.transaction() as conn:
            job = dict(
                conn.execute("SELECT * FROM translation_jobs WHERE id=%s FOR UPDATE", (job_id,)).fetchone()
            )
            batch = dict(
                conn.execute(
                    "SELECT * FROM translation_batches WHERE job_id=%s AND batch_number=%s",
                    (job_id, batch_number),
                ).fetchone()
            )
            if batch["status"] == "completed":
                return
            ids = set(json.loads(batch["block_ids_json"]))
            if (
                batch["status"] != "unknown"
                or set(translations) != ids
                or any(not isinstance(v, str) or not v.strip() for v in translations.values())
                or min(input_tokens, output_tokens) < 0
            ):
                raise ValueError("Invalid trusted reconciliation")
            now = int(time.time())
            op = self.ledger._operation(conn, job["owner_id"], job["operation_id"])
            last = job["completed_batches"] + 1 == job["total_batches"]
            log.info("reconcile job=%s batch=%s", job_id, batch["id"])
            # Cumulative measurement absorbs any earlier partial event exactly once.
            attempt = self.ledger._attempt(conn, op, batch["attempt_id"])
            delta = max(0, input_tokens + output_tokens - attempt["verified_tokens"])
            self.ledger._record(
                conn, op, batch["attempt_id"], event_id, delta, False, batch_number, last, None, None, now
            )
            conn.execute(
                "UPDATE ai_operations SET status=CASE WHEN status='unknown' THEN 'dispatched' ELSE status END,provider_input_tokens=provider_input_tokens+%s,provider_output_tokens=provider_output_tokens+%s,error_code=NULL WHERE id=%s",
                (input_tokens, output_tokens, job["operation_id"]),
            )
            conn.execute(
                "UPDATE ai_attempts SET status='settled',finished_at=%s WHERE id=%s",
                (now, batch["attempt_id"]),
            )
            conn.execute(
                "UPDATE translation_batches SET status='completed',input_tokens=%s,output_tokens=%s,reported_tokens=%s,finished_at=%s,updated_at=%s WHERE id=%s",
                (input_tokens, output_tokens, input_tokens + output_tokens, now, now, batch["id"]),
            )
            if not json.loads(job["profile_json"]):
                with conn.cursor() as cur:
                    cur.executemany(
                        "INSERT INTO translated_blocks(job_id,block_id,target_text,created_at) VALUES(%s,%s,%s,%s)",
                        [(job_id, bid, text, now) for bid, text in translations.items()],
                    )
            else:
                from .sentences import source_sentences

                selected = []
                for row in conn.execute(
                    """SELECT * FROM document_blocks WHERE owner_id=%s AND document_version_id=%s
                    ORDER BY page_number,block_index""",
                    (job["owner_id"], job["document_version_id"]),
                ):
                    block = dict(row)
                    units = source_sentences(
                        job["owner_id"],
                        job["document_version_id"],
                        row["page_number"],
                        row["id"],
                        row["text"],
                        json.loads(row["normalized_bbox_json"]),
                        json.loads(row["sentences_json"]),
                    )
                    if any(u["source_sentence_id"] in ids for u in units):
                        selected.append(dict(block, sentences=units))
                if {item["id"] for item in sentence_inputs(selected)} != ids:
                    raise ValueError("Invalid sentence checkpoint")
                publish(conn, job, selected, translations, now)
            ocr = conn.execute(
                "SELECT 1 FROM document_pages WHERE document_version_id=%s AND extraction_status='needs_ocr' LIMIT 1",
                (job["document_version_id"],),
            ).fetchone()
            status = ("partial" if ocr else "completed") if last else "queued"
            conn.execute(
                "UPDATE translation_jobs SET completed_batches=completed_batches+1,status=%s,error_code=NULL,error_message=NULL,updated_at=%s WHERE id=%s",
                (status, now, job_id),
            )


def main():
    from backend.config import WebSettings
    from backend.database import LexoraDatabase

    logging.basicConfig(level=logging.INFO)
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--max-batches", type=int)
    parser.add_argument("--poll-interval", type=float, default=0.5)
    args = parser.parse_args()
    settings = WebSettings.from_env()
    worker = TranslationWorker(LexoraDatabase(settings.database_url), settings)

    def stop(*_):
        worker.stopped = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    from backend.qa.service import Questions
    from backend.retrieval.service import Retrieval
    from backend.vision.service import Vision
    qa = Questions(worker.gateway, Retrieval(worker.db, settings))
    recovery = Vision(worker.gateway, None)
    next_check = 0.0
    with closing(worker.db), worker.heartbeat.running():
        while not worker.stopped:
            if time.monotonic() >= next_check:
                recovery.recover()
                qa.recover()
                from backend.chat.service import recover
                recover(worker.gateway)
                next_check = time.monotonic() + 30
            result = worker.process_one_job(max_batches=args.max_batches)
            if args.once and (not result or args.max_batches):
                break
            if not result:
                time.sleep(max(0.05, args.poll_interval))


if __name__ == "__main__":
    main()
