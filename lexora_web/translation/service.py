"""Admission, durable outbox, block checkpoints and controls for PDF translation."""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
import time
import uuid
from pathlib import Path

from fastapi import HTTPException

from lexora_web.ingestion.extraction import DesktopPdfExtractionAdapter

from .provider import INSTRUCTIONS, PROMPT_VERSION, provider_availability


def reject(code, message, status=409):
    raise HTTPException(status, detail={"code": code, "message": message})


def configuration(
    model="lexora",
    source_language="en",
    target_language="vi",
    context="general",
    scope="full_document",
    page_number=None,
    block_ids=None,
    **_,
):
    if model not in {"lexora", "lexora_ai", "Lexora AI"}:
        reject("MODEL_NOT_ALLOWED", "Day 06 chỉ cho phép Lexora AI / Luna.", 403)
    if source_language != "en" or target_language != "vi":
        reject("LANGUAGE_PAIR_UNSUPPORTED", "Hiện hỗ trợ Anh → Việt.", 422)
    if scope not in {"full_document", "page", "selection"}:
        reject("INVALID_TRANSLATION_SCOPE", "Phạm vi dịch không hợp lệ.", 422)
    if scope == "page" and (type(page_number) is not int or page_number < 1):
        reject("INVALID_TRANSLATION_SCOPE", "Cần chọn trang hợp lệ.", 422)
    if scope == "selection" and (
        not block_ids or len(block_ids) > 500 or len(set(block_ids)) != len(block_ids)
    ):
        reject("INVALID_TRANSLATION_SCOPE", "Cần chọn các khối chữ khác nhau.", 422)
    return dict(
        model="lexora_ai",
        source_language="en",
        target_language="vi",
        context="general",
        prompt_version=PROMPT_VERSION,
        scope=scope,
        page_number=page_number if scope == "page" else None,
        block_ids=sorted(block_ids or []) if scope == "selection" else [],
    )


