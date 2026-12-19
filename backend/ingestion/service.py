"""Atomic upload admission and idempotency orchestration."""

import hashlib
import time
import unicodedata
import uuid

from fastapi import HTTPException

from backend.library.storage import FileTooLargeError

from .accounting import UploadAccountingService, UploadQuotaError
from .repository import IngestionRepository
from .schemas import JobResponse, UploadResponse
from .validation import PdfValidationError, normalize_filename, validate_staged_pdf


class IngestionService:
    def __init__(self, db, storage, settings, token_adapter=None):
        self.db, self.storage, self.settings = db, storage, settings
        self.repo = IngestionRepository(db)
        self.accounting = UploadAccountingService(db, settings, token_adapter)

    def _audit(self, user, action, notebook_id, reason=None, denied=False):
        self.db.log_audit(
            actor_user_id=user.id,
            actor_role=user.role,
            action=action,
            resource="notebook",
            decision="deny" if denied else "allow",
            reason=reason or action,
            metadata={"notebook_id": notebook_id},
        )

    @staticmethod
    def _response(conn, operation, reused):
        row = conn.execute(
            """SELECT d.id document_id,d.notebook_id,d.title,d.original_filename,
            v.id version_id,v.page_count,v.file_size,j.id job_id,j.status,j.stage,
            j.completed_pages pages_processed,p.progress
            FROM documents d JOIN document_versions v ON v.document_id=d.id AND v.owner_id=d.owner_id
            JOIN ingestion_jobs j ON j.document_version_id=v.id AND j.owner_id=v.owner_id
            JOIN document_processing_progress p ON p.document_version_id=v.id AND p.owner_id=v.owner_id
            WHERE d.owner_id=%s AND d.id=%s AND v.id=%s AND j.id=%s""",
            (
                operation["owner_id"],
                operation["document_id"],
                operation["document_version_id"],
                operation["job_id"],
            ),
        ).fetchone()
        if not row:
            raise HTTPException(
                409,
                detail={
                    "code": "UPLOAD_RESOURCE_GONE",
                    "message": "Tài liệu của thao tác này không còn tồn tại.",
                },
            )
        return UploadResponse(operation_id=operation["id"], reused=reused, **dict(row)).model_dump()

    def upload(
        self,
        user,
        notebook_id,
        chunks,
        filename,
        operation_key,
        title=None,
        content_type=None,
        *,
        auto_translate: bool = False,
        translation_estimate_id: str | None = None,
        translation_model="lexora",
        source_language="en",
        target_language="vi",
        translation_context="general",
        translation_confirmed=False,
    ):
        if (
            not operation_key
            or len(operation_key) > 240
            or any(unicodedata.category(c).startswith("C") for c in operation_key)
        ):
            raise HTTPException(
                400, detail={"code": "INVALID_OPERATION_KEY", "message": "Cần khóa thao tác tải lên hợp lệ."}
            )
        filename = normalize_filename(filename or "document.pdf")
        title = unicodedata.normalize("NFC", (title or filename.rsplit(".", 1)[0]).strip())
        title = "".join(c for c in title if not unicodedata.category(c).startswith("C"))
        if not title or len(title) > 240:
            raise HTTPException(
                400, detail={"code": "INVALID_TITLE", "message": "Tiêu đề phải có từ 1 đến 240 ký tự."}
            )
        staged, published_key = None, None
        try:
            staged = self.storage.stage_stream(chunks, self.settings.upload_max_bytes)
            valid = validate_staged_pdf(
                self.storage.staging_path(staged.staging_key),
                filename,
                self.settings.upload_max_bytes,
                self.settings.upload_max_pages,
                content_type,
            )
            from backend.translation.service import configuration, estimate_pdf
            from backend.translation.service import fingerprint as config_fingerprint

            config = configuration(
                model=translation_model,
                source_language=source_language,
                target_language=target_language,
                context=translation_context,
            )
            legacy_fp = hashlib.sha256(
                f"{notebook_id}|{valid.content_hash}|{title}|default".encode()
            ).hexdigest()
            fingerprint = "v2:" + config_fingerprint(
                dict(
                    notebook_id=notebook_id,
                    content_hash=valid.content_hash,
                    title=title,
                    auto_translate=auto_translate,
                    translation=[config, self.settings.ai_provider_mode, self.settings.ai_luna_model_id]
                    if auto_translate
                    else None,
                )
            )
            estimate = (
                estimate_pdf(self.storage.staging_path(staged.staging_key), valid.page_count, config)
                if auto_translate
                else 0
            )
            # Explicit server-side reservation floor remains configurable for existing quota deployments.
            if auto_translate and not estimate:
                # An image-only PDF remains readable. No translation before a new text quote.
                auto_translate = False
            if auto_translate:
                estimate = max(estimate, self.settings.ai_default_translate_hold)
            now = int(time.time())
            with self.db.transaction() as conn:
                conn.execute("SELECT pg_advisory_xact_lock_shared(701,1)")
                active = conn.execute(
                    "SELECT * FROM users WHERE id=%s AND status='active' AND role='user' FOR NO KEY UPDATE",
                    (user.id,),
                ).fetchone()
                if not active or active["permission_version"] != user.permission_version:
                    raise HTTPException(403, detail={"code": "ACCESS_REVOKED"})
                user = self.db._row_to_user(active)
                # Repeat ownership check inside the serialized admission transaction.
                if not conn.execute(
                    "SELECT 1 FROM notebooks WHERE owner_id=%s AND id=%s FOR KEY SHARE",
                    (user.id, notebook_id),
                ).fetchone():
                    raise HTTPException(
                        404,
                        detail={
                            "code": "RESOURCE_NOT_FOUND",
                            "message": "Không tìm thấy tài nguyên yêu cầu.",
                        },
                    )
                previous = self.repo.get_operation_in_tx(conn, user.id, operation_key)
                if previous:
                    if previous["request_fingerprint"] != fingerprint and not (
                        not auto_translate and previous["request_fingerprint"] == legacy_fp
                    ):
                        raise HTTPException(
                            409,
                            detail={
                                "code": "IDEMPOTENCY_CONFLICT",
                                "message": "Khóa thao tác đã được sử dụng cho yêu cầu khác.",
                            },
                        )
                    result = self._response(conn, previous, True)
                else:
                    duplicate = self.repo.get_dedup_in_tx(conn, user.id, notebook_id, valid.content_hash)
                    op = dict(
                        id="op_" + uuid.uuid4().hex,
                        owner_id=user.id,
                        operation_key=operation_key,
                        notebook_id=notebook_id,
                        request_fingerprint=fingerprint,
                        content_hash=valid.content_hash,
                        status="accepted",
                        created_at=now,
                        updated_at=now,
                    )
                    if duplicate:
                        op.update(
                            {key: duplicate[key] for key in ("document_id", "document_version_id", "job_id")}
                        )
                    else:
                        did, vid, jid = (
                            "doc_" + uuid.uuid4().hex,
                            "ver_" + uuid.uuid4().hex,
                            "job_" + uuid.uuid4().hex,
                        )
                        op.update(document_id=did, document_version_id=vid, job_id=jid)
                        self.accounting.check_and_record_upload_in_tx(conn, user, op["id"], vid, now)
                        key = f"owners/{user.id}/docs/{did}/v1/source.pdf"
                        # Generated IDs make this object unique; no previous immutable object is removed on rollback.
                        existed = self.storage.exists(key)
                        self.storage.publish(staged.staging_key, key)
                        if not existed:
                            published_key = key
                        conn.execute(
                            "INSERT INTO documents(id,owner_id,notebook_id,title,original_filename,status,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,'pending',%s,%s)",
                            (did, user.id, notebook_id, title, filename, now, now),
                        )
                        conn.execute(
                            "INSERT INTO document_versions(id,owner_id,document_id,version_number,content_hash,storage_key,page_count,file_size,status,created_at) VALUES(%s,%s,%s,1,%s,%s,%s,%s,'pending',%s)",
                            (
                                vid,
                                user.id,
                                did,
                                valid.content_hash,
                                key,
                                valid.page_count,
                                valid.file_size,
                                now,
                            ),
                        )
                        conn.execute(
                            "INSERT INTO document_processing_progress(id,owner_id,document_version_id,stage,status,progress,pages_processed,total_pages,updated_at) VALUES(%s,%s,%s,'queued','queued',0,0,%s,%s)",
                            ("prog_" + uuid.uuid4().hex, user.id, vid, valid.page_count, now),
                        )
                        conn.execute(
                            "INSERT INTO ingestion_jobs(id,owner_id,document_version_id,status,total_pages,max_attempts,created_at,updated_at) VALUES(%s,%s,%s,'queued',%s,%s,%s,%s)",
                            (jid, user.id, vid, valid.page_count, self.settings.job_max_attempts, now, now),
                        )
                        conn.execute(
                            "INSERT INTO notebook_content_dedup(owner_id,notebook_id,content_hash,document_id,document_version_id,job_id,created_at) VALUES(%s,%s,%s,%s,%s,%s,%s)",
                            (user.id, notebook_id, valid.content_hash, did, vid, jid, now),
                        )
                    if auto_translate:
                        from backend.ai.repository import LedgerError
                        from backend.ai.service import AiGatewayService
                        from backend.translation.service import TranslationService

                        translation = getattr(self, "translation", None) or TranslationService(
                            self.db, self.settings, AiGatewayService(self.db, self.settings)
                        )
                        try:
                            translation.admit_in_tx(
                                conn,
                                user,
                                op["document_version_id"],
                                "upload:" + hashlib.sha256(operation_key.encode()).hexdigest(),
                                config,
                                estimate,
                                translation_confirmed,
                                translation_estimate_id,
                                valid.content_hash,
                            )
                        except LedgerError as exc:
                            raise UploadQuotaError(exc.status_code, exc.code, exc.message) from None
                    self.repo.record_operation_in_tx(conn, op)
                    result = self._response(conn, op, bool(duplicate))
            published_key = None  # Commit succeeded; this object now belongs to the version.
        except (PdfValidationError, FileTooLargeError, UploadQuotaError) as exc:
            self._audit(user, "ingestion.upload.rejected", notebook_id, exc.code, True)
            raise HTTPException(exc.status_code, detail={"code": exc.code, "message": exc.message}) from None
        finally:
            if staged:
                self.storage.cleanup_staging(staged.staging_key)
            if published_key:
                with self.db.transaction() as conn:
                    if not conn.execute(
                        "SELECT 1 FROM document_versions WHERE storage_key=%s", (published_key,)
                    ).fetchone():
                        self.storage.delete(published_key)
        self._audit(
            user, "ingestion.upload.reused" if result["reused"] else "ingestion.upload.accepted", notebook_id
        )
        if not result["reused"]:
            self._audit(user, "ingestion.usage.committed", notebook_id)
        return result

    @staticmethod
    def public_job(job):
        data = dict(job)
        data.update(
            job_id=job["id"],
            version_id=job["document_version_id"],
            document_id=job["document_id"],
            pages_processed=job["completed_pages"],
        )
        data["retryable"] = job["status"] == "retry_wait" and job["attempts"] < job["max_attempts"]
        data["progress"] = (
            100
            if job["status"] == "completed"
            else min(99, job["completed_pages"] * 100 // job["total_pages"])
        )
        return JobResponse.model_validate(data).model_dump()
