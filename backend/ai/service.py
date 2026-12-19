"""AI Gateway orchestration service (Day 05 — deterministic mock provider).

Owns the strict boundary between short PostgreSQL transactions (reserve -> commit ->
mark_dispatched -> commit) and out-of-transaction provider execution, ensuring:
- No SQL write lock is ever held while waiting for the model/provider.
- Single-winner dispatch claim prevents duplicate provider calls.
- Disconnect after DISPATCHED transitions to UNKNOWN without releasing held tokens.
- Late / duplicate / cumulative usage events settle exactly once against the original
  billing period.
- Authorization is re-checked on both new requests and idempotent replays.
"""

from __future__ import annotations

import hashlib
import time
import unicodedata
from types import SimpleNamespace
from typing import Any

from fastapi import HTTPException

from backend.ai.policy import normalize_model_id, resolve_model_spec
from backend.ai.provider import MockAiProvider, ProviderDispatchResult
from backend.ai.repository import LedgerError, TokenLedgerRepository
from backend.library.policy import LibraryPolicy
from backend.library.repository import LibraryRepository


def _clean_text(value: str | None, *, max_len: int = 2000) -> str:
    text = unicodedata.normalize("NFC", (value or "").strip())
    text = "".join(ch for ch in text if not unicodedata.category(ch).startswith("C") or ch in "\n\t")
    if len(text) > max_len:
        text = text[:max_len]
    return text


def build_operation_fingerprint(
    *,
    operation_type: str,
    model_id: str,
    document_version_id: str,
    scope: str,
    prompt: str,
) -> str:
    normalized = "|".join(
        [
            operation_type.strip().lower(),
            model_id.strip().lower(),
            document_version_id.strip(),
            scope.strip().lower(),
            " ".join(prompt.strip().split()),
        ]
    )
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