def fingerprint(config):
    return hashlib.sha256(json.dumps(config, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def make_batches(blocks):
    """Page-preserving bounded batches, keyed by IDs, never keyed by source text."""
    batches, group, size, page = [], [], 0, None
    for b in blocks:
        length = len(b["text"].encode("utf-8")) + 120
        if length > 6000:
            reject(
                "TRANSLATION_BLOCK_TOO_LARGE",
                "Một khối chữ vượt giới hạn an toàn; cần chia khối trước khi dịch.",
                422,
            )
        if group and (page != b["page_number"] or size + length > 6000):
            batches.append(group)
            group, size = [], 0
        group.append(b)
        size += length
        page = b["page_number"]
    if group:
        batches.append(group)
    result = []
    for group in batches:
        input_bound = len(json.dumps(group, ensure_ascii=False).encode()) + len(INSTRUCTIONS.encode()) + 1024
        output_bound = min(24000, sum(len(b["text"].encode()) * 3 + 256 for b in group) + 512)
        result.append(
            dict(blocks=group, estimated_tokens=input_bound + output_bound, max_output_tokens=output_bound)
        )
    return result


def estimate_pdf(path, page_count):
    # Reuse the extraction engine, without creating persistent pages or triggering a provider.
    blocks = []
    with tempfile.TemporaryDirectory(prefix="lexora_estimate_") as directory:
        folder = Path(directory)
        shutil.copyfile(path, folder / "source.pdf")
        engine = DesktopPdfExtractionAdapter()
        for number in range(1, page_count + 1):
            for b in engine.extract_page(folder, number).blocks:
                blocks.append(dict(id="block_" + "0" * 32, page_number=number, text=b.text))
    return sum(b["estimated_tokens"] for b in make_batches(blocks))


class TranslationService:
    def __init__(self, db, settings, gateway):
        self.db, self.settings, self.gateway = db, settings, gateway
        self.ledger = gateway.repo

    def _blocks(self, conn, owner, version, config):
        rows = [
            dict(r)
            for r in conn.execute(
                """SELECT b.id,b.page_number,b.text FROM document_blocks b
                   WHERE b.owner_id=? AND b.document_version_id=? AND NOT EXISTS (
                      SELECT 1 FROM translated_blocks t JOIN translation_jobs j ON j.id=t.job_id
                      WHERE t.block_id=b.id AND j.id!=? AND (t.edited_at IS NOT NULL OR
                         (j.model=? AND j.source_language=? AND j.target_language=? AND j.context=? AND j.prompt_version=?
                          AND j.provider_mode=? AND j.provider_model=?)))
                   ORDER BY b.page_number,b.block_index""",
                (
                    owner,
                    version,
                    config.get("_job_id", ""),
                    config["model"],
                    config["source_language"],
                    config["target_language"],
                    config["context"],
                    config["prompt_version"],
                    self.settings.ai_provider_mode,
                    self.settings.ai_luna_model_id,
                ),
            )
        ]
        if config["scope"] == "page":
            rows = [r for r in rows if r["page_number"] == config["page_number"]]
        if config["scope"] == "selection":
            rows = [r for r in rows if r["id"] in config["block_ids"]]
            allowed_ids = {
                r[0]
                for r in conn.execute(
                    "SELECT id FROM document_blocks WHERE owner_id=? AND document_version_id=?",
                    (owner, version),
                )
            }
            if not set(config["block_ids"]) <= allowed_ids:
                reject("BLOCK_ACCESS_DENIED", "Khối chữ không thuộc phiên bản được phép.", 403)
        return rows

    def estimate(self, user, version_id, **options):
        config = configuration(**options)
        self.gateway._authorize_document_version(user, version_id, owner_only=True)
        with self.db.connect() as conn:
            blocks = self._blocks(conn, user.id, version_id, config)
        total = sum(b["estimated_tokens"] for b in make_batches(blocks))
        return self.estimate_response(total, config)

    def estimate_response(self, total, config=None):
        available, reason = provider_availability(self.db, self.settings)
        return dict(
            estimated_tokens=max(total, self.settings.ai_default_translate_hold) if total else 0,
            model="lexora_ai",
            provider_mode=self.settings.ai_provider_mode,
            source_language="en",
            target_language="vi",
            scope=(config or {}).get("scope", "full_document"),
            external_processing=self.settings.ai_provider_mode == "luna",
            available=available,
            unavailable_reason=reason,
        )

    def admit_in_tx(self, conn, user, version_id, key, config, estimate, confirmed):
        if not key or len(key) > 240 or any(ord(c) < 32 for c in key):
            reject("INVALID_IDEMPOTENCY_KEY", "Cần khóa thao tác hợp lệ.", 400)
        version = conn.execute(
            "SELECT * FROM document_versions WHERE owner_id=? AND id=?", (user.id, version_id)
        ).fetchone()
        if not version:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy phiên bản.", 404)
        fp = fingerprint(
            {
                "version": version_id,
                **config,
                "provider_mode": self.settings.ai_provider_mode,
                "provider_model": self.settings.ai_luna_model_id,
            }
        )
        previous = conn.execute(
            """SELECT j.*,k.request_fingerprint key_fingerprint FROM translation_jobs j
                     JOIN translation_request_keys k ON k.job_id=j.id WHERE k.owner_id=? AND k.request_key=?""",
            (user.id, key),
        ).fetchone()
        if previous:
            if previous["key_fingerprint"] != fp:
                reject("IDEMPOTENCY_CONFLICT", "Khóa yêu cầu đã được dùng cho cấu hình khác.")
            return dict(previous), True
        # Concurrent tabs and fresh keys reuse the same accepted scope/version/configuration.
        old = conn.execute(
            """SELECT * FROM translation_jobs WHERE owner_id=? AND document_version_id=?
                  AND request_fingerprint=? AND status NOT IN ('failed','cancelled') ORDER BY created_at DESC LIMIT 1""",
            (user.id, version_id, fp),
        ).fetchone()
        if old:
            conn.execute(
                "INSERT INTO translation_request_keys VALUES(?,?,?,?)", (user.id, key, old["id"], fp)
            )
            return dict(old), True
        if conn.execute(
            "SELECT 1 FROM translation_jobs WHERE owner_id=? AND document_version_id=? AND status IN ('waiting_ingestion','queued','running','paused','unknown','cancel_requested')",
            (user.id, version_id),
        ).fetchone():
            reject("TRANSLATION_SCOPE_BUSY", "Phiên bản đang có yêu cầu dịch khác; hãy chờ hoặc hủy trước.")
        available, reason = provider_availability(self.db, self.settings)
        if not available:
            reject(reason, "Chưa được cấu hình hoặc cấp phép gọi nhà cung cấp. Bản gốc vẫn đọc được.", 503)
        ready = version["status"] == "ready"
        if ready:
            estimate = sum(
                b["estimated_tokens"] for b in make_batches(self._blocks(conn, user.id, version_id, config))
            )
        if estimate <= 0:
            saved = conn.execute(
                """SELECT j.* FROM translation_jobs j JOIN translated_blocks t ON t.job_id=j.id
                WHERE j.owner_id=? AND j.document_version_id=? AND j.model=? AND j.source_language=?
                AND j.target_language=? AND j.context=? AND j.prompt_version=? AND j.provider_mode=? AND j.provider_model=?
                ORDER BY j.created_at DESC LIMIT 1""",
                (
                    user.id,
                    version_id,
                    config["model"],
                    config["source_language"],
                    config["target_language"],
                    config["context"],
                    config["prompt_version"],
                    self.settings.ai_provider_mode,
                    self.settings.ai_luna_model_id,
                ),
            ).fetchone()
            if saved:
                conn.execute(
                    "INSERT INTO translation_request_keys VALUES(?,?,?,?)", (user.id, key, saved["id"], fp)
                )
                return dict(saved), True
            reject("NO_TRANSLATABLE_TEXT", "PDF chưa có khối chữ để dịch; trang scan cần OCR.", 422)
        if self.settings.ai_provider_mode == "luna":
            committed = conn.execute("""SELECT COALESCE(SUM(CASE WHEN j.status IN ('completed','partial','failed','cancelled')
                 THEN o.provider_reported_tokens ELSE MAX(j.estimated_tokens,o.provider_reported_tokens) END),0)
                 FROM translation_jobs j JOIN ai_operations o ON o.id=j.operation_id WHERE j.is_simulated=0""").fetchone()[
                0
            ]
            if committed + estimate > self.settings.ai_online_budget_tokens:
                reject("PROVIDER_BUDGET_EXCEEDED", "Dự toán vượt ngân sách server đã được cấp phép.", 429)
        op, _ = self.ledger.reserve_operation(
            user,
            idempotency_key=key,
            operation_type="translate",
            request_fingerprint=fp,
            model_id=config["model"],
            document_id=version["document_id"],
            document_version_id=version_id,
            scope=config["scope"],
            estimated_tokens=estimate,
            client_source="web_translation",
            conn=conn,
        )
        if not confirmed:
            reject(
                "TRANSLATION_CONSENT_REQUIRED", "Cần xác nhận phạm vi, model và dự toán trước khi dịch.", 422
            )
        now, jid = int(time.time()), "tr_" + uuid.uuid4().hex
        simulated = int(self.settings.ai_provider_mode == "mock")
        conn.execute("UPDATE ai_operations SET is_simulated=? WHERE id=?", (simulated, op["id"]))
        conn.execute(
            """INSERT INTO translation_jobs(id,owner_id,document_version_id,operation_id,request_fingerprint,
              model,source_language,target_language,context,prompt_version,scope,page_number,block_ids_json,
              status,estimated_tokens,is_simulated,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                jid,
                user.id,
                version_id,
                op["id"],
                fp,
                config["model"],
                config["source_language"],
                config["target_language"],
                config["context"],
                config["prompt_version"],
                config["scope"],
                config["page_number"],
                json.dumps(config["block_ids"]),
                "queued" if ready else "waiting_ingestion",
                estimate,
                simulated,
                now,
                now,
            ),
        )
        conn.execute("INSERT INTO translation_request_keys VALUES(?,?,?,?)", (user.id, key, jid, fp))
        conn.execute(
            "UPDATE translation_jobs SET provider_mode=?,provider_model=? WHERE id=?",
            (self.settings.ai_provider_mode, self.settings.ai_luna_model_id, jid),
        )
        return dict(conn.execute("SELECT * FROM translation_jobs WHERE id=?", (jid,)).fetchone()), False

    def create(self, user, version_id, key, confirmed=False, **options):
        self.gateway._authorize_document_version(user, version_id, owner_only=True)
        with self.db.begin_immediate() as conn:
            job, reused = self.admit_in_tx(
                conn, user, version_id, key, configuration(**options), 0, confirmed
            )
        self.db.log_audit(
            actor_user_id=user.id,
            actor_role=user.role,
            action="translation.request.reused" if reused else "translation.request.accepted",
            resource=job["id"],
            decision="allow",
            reason="authorized",
            metadata={"operation_id": job["operation_id"]},
        )
        return {**self.public_job(job), "reused": reused}

    @staticmethod
    def public_job(job):
        keys = (
            "id",
            "document_version_id",
            "operation_id",
            "model",
            "source_language",
            "target_language",
            "context",
            "prompt_version",
            "scope",
            "status",
            "total_batches",
            "completed_batches",
            "error_code",
            "error_message",
            "estimated_tokens",
            "is_simulated",
            "created_at",
            "updated_at",
        )
        return {k: job[k] for k in keys}

    def read(self, user, version_id):
        version = self.gateway._authorize_document_version(user, version_id)
        with self.db.connect() as conn:
            job = conn.execute(
                """SELECT * FROM translation_jobs WHERE owner_id=? AND document_version_id=?
                           ORDER BY created_at DESC,rowid DESC LIMIT 1""",
                (version["owner_id"], version_id),
            ).fetchone()
            # Merge saved scopes, preserving explicitly edited text, while exposing current progress.
            blocks = [
                dict(r)
                for r in conn.execute(
                    """SELECT t.block_id,b.page_number,b.text source_text,
                 t.target_text,b.normalized_bbox_json bbox,j.is_simulated,j.model,j.source_language,
                 j.target_language,j.context,j.prompt_version,t.edited_at
                 FROM translated_blocks t JOIN translation_jobs j ON j.id=t.job_id
                 JOIN document_blocks b ON b.id=t.block_id WHERE j.owner_id=? AND j.document_version_id=?
                 ORDER BY b.page_number,b.block_index,j.created_at,t.created_at""",
                    (version["owner_id"], version_id),
                )
            ]
            merged = {}
            for b in blocks:
                b["bbox"] = json.loads(b["bbox"])
                if b["block_id"] not in merged or not merged[b["block_id"]]["edited_at"]:
                    merged[b["block_id"]] = b
            ocr = [
                r[0]
                for r in conn.execute(
                    """SELECT page_number FROM document_pages WHERE owner_id=?
                   AND document_version_id=? AND extraction_status='needs_ocr' ORDER BY page_number""",
                    (version["owner_id"], version_id),
                )
            ]
        return dict(
            job=self.public_job(dict(job)) if job else None, blocks=list(merged.values()), needs_ocr_pages=ocr
        )

    def control(self, user, job_id, action):
        with self.db.connect() as conn:
            job = conn.execute(
                "SELECT * FROM translation_jobs WHERE id=? AND owner_id=?", (job_id, user.id)
            ).fetchone()
        if not job:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy yêu cầu dịch.", 404)
        self.gateway._authorize_document_version(user, job["document_version_id"], owner_only=True)
        with self.db.begin_immediate() as conn:
            job = dict(conn.execute("SELECT * FROM translation_jobs WHERE id=?", (job_id,)).fetchone())
            if job["status"] in {"completed", "partial", "cancelled", "failed"}:
                return self.public_job(job)
            status = job["status"]
            if action == "pause" and status in {"running", "queued", "waiting_ingestion"}:
                status = "paused"
            elif action == "resume" and status == "paused":
                status = "waiting_ingestion"
            elif action == "cancel":
                if status == "unknown":
                    reject("RECONCILIATION_REQUIRED", "Cần đối soát lượt gửi chưa rõ usage trước khi hủy.")
                status = "cancel_requested"
            conn.execute(
                "UPDATE translation_jobs SET status=?,updated_at=? WHERE id=?",
                (status, int(time.time()), job_id),
            )
        self.db.log_audit(
            actor_user_id=user.id,
            actor_role=user.role,
            action="translation." + action,
            resource=job_id,
            decision="allow",
            reason=action,
        )
        return self.public_job({**job, "status": status})
