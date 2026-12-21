"""Admission, durable outbox, block checkpoints and controls for PDF translation."""

from __future__ import annotations

import hashlib
import hmac
import json
import shutil
import tempfile
import time
import uuid
from pathlib import Path
from typing import NoReturn

from fastapi import HTTPException

from backend.database import retry_transaction
from backend.ingestion.extraction import DesktopPdfExtractionAdapter

from .profiles import resolve_context
from .provider import payload, provider_availability
from .sentences import source_sentences


def reject(code, message, status=409) -> NoReturn:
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
    profile = resolve_context(context)
    return dict(
        model="lexora_ai",
        source_language="en",
        target_language="vi",
        context=profile["requested_context"],
        profile=profile,
        prompt_version=profile["prompt_version"],
        scope=scope,
        page_number=page_number if scope == "page" else None,
        block_ids=sorted(block_ids or []) if scope == "selection" else [],
    )


def fingerprint(config):
    return hashlib.sha256(json.dumps(config, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def sentence_inputs(blocks):
    return [
        dict(id=sentence["source_sentence_id"], text=sentence["source_text"], page_number=b["page_number"])
        for b in blocks
        for sentence in b["sentences"]
    ]


def make_batches(blocks, config):
    """Page-preserving bounded batches, keyed by IDs, never keyed by source text."""
    batches, group, size, page = [], [], 0, None
    for b in blocks:
        length = len(b["text"].encode("utf-8")) + 120 * len(b["sentences"])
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
        units = sentence_inputs(group)
        request = payload(units, config["profile"]["effective_context"])
        input_bound = len(json.dumps(request, ensure_ascii=False).encode()) + 1024
        output_bound = min(24000, sum(len(b["text"].encode()) * 3 + 256 for b in units) + 512)
        result.append(
            dict(blocks=group, estimated_tokens=input_bound + output_bound, max_output_tokens=output_bound)
        )
    return result


def estimate_pdf(path, page_count, config):
    # Reuse the extraction engine, without creating persistent pages or triggering a provider.
    blocks = []
    with tempfile.TemporaryDirectory(prefix="lexora_estimate_") as directory:
        folder = Path(directory)
        shutil.copyfile(path, folder / "source.pdf")
        engine = DesktopPdfExtractionAdapter()
        for number in range(1, page_count + 1):
            for b in engine.extract_page(folder, number).blocks:
                sentences = source_sentences(
                    "", "", number, str(b.block_index), b.text, b.normalized_bbox, b.sentences
                )
                blocks.append(dict(page_number=number, text=b.text, sentences=sentences))
    return sum(b["estimated_tokens"] for b in make_batches(blocks, config))


class TranslationService:
    def __init__(self, db, settings, gateway):
        self.db, self.settings, self.gateway = db, settings, gateway
        self.ledger = gateway.repo

    def _blocks(self, conn, owner, version, config):
        rows = [
            dict(r)
            for r in conn.execute(
                """SELECT b.id,b.page_number,b.text,b.normalized_bbox_json,b.sentences_json FROM document_blocks b
                   WHERE b.owner_id=%s AND b.document_version_id=%s AND NOT EXISTS (
                      SELECT 1 FROM translated_blocks t JOIN translation_jobs j ON j.id=t.job_id
                      WHERE t.block_id=b.id AND j.id!=%s AND (j.model=%s AND j.source_language=%s AND j.target_language=%s AND j.context=%s AND j.prompt_version=%s
                          AND j.provider_mode=%s AND j.provider_model=%s AND j.profile_json=%s))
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
                    json.dumps(config["profile"], sort_keys=True),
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
                    "SELECT id FROM document_blocks WHERE owner_id=%s AND document_version_id=%s",
                    (owner, version),
                )
            }
            if not set(config["block_ids"]) <= allowed_ids:
                reject("BLOCK_ACCESS_DENIED", "Khối chữ không thuộc phiên bản được phép.", 403)
        for row in rows:
            row["sentences"] = source_sentences(
                owner,
                version,
                row["page_number"],
                row["id"],
                row["text"],
                json.loads(row.pop("normalized_bbox_json")),
                json.loads(row.pop("sentences_json")),
            )
        return rows

    @staticmethod
    def _source(conn, version_id, content_hash):
        # Approval adds text without changing PDF bytes or necessarily changing the minimum hold.
        approved = [r[0] for r in conn.execute(
            "SELECT block_id FROM vision_jobs WHERE document_version_id=%s AND state='completed' ORDER BY block_id",
            (version_id,),
        )]
        return [version_id, content_hash, *approved]

    def estimate(self, user, version_id, **options):
        config = configuration(**options)
        self.gateway._authorize_document_version(user, version_id, owner_only=True)
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT content_hash FROM document_versions WHERE owner_id=%s AND id=%s",
                (user.id, version_id),
            ).fetchone()
            if not row:
                reject("RESOURCE_NOT_FOUND", "Không tìm thấy phiên bản.", 404)
            source = self._source(conn, version_id, row[0])
            blocks = self._blocks(conn, user.id, version_id, config)
        total = sum(b["estimated_tokens"] for b in make_batches(blocks, config))
        return self.estimate_response(total, config, source, user.id)

    def quote(self, total, config, source, owner):
        digest = fingerprint(
            [owner, source, config, total, self.settings.ai_provider_mode, self.settings.ai_luna_model_id]
        )
        return hmac.digest(self.settings.session_secret.encode(), digest.encode(), "sha256").hex()

    def check_quote(self, estimate_id, total, config, source, owner):
        # Day 06 mock clients have no paid dispatch. Real dispatch always needs a fresh quote.
        if estimate_id is None and self.settings.ai_provider_mode == "mock":
            return
        if not isinstance(estimate_id, str) or not hmac.compare_digest(
            estimate_id.encode(), self.quote(total, config, source, owner).encode()
        ):
            reject("ESTIMATE_RECONFIRMATION_REQUIRED", "Cần xác nhận lại dự toán.")

    def estimate_response(self, total, config, source, owner):
        available, reason = provider_availability(self.db, self.settings)
        total = max(total, self.settings.ai_default_translate_hold) if total else 0
        return dict(
            **config["profile"],
            estimate_id=self.quote(total, config, source, owner),
            estimated_tokens=total,
            model="lexora_ai",
            provider_mode=self.settings.ai_provider_mode,
            source_language="en",
            target_language="vi",
            scope=config["scope"],
            external_processing=self.settings.ai_provider_mode == "luna",
            available=available,
            text_available=total > 0,
            vision_included=False,
            unavailable_reason=reason,
        )

    def admit_in_tx(
        self, conn, user, version_id, key, config, estimate, confirmed, estimate_id=None, upload_hash=None
    ):
        if not key or len(key) > 240 or any(ord(c) < 32 for c in key):
            reject("INVALID_IDEMPOTENCY_KEY", "Cần khóa thao tác hợp lệ.", 400)
        active = conn.execute(
            "SELECT status,role,permission_version FROM users WHERE id=%s FOR NO KEY UPDATE", (user.id,)
        ).fetchone()
        if (
            not active
            or active["status"] != "active"
            or active["role"] != "user"
            or active["permission_version"] != user.permission_version
        ):
            reject("ACCESS_REVOKED", "Quyền truy cập đã thay đổi.", 403)
        version = conn.execute(
            "SELECT * FROM document_versions WHERE owner_id=%s AND id=%s FOR SHARE", (user.id, version_id)
        ).fetchone()
        if not version:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy phiên bản.", 404)
        fp = fingerprint(
            {
                "version": version_id,
                "content_hash": version["content_hash"],
                **config,
                "provider_mode": self.settings.ai_provider_mode,
                "provider_model": self.settings.ai_luna_model_id,
            }
        )
        previous = conn.execute(
            """SELECT j.*,k.request_fingerprint key_fingerprint FROM translation_jobs j
                     JOIN translation_request_keys k ON k.job_id=j.id WHERE k.owner_id=%s AND k.request_key=%s""",
            (user.id, key),
        ).fetchone()
        if previous:
            if previous["key_fingerprint"] != fp:
                reject("IDEMPOTENCY_CONFLICT", "Khóa yêu cầu đã được dùng cho cấu hình khác.")
            return dict(previous), True
        source = self._source(conn, version_id, version["content_hash"])
        job_fp = fingerprint([fp, source]) if len(source) > 2 else fp
        # Concurrent tabs and fresh keys reuse the same accepted scope/version/configuration.
        old = conn.execute(
            """SELECT * FROM translation_jobs WHERE owner_id=%s AND document_version_id=%s
                  AND request_fingerprint=%s AND status NOT IN ('failed','cancelled') ORDER BY created_at DESC,created_seq DESC LIMIT 1""",
            (user.id, version_id, job_fp),
        ).fetchone()
        if old:
            conn.execute(
                "INSERT INTO translation_request_keys VALUES(%s,%s,%s,%s)", (user.id, key, old["id"], fp)
            )
            return dict(old), True
        if conn.execute(
            "SELECT 1 FROM translation_jobs WHERE owner_id=%s AND document_version_id=%s AND status IN ('waiting_ingestion','queued','running','paused','unknown','cancel_requested')",
            (user.id, version_id),
        ).fetchone():
            reject("TRANSLATION_SCOPE_BUSY", "Phiên bản đang có yêu cầu dịch khác; hãy chờ hoặc hủy trước.")
        available, reason = provider_availability(self.db, self.settings, conn=conn)
        if not available:
            reject(reason, "Chưa được cấu hình hoặc cấp phép gọi nhà cung cấp. Bản gốc vẫn đọc được.", 503)
        ready = version["status"] == "ready"
        if upload_hash:
            self.check_quote(estimate_id, estimate, config, upload_hash, user.id)
        elif not ready:
            reject("VERSION_NOT_READY", "Tệp chưa xử lý xong.")
        if ready:
            approved = estimate
            estimate = sum(
                b["estimated_tokens"]
                for b in make_batches(self._blocks(conn, user.id, version_id, config), config)
            )
        if estimate <= 0:
            saved = conn.execute(
                """SELECT j.* FROM translation_jobs j JOIN translated_blocks t ON t.job_id=j.id
                WHERE j.owner_id=%s AND j.document_version_id=%s AND j.model=%s AND j.source_language=%s
                AND j.target_language=%s AND j.context=%s AND j.prompt_version=%s AND j.provider_mode=%s AND j.provider_model=%s AND j.profile_json=%s
                ORDER BY j.created_at DESC,j.created_seq DESC LIMIT 1""",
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
                    json.dumps(config["profile"], sort_keys=True),
                ),
            ).fetchone()
            if saved:
                conn.execute(
                    "INSERT INTO translation_request_keys VALUES(%s,%s,%s,%s)",
                    (user.id, key, saved["id"], fp),
                )
                return dict(saved), True
            reject("NO_TRANSLATABLE_TEXT", "PDF chưa có khối chữ để dịch; trang scan cần OCR.", 422)
        estimate = max(estimate, self.settings.ai_default_translate_hold)
        if upload_hash and ready and estimate > approved:
            reject("ESTIMATE_RECONFIRMATION_REQUIRED", "Cần xác nhận lại dự toán.")
        if not upload_hash:
            if not estimate_id and len(source) > 2:
                reject("ESTIMATE_RECONFIRMATION_REQUIRED","Cần xác nhận dự toán dịch sau nhận dạng.")
            self.check_quote(estimate_id, estimate, config, source, user.id)
        if self.settings.ai_provider_mode == "luna":
            from backend.vision.service import budget
            budget(conn,self.settings.ai_online_budget_tokens,estimate)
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
        conn.execute("UPDATE ai_operations SET is_simulated=%s WHERE id=%s", (simulated, op["id"]))
        conn.execute(
            """INSERT INTO translation_jobs(id,owner_id,document_version_id,operation_id,request_fingerprint,
              model,source_language,target_language,context,prompt_version,scope,page_number,block_ids_json,
              status,estimated_tokens,is_simulated,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                jid,
                user.id,
                version_id,
                op["id"],
                job_fp,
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
        conn.execute("INSERT INTO translation_request_keys VALUES(%s,%s,%s,%s)", (user.id, key, jid, fp))
        conn.execute(
            "UPDATE translation_jobs SET provider_mode=%s,provider_model=%s,profile_json=%s WHERE id=%s",
            (
                self.settings.ai_provider_mode,
                self.settings.ai_luna_model_id,
                json.dumps(config["profile"], sort_keys=True),
                jid,
            ),
        )
        return dict(conn.execute("SELECT * FROM translation_jobs WHERE id=%s", (jid,)).fetchone()), False

    def create(self, user, version_id, key, confirmed=False, estimate_id=None, **options):
        self.gateway._authorize_document_version(user, version_id, owner_only=True)

        @retry_transaction
        def admit():
            with self.db.transaction() as conn:
                return self.admit_in_tx(
                    conn, user, version_id, key, configuration(**options), 0, confirmed, estimate_id
                )

        job, reused = admit()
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
        profile = json.loads(job["profile_json"]) or {
            "requested_context": job["context"],
            "effective_context": "general",
            "glossary_version": None,
            "fallback_reason": None,
            "splitter_version": None,
        }
        return {**{k: job[k] for k in keys}, **profile}

    def read(self, user, version_id, context=None, job_id=None, *, page_number=None):
        version = self.gateway._authorize_document_version(user, version_id)
        params = [version["owner_id"], version_id]
        filters = ["owner_id=%s", "document_version_id=%s"]
        if context is not None:
            filters.append("context=%s")
            params.append(resolve_context(context)["requested_context"])
        if job_id is not None:
            filters.append("id=%s")
            params.append(job_id)
        with self.db.connect() as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            job = conn.execute(
                "SELECT * FROM translation_jobs WHERE "
                + " AND ".join(filters)
                + (" ORDER BY is_simulated ASC," if self.settings.ai_provider_mode == "luna" else " ORDER BY ")
                + "created_at DESC,created_seq DESC LIMIT 1",
                params,
            ).fetchone()
            if job_id and not job:
                reject("RESOURCE_NOT_FOUND", "Không tìm thấy bản dịch.", 404)
            blocks = []
            if job:
                # Include earlier compatible scopes only. A historical read cannot see later jobs.
                rows = conn.execute(
                    """SELECT DISTINCT ON (b.page_number,b.block_index,b.id)
                    t.block_id,b.page_number,b.text source_text,t.target_text,b.normalized_bbox_json bbox,
                    j.is_simulated,j.model,j.source_language,j.target_language,j.context,j.prompt_version,
                    t.edited_at,t.original_target_text,t.edit_revision,t.sentences_json,t.job_id
                    FROM translated_blocks t JOIN translation_jobs j ON j.id=t.job_id
                    JOIN document_blocks b ON b.id=t.block_id
                    WHERE j.owner_id=%s AND j.document_version_id=%s AND j.model=%s
                    AND j.source_language=%s AND j.target_language=%s AND j.context=%s
                    AND j.prompt_version=%s AND j.provider_mode=%s AND j.provider_model=%s
                    AND j.profile_json=%s AND j.created_seq<=%s
                    AND (%s::int IS NULL OR b.page_number=%s)
                    ORDER BY b.page_number,b.block_index,b.id,t.edited_at DESC NULLS LAST,j.created_seq DESC""",
                    tuple(
                        job[k]
                        for k in (
                            "owner_id",
                            "document_version_id",
                            "model",
                            "source_language",
                            "target_language",
                            "context",
                            "prompt_version",
                            "provider_mode",
                            "provider_model",
                            "profile_json",
                            "created_seq",
                        )
                    ) + (page_number, page_number),
                )
                for row in rows:
                    block = dict(row)
                    block["bbox"] = json.loads(block["bbox"])
                    sentences = json.loads(block.pop("sentences_json"))
                    block["sentences"] = sentences if block["edited_at"] is None else []
                    blocks.append(block)
            ocr = [
                r[0]
                for r in conn.execute(
                    """SELECT page_number FROM document_pages WHERE owner_id=%s
                AND document_version_id=%s AND extraction_status='needs_ocr' ORDER BY page_number""",
                    (version["owner_id"], version_id),
                )
            ]
        return dict(job=self.public_job(job) if job else None, blocks=blocks, needs_ocr_pages=ocr)

    def edit_block(self, user, version_id, block_id, job_id, revision, text=None, *, request=None):
        version = self.gateway._authorize_document_version(user, version_id, owner_only=True, request=request)
        if text is not None:
            text = text.strip()
            if not text:
                reject("EMPTY_TRANSLATION_TEXT", "Nội dung hiệu đính không được để trống.", 422)
            if any(ord(c) < 32 and c not in "\t\n\r" for c in text):
                reject("INVALID_TRANSLATION_TEXT", "Nội dung chứa ký tự điều khiển không được hỗ trợ.", 422)
        with self.db.connect() as c:
            page = c.execute(
                "SELECT page_number FROM document_blocks WHERE id=%s AND document_version_id=%s AND owner_id=%s",
                (block_id, version_id, version["owner_id"]),
            ).fetchone()
        if not page:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy đoạn dịch.", 404)
        data = self.read(user, version_id, job_id=job_id, page_number=page["page_number"])
        selected = data["job"]
        if not selected or selected["is_simulated"] or selected["status"] not in ("completed", "partial"):
            reject("TRANSLATION_NOT_READY", "Cần bản dịch thật đã lưu để hiệu đính.")
        block = next((item for item in data["blocks"] if item["block_id"] == block_id), None)
        if not block:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy đoạn dịch.", 404)
        with self.db.transaction() as c:
            row = c.execute(
                """SELECT b.target_text,b.original_target_text,b.edit_revision,b.edited_at,b.sentences_json
                   FROM translated_blocks b
                   JOIN translation_jobs j ON j.id=b.job_id
                   JOIN document_versions v ON v.id=j.document_version_id AND v.owner_id=j.owner_id
                   JOIN documents d ON d.id=v.document_id AND d.owner_id=v.owner_id
                   WHERE b.job_id=%s AND b.block_id=%s AND b.document_version_id=%s
                     AND j.owner_id=%s AND j.document_version_id=%s AND j.is_simulated=0
                     AND j.status IN ('completed','partial') AND d.status='ready' AND v.status='ready'
                   FOR UPDATE OF b,d,v""",
                (block["job_id"], block_id, version_id, user.id, version_id),
            ).fetchone()
            if not row:
                reject("RESOURCE_NOT_FOUND", "Không tìm thấy đoạn dịch.", 404)
            if revision is not None and revision != row["edit_revision"]:
                reject("TRANSLATION_EDIT_CONFLICT", "Đoạn dịch đã thay đổi. Hãy tải lại trước khi lưu.")
            original = row["original_target_text"]
            if original is None:
                if row["edited_at"] is not None:
                    reject("ORIGINAL_TRANSLATION_UNAVAILABLE", "Không có bản dịch máy để khôi phục đoạn này.")
                original = row["target_text"]
            target = original if text is None else text
            edited_at = int(time.time()) if target != original else None
            changed = target != row["target_text"]
            revision = row["edit_revision"] + int(changed)
            backup = original if edited_at is not None else None
            if changed:
                c.execute(
                    """UPDATE translated_blocks
                       SET target_text=%s,original_target_text=%s,edited_at=%s,edit_revision=%s
                       WHERE job_id=%s AND block_id=%s""",
                    (target, backup, edited_at, revision, block["job_id"], block_id),
                )
            return dict(block, target_text=target, original_target_text=backup, edited_at=edited_at,
                        edit_revision=revision, sentences=[] if edited_at is not None else json.loads(row["sentences_json"]))

    def control(self, user, job_id, action):
        with self.db.connect() as conn:
            job = conn.execute(
                "SELECT * FROM translation_jobs WHERE id=%s AND owner_id=%s", (job_id, user.id)
            ).fetchone()
        if not job:
            reject("RESOURCE_NOT_FOUND", "Không tìm thấy yêu cầu dịch.", 404)
        self.gateway._authorize_document_version(user, job["document_version_id"], owner_only=True)
        with self.db.transaction() as conn:
            job = dict(
                conn.execute("SELECT * FROM translation_jobs WHERE id=%s FOR UPDATE", (job_id,)).fetchone()
            )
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
                "UPDATE translation_jobs SET status=%s,updated_at=%s WHERE id=%s",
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