class AiGatewayService:
    """Coordinates authorization, atomic ledger reservations, and deterministic mock dispatch."""

    def __init__(
        self,
        db: Any,
        settings: Any,
        *,
        provider: MockAiProvider | None = None,
        repo: TokenLedgerRepository | None = None,
    ) -> None:
        self.db = db
        self.settings = settings
        self.provider = provider or MockAiProvider()
        self.repo = repo or TokenLedgerRepository(db, settings)
        self.library_repo = LibraryRepository(db)
        self.library_policy = LibraryPolicy(self.library_repo)
        # Optional server/test-only hold estimator overrides (never controllable by browser clients).
        self._hold_override_by_key: dict[str, int] = {}
        self._hold_override_by_version: dict[str, int] = {}
        self._clock = lambda: int(time.time())

    def set_clock(self, clock_fn: Any) -> None:
        """Allow deterministic time control in unit/QA tests (e.g. month rollover)."""
        self._clock = clock_fn

    def set_hold_override_for_key(self, idempotency_key: str, tokens: int) -> None:
        self._hold_override_by_key[idempotency_key] = max(1, int(tokens))

    def set_hold_override_for_version(self, document_version_id: str, tokens: int) -> None:
        self._hold_override_by_version[document_version_id] = max(1, int(tokens))

    def clear_overrides(self) -> None:
        self._hold_override_by_key.clear()
        self._hold_override_by_version.clear()

    def now(self) -> int:
        return int(self._clock())

    def vision_region(self, provider: Any, job: dict, image: bytes) -> Any:
        """Only invoked after a durable dispatch claim, outside SQL transactions."""
        return provider.extract(job, image)

    def answer_question(self, provider: Any, request: Any, attempt_id: str) -> Any:
        """Only after the durable QA claim. No network retries."""
        return provider.answer(request, attempt_id)

    def translate_batch(self, provider, job, batch, blocks):
        """Single server Gateway boundary; worker journals dispatch before invoking this."""
        return provider.translate(job, batch, blocks)

    def estimate_hold_tokens(
        self,
        *,
        idempotency_key: str,
        document_version_id: str,
        operation_type: str,
        page_count: int,
    ) -> int:
        if idempotency_key in self._hold_override_by_key:
            return self._hold_override_by_key[idempotency_key]
        if document_version_id in self._hold_override_by_version:
            return self._hold_override_by_version[document_version_id]
        if operation_type == "translate":
            base = getattr(self.settings, "ai_default_translate_hold", 6_000)
            return max(base, min(18_000, max(1, page_count) * 600))
        return getattr(self.settings, "ai_default_qa_hold", 1_500)

    def _audit(
        self,
        user: Any,
        action: str,
        resource: str,
        *,
        decision: str = "allow",
        reason: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.db.log_audit(
            actor_user_id=user.id,
            actor_role=user.role,
            action=action,
            resource=resource,
            decision=decision,
            reason=reason or action,
            metadata=metadata or {},
        )

    def _authorize_document_version(
        self,
        user: Any,
        document_version_id: str,
        *,
        request: Any = None,
        owner_only: bool = False,
    ) -> dict[str, Any]:
        req = request if request is not None else SimpleNamespace(state=SimpleNamespace(request_id="internal"))
        ctx = SimpleNamespace(user=user)
        version = self.library_policy.authorize(
            req,
            ctx,
            "document_version",
            document_version_id,
            owner_only=owner_only,
        )
        with self.db.connect() as conn:
            doc = conn.execute(
                "SELECT id, title, status FROM documents WHERE id = %s AND owner_id = %s",
                (version["document_id"], version["owner_id"]),
            ).fetchone()
        if not doc:
            raise HTTPException(
                404,
                detail={"code": "RESOURCE_NOT_FOUND", "message": "Không tìm thấy tài liệu yêu cầu."},
            )
        return {
            "version_id": version["id"],
            "document_id": version["document_id"],
            "owner_id": version["owner_id"],
            "page_count": int(version["page_count"] or 1),
            "version_status": version["status"],
            "document_title": doc["title"],
        }

    def create_and_dispatch(
        self,
        user: Any,
        *,
        idempotency_key: str,
        operation_type: str,
        model: str,
        document_version_id: str,
        prompt: str = "",
        scope: str = "document",
        client_source: str = "web",
        request: Any = None,
        dispatch_immediately: bool = True,
    ) -> tuple[dict[str, Any], bool]:
        """Authorize, atomically reserve tokens, and optionally dispatch to the mock provider."""
        if not idempotency_key or len(idempotency_key) > 240 or any(
            unicodedata.category(c).startswith("C") for c in idempotency_key
        ):
            raise HTTPException(
                400,
                detail={
                    "code": "INVALID_IDEMPOTENCY_KEY",
                    "message": "Cần cung cấp khóa Idempotency-Key hợp lệ.",
                },
            )

        clean_prompt = _clean_text(prompt, max_len=2000)
        clean_scope = _clean_text(scope or "document", max_len=120) or "document"
        if operation_type == "qa" and not clean_prompt:
            raise HTTPException(
                400,
                detail={"code": "EMPTY_PROMPT", "message": "Vui lòng nhập câu hỏi về tài liệu."},
            )

        # Normalize & validate model BEFORE any reservation.
        try:
            model_id = normalize_model_id(model)
            model_spec = resolve_model_spec(model_id)
        except LedgerError as exc:
            self._audit(
                user,
                "ai.operation.rejected",
                document_version_id,
                decision="deny",
                reason=exc.code,
                metadata={"model": model, "operation_type": operation_type},
            )
            raise HTTPException(
                exc.status_code,
                detail={"code": exc.code, "message": exc.message},
            ) from None

        # Always enforce document version authorization (even on idempotent replays!).
        doc_info = self._authorize_document_version(
            user,
            document_version_id,
            request=request,
            owner_only=(operation_type == "translate"),
        )

        fingerprint = build_operation_fingerprint(
            operation_type=operation_type,
            model_id=model_id,
            document_version_id=document_version_id,
            scope=clean_scope,
            prompt=clean_prompt,
        )
        estimated_hold = self.estimate_hold_tokens(
            idempotency_key=idempotency_key,
            document_version_id=document_version_id,
            operation_type=operation_type,
            page_count=doc_info["page_count"],
        )
        now = self.now()

        try:
            op, reused = self.repo.reserve_operation(
                user,
                idempotency_key=idempotency_key,
                operation_type=operation_type,
                request_fingerprint=fingerprint,
                model_id=model_id,
                document_id=doc_info["document_id"],
                document_version_id=doc_info["version_id"],
                scope=clean_scope,
                estimated_tokens=estimated_hold,
                client_source=client_source,
                now=now,
            )
        except LedgerError as exc:
            self._audit(
                user,
                "ai.operation.rejected",
                document_version_id,
                decision="deny",
                reason=exc.code,
                metadata={"model_id": model_id, "operation_type": operation_type},
            )
            raise HTTPException(
                exc.status_code,
                detail={"code": exc.code, "message": exc.message},
            ) from None

        if reused:
            # Never auto-re-dispatch DISPATCHED, UNKNOWN, SETTLED, or RELEASED operations!
            self._audit(
                user,
                "ai.operation.reused",
                op["id"],
                metadata={"status": op["status"], "model_id": model_id},
            )
            return op, True

        self._audit(
            user,
            "ai.operation.held",
            op["id"],
            metadata={
                "model_id": model_id,
                "operation_type": operation_type,
                "held_total_tokens": op["held_total_tokens"],
                "subsidy_eligible": bool(op["subsidy_eligible"]),
            },
        )

        if not dispatch_immediately:
            return op, False

        op = self.dispatch_held_operation(
            user,
            op=op,
            model_label=model_spec.label,
            document_title=doc_info["document_title"],
            page_count=doc_info["page_count"],
            prompt=clean_prompt,
        )
        return op, False

    def dispatch_held_operation(
        self,
        user: Any,
        *,
        op: dict[str, Any],
        model_label: str,
        document_title: str,
        page_count: int,
        prompt: str = "",
    ) -> dict[str, Any]:
        """Claim single-winner dispatch, call mock provider OUTSIDE SQL tx, and apply outcome."""
        now = self.now()
        try:
            attempt = self.repo.mark_dispatched(user.id, op["id"], now=now)
        except LedgerError:
            # Another caller already claimed or cancelled this operation; return latest state.
            latest = self.repo.get_operation(user.id, op["id"])
            if latest is None:
                raise HTTPException(
                    404, detail={"code": "RESOURCE_NOT_FOUND", "message": "Không tìm thấy thao tác AI."}
                ) from None
            return latest

        # Provider call runs strictly OUTSIDE any PostgreSQL transaction!
        try:
            dispatch_res: ProviderDispatchResult = self.provider.dispatch(
                operation_id=op["id"],
                attempt_id=attempt["id"],
                idempotency_key=op["idempotency_key"],
                document_version_id=op["document_version_id"],
                operation_type=op["operation_type"],
                model=op["model_id"],
                model_label=model_label,
                document_title=document_title,
                page_count=page_count,
                prompt=prompt,
                scope=op["scope"],
                held_tokens=int(op["held_total_tokens"]),
                allow_over_hold=bool(op["subsidy_eligible"]),
            )
        except Exception:
            # Unexpected exception after DISPATCHED boundary -> UNKNOWN (never assume 0 cost!).
            updated = self.repo.mark_unknown(
                user.id,
                op["id"],
                attempt["id"],
                error_code="PROVIDER_TRANSPORT_ERROR",
                error_message="Mất kết nối sau khi gửi tới AI Gateway mô phỏng. Số token đang giữ được bảo toàn để chờ đối soát.",
                now=self.now(),
            )
            self._audit(
                user,
                "ai.operation.unknown",
                op["id"],
                decision="deny",
                reason="PROVIDER_TRANSPORT_ERROR",
            )
            return updated

        if dispatch_res.outcome == "failed_no_usage":
            updated = self.repo.release_operation(
                user.id,
                op["id"],
                reason=dispatch_res.error_code or "provider_failed_no_usage",
                allow_from_dispatched_zero_usage=True,
                error_code=dispatch_res.error_code,
                error_message=dispatch_res.error_message,
                now=self.now(),
            )
            self._audit(
                user,
                "ai.operation.released",
                op["id"],
                reason=dispatch_res.error_code or "provider_failed_no_usage",
            )
            return updated

        if dispatch_res.outcome == "unknown_disconnect":
            updated = self.repo.mark_unknown(
                user.id,
                op["id"],
                attempt["id"],
                error_code=dispatch_res.error_code or "PROVIDER_DISCONNECTED",
                error_message=dispatch_res.error_message
                or "Mất kết nối sau khi gửi yêu cầu. Hệ thống giữ nguyên phần token đã giữ để chờ đối soát.",
                partial_event_id=dispatch_res.event_id,
                partial_tokens=dispatch_res.partial_tokens,
                now=self.now(),
            )
            self._audit(
                user,
                "ai.operation.unknown",
                op["id"],
                reason=dispatch_res.error_code or "PROVIDER_DISCONNECTED",
                metadata={"partial_tokens": dispatch_res.partial_tokens},
            )
            return updated

        # Completed cleanly -> record optional cumulative steps, then settle final usage atomically.
        if dispatch_res.cumulative_steps:
            for seq, cum_val in enumerate(dispatch_res.cumulative_steps, start=1):
                self.repo.record_usage_event_and_settle(
                    user.id,
                    op["id"],
                    attempt["id"],
                    event_id=f"evt_{attempt['id']}_cum_{seq}",
                    reported_tokens=cum_val,
                    is_cumulative=True,
                    sequence_no=seq,
                    is_final=False,
                    now=self.now(),
                )
            updated = self.repo.record_usage_event_and_settle(
                user.id,
                op["id"],
                attempt["id"],
                event_id=dispatch_res.event_id or f"evt_{attempt['id']}_final",
                reported_tokens=dispatch_res.actual_tokens,
                is_cumulative=True,
                sequence_no=len(dispatch_res.cumulative_steps) + 1,
                is_final=True,
                result_text=dispatch_res.output_text,
                now=self.now(),
            )
        else:
            updated = self.repo.record_usage_event_and_settle(
                user.id,
                op["id"],
                attempt["id"],
                event_id=dispatch_res.event_id or f"evt_{attempt['id']}_final",
                reported_tokens=dispatch_res.actual_tokens,
                is_cumulative=False,
                sequence_no=1,
                is_final=True,
                result_text=dispatch_res.output_text,
                now=self.now(),
            )

        self._audit(
            user,
            "ai.operation.settled",
            op["id"],
            metadata={
                "actual_tokens": updated["actual_tokens"],
                "plan_charged_tokens": updated["plan_charged_tokens"],
                "subsidized_tokens": updated["subsidized_tokens"],
                "released_tokens": updated["released_tokens"],
            },
        )
        return updated

    def reconcile_usage_event(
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
        now: int | None = None,
    ) -> dict[str, Any]:
        """Server-side reconciliation hook for late / duplicate / out-of-order usage callbacks."""
        with self.db.connect() as conn:
            durable = conn.execute('SELECT 1 FROM translation_jobs WHERE owner_id=%s AND operation_id=%s',
                                   (owner_id,operation_id)).fetchone()
        if durable:
            raise LedgerError(409,'BATCH_RECONCILIATION_REQUIRED',
                              'Đối soát yêu cầu dịch qua checkpoint batch để tránh chốt sớm toàn tệp.')
        return self.repo.record_usage_event_and_settle(
            owner_id,
            operation_id,
            attempt_id,
            event_id=event_id,
            reported_tokens=reported_tokens,
            is_cumulative=is_cumulative,
            sequence_no=sequence_no,
            is_final=is_final,
            result_text=result_text,
            now=self.now() if now is None else now,
        )

    def cancel_operation(self, user: Any, operation_id: str) -> dict[str, Any]:
        # Whole-document jobs own multi-batch settlement. Legacy UI/history cancel
        # must use the same durable control boundary rather than release the parent early.
        with self.db.connect() as conn:
            durable = conn.execute('SELECT id FROM translation_jobs WHERE owner_id=%s AND operation_id=%s',
                                   (user.id,operation_id)).fetchone()
        if durable:
            from backend.translation.service import TranslationService
            TranslationService(self.db,self.settings,self).control(user,durable['id'],'cancel')
            return self.repo.get_operation(user.id,operation_id)
        try:
            updated = self.repo.cancel_operation(user.id, operation_id, now=self.now())
        except LedgerError as exc:
            raise HTTPException(
                exc.status_code, detail={"code": exc.code, "message": exc.message}
            ) from None
        self._audit(
            user,
            "ai.operation.cancelled",
            operation_id,
            metadata={"status": updated["status"], "termination_reason": updated.get("termination_reason")},
        )
        return updated
