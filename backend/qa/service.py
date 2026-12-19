"""One idempotent intent, one gateway dispatch, one private projection."""

from typing import Any
from uuid import uuid4

import psycopg
from fastapi import HTTPException
from psycopg.types.json import Jsonb

from backend.ai.policy import normalize_model_id, plan_spec, resolve_model_spec
from backend.ai.repository import LedgerError, available
from backend.ai.responses import Outcome
from backend.ingestion.accounting import current_billing_period
from backend.retrieval.keywords import Hit
from backend.retrieval.service import Retrieval
from backend.translation.profiles import resolve_context
from backend.vision.service import budget

from .evidence import authorize, collect, digest, error, load, location
from .proof import MISSING, prove, validate
from .provider import OUTPUT, REVISION, Provider, payload
from .schemas import Claim, Question, Selection


def previous(c: Any, user: str, key: str, fp: str) -> str | None:
    row = c.execute(
        "SELECT id,fingerprint FROM qa_answers WHERE owner_id=%s AND request_key=%s", (user, key)
    ).fetchone()
    if row:
        if row["fingerprint"] != fp:
            raise error("IDEMPOTENCY_CONFLICT")
        return str(row["id"])
    if c.execute(
        """SELECT 1 FROM ai_operations WHERE owner_id=%s AND idempotency_key=%s
                     UNION ALL SELECT 1 FROM vision_keys WHERE owner_id=%s AND request_key=%s""",
        (user, key, user, key),
    ).fetchone():
        raise error("IDEMPOTENCY_CONFLICT")
    return None


class Questions:
    def __init__(self, gateway: Any, search: Retrieval) -> None:
        self.gateway, self.search = gateway, search
        self.db, self.repo, self.now = gateway.db, gateway.repo, gateway.now
        self.settings = gateway.settings
        self.provider = Provider(self.db, self.settings)
        self.max_online_requests: int | None = None

    def snapshot(self, c: Any, ctx: Any, answer: str) -> tuple[Hit, dict[str, Hit]]:
        row = c.execute(
            "SELECT * FROM qa_answers WHERE id=%s AND owner_id=%s", (answer, ctx.user.id)
        ).fetchone()
        if not row:
            raise error("RESOURCE_NOT_FOUND", 404)
        version = row["document_version_id"]
        source = authorize(self.search, c, ctx, version, row["config"]["page"])
        refs = c.execute("SELECT * FROM qa_evidence WHERE answer_id=%s ORDER BY rank", (answer,)).fetchall()
        if source["content_hash"] != row["revision"] or len(refs) != row["config"]["count"]:
            raise error("SOURCE_CHANGED")
        hits = load(
            c,
            version,
            [Selection(block_id=r["block_id"], source_sentence_id=r["source_sentence_id"]) for r in refs],
        )
        evidence = {}
        for ref, hit in zip(refs, hits, strict=True):
            hit["rank"] = ref["rank"]
            if ref["digest"] != digest(hit):
                raise error("SOURCE_CHANGED")
            evidence[ref["id"]] = hit
        return dict(row), evidence

    def check_model(self, c: Any, ctx: Any, model: str) -> str:
        user, _ = self.repo._plan(c, ctx.user, self.now())
        bucket = resolve_model_spec(model).sub_bucket
        if bucket and not getattr(plan_spec(user.plan_code), bucket):
            raise error("MODEL_NOT_IN_PLAN", 403)
        return self.provider.model(model, c)

    def ask(self, ctx: Any, q: Question, key: str) -> Hit:
        uid, version = ctx.user.id, q.document_version_id
        q.model = normalize_model_id(q.model)
        context = resolve_context(q.context)
        q.context = context["requested_context"]
        fp = digest(["qa", q.model_dump()])
        with self.db.connect() as c:
            old = previous(c, uid, key, fp)
            if not old:
                authorize(self.search, c, ctx, version, q.page_number)
                model = self.check_model(c, ctx, q.model)
        if old:
            return self.read(ctx, old, True)
        source, evidence, warnings = collect(self.search, ctx, q)
        proof, reason = prove(q.prompt, evidence)
        if "context_too_large" in warnings:
            reason = "Phạm vi quá dài. Hãy chọn ít đoạn hơn."
        if "no_search_terms" in warnings:
            reason = "Hãy nhập câu hỏi có từ khóa để tìm nguồn."
        candidates = len(evidence)
        if proof:
            # Keep the complete supporting units. Do not transmit unrelated hits.
            evidence = {key: evidence[key] for key in proof.evidence_ids}
        body = payload(q.prompt, context["effective_context"], evidence, proof, model) if proof else b""
        now = self.now()
        period = current_billing_period(now)
        mock = self.settings.ai_provider_mode == "mock"
        config = dict(
            context=context,
            model=model,
            mock=mock,
            scope=q.scope,
            page=q.page_number,
            revision=REVISION,
            mode="selection" if q.selection else "D",
            warnings=warnings,
            count=len(evidence),
            candidates=candidates,
            selection_reason="verified_support" if proof else "insufficient_context",
        )
        answer = uuid4().hex
        operation = None
        with self.db.transaction() as c:
            c.execute("SELECT id FROM users WHERE id=%s FOR NO KEY UPDATE", (uid,))
            old = previous(c, uid, key, fp)
            if not old:
                current = authorize(self.search, c, ctx, version, q.page_number)
                if current != source:
                    raise error("SOURCE_CHANGED")
                if self.check_model(c, ctx, q.model) != model:
                    raise error("PROVIDER_CONFIGURATION_CHANGED", 503)
                before = available(self.repo.ensure_user_buckets_in_tx(c, ctx.user, period, now)["total"])
                if proof:
                    hold = max(self.settings.ai_default_qa_hold, len(body) + OUTPUT + 256)
                    if not mock:
                        budget(c, self.settings.ai_online_budget_tokens, hold)
                        # The budget advisory lock also serializes the optional demo ceiling.
                        if (
                            self.max_online_requests is not None
                            and c.execute(
                                "SELECT count(*) FROM qa_meter m JOIN ai_operations o ON o.id=m.operation_id WHERE o.is_simulated=0"
                            ).fetchone()[0]
                            >= self.max_online_requests
                        ):
                            raise error("DEMO_LIMIT", 429)
                    op, reused = self.repo.reserve_operation(
                        ctx.user,
                        idempotency_key=key,
                        operation_type="qa",
                        request_fingerprint=fp,
                        model_id=q.model,
                        document_id=source["document_id"],
                        document_version_id=version,
                        scope=q.scope,
                        estimated_tokens=hold,
                        now=now,
                        conn=c,
                    )
                    if reused:
                        raise error("IDEMPOTENCY_CONFLICT")
                    operation = op["id"]
                    c.execute(
                        "UPDATE ai_operations SET is_simulated=%s WHERE id=%s",
                        (int(mock), operation),
                    )
                    c.execute("INSERT INTO qa_meter(operation_id,model) VALUES (%s,%s)", (operation, model))
                c.execute(
                    """INSERT INTO qa_answers
                    (id,owner_id,request_key,fingerprint,document_version_id,revision,config,operation_id,
                     billing_period,available_before,available_after,state,reason,created_at)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (
                        answer,
                        uid,
                        key,
                        fp,
                        version,
                        source["content_hash"],
                        Jsonb(config),
                        operation,
                        period,
                        before,
                        None if proof else before,
                        "pending" if proof else "insufficient_evidence",
                        None if proof else reason,
                        now,
                    ),
                )
                if evidence:
                    c.cursor().executemany(
                        """INSERT INTO qa_evidence
                         (answer_id,document_version_id,id,rank,block_id,source_sentence_id,digest)
                         VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                        [
                            (
                                answer,
                                version,
                                k,
                                h["rank"],
                                location(h).block_id,
                                location(h).source_sentence_id,
                                digest(h),
                            )
                            for k, h in evidence.items()
                        ],
                    )
        if old:
            return self.read(ctx, old, True)
        if operation and proof:
            self.dispatch(ctx, answer, operation, body, proof)
        return self.read(ctx, answer)

    def dispatch(self, ctx: Any, answer: str, operation: str, body: bytes, proof: Claim) -> None:
        uid = ctx.user.id
        try:
            with self.db.transaction() as c:
                op = self.repo._operation(c, uid, operation)
                if op["status"] != "held":
                    return
                row, _ = self.snapshot(c, ctx, answer)
                model = self.check_model(c, ctx, op["model_id"])
                if model != row["config"]["model"] or self.now() - op["created_at"] >= 120:
                    raise error("PROVIDER_CONFIGURATION_CHANGED", 503)
                if not op["is_simulated"]:
                    budget(c, self.settings.ai_online_budget_tokens, 0)
                attempt = self.repo.mark_dispatched(uid, operation, self.now(), conn=c)["id"]
        except Exception:
            self.abandon(uid, operation)
            raise
        try:
            # Check again after committing the attempt. A revocation at that
            # boundary is a proven unsent request, not a network timeout.
            with self.db.connect() as c:
                self.snapshot(c, ctx, answer)
                if self.check_model(c, ctx, op["model_id"]) != model:
                    raise error("PROVIDER_CONFIGURATION_CHANGED", 503)
        except (HTTPException, LedgerError):
            self.repo.release_operation(
                uid, operation, reason="qa_not_sent", allow_from_dispatched_zero_usage=True, now=self.now()
            )
            raise
        try:
            result = self.gateway.answer_question(self.provider, body, attempt)
        except Exception:
            result = Outcome(None)
        state, claims = validate(result.output, proof) if result.usage else ("provider_error", [])
        try:
            self.finish(uid, operation, attempt, result, state, claims)
        except psycopg.Error:
            # Retry the checkpoint only. A lost commit ACK may already be settled.
            self.finish(uid, operation, attempt, result, state, claims)

    def abandon(self, uid: str, operation: str) -> None:
        with self.db.transaction() as c:
            op = self.repo._operation(c, uid, operation)
            if op["status"] == "held":
                self.repo._release(c, op, "qa_not_sent", False, self.now())

    def finish(
        self,
        uid: str,
        operation: str,
        attempt: str,
        result: Outcome,
        state: str = "provider_error",
        claims: list[Hit] | None = None,
    ) -> None:
        """Server-only late usage without a validated proof never restores content."""
        now = self.now()
        with self.db.transaction() as c:
            op = self.repo._operation(c, uid, operation)
            meter = c.execute("SELECT 1 FROM qa_meter WHERE operation_id=%s", (operation,)).fetchone()
            if not meter or not op["attempts"] or op["attempts"][0]["id"] != attempt:
                raise error("RESOURCE_NOT_FOUND", 404)
            if op["status"] not in ("dispatched", "unknown"):
                return
            use = result.usage
            if not use:
                if result.rejected and op["status"] == "dispatched":
                    self.repo._release(c, op, "qa_rejected", True, now)
                else:
                    c.execute(
                        "UPDATE ai_operations SET status='unknown',updated_at=%s WHERE id=%s",
                        (now, operation),
                    )
                    c.execute("UPDATE ai_attempts SET status='unknown' WHERE id=%s", (attempt,))
                return
            self.repo._record(
                c, op, attempt, "qa_" + attempt, use.input + use.output, False, 1, True, None, None, now
            )
            c.execute(
                "UPDATE ai_operations SET provider_input_tokens=%s,provider_output_tokens=%s WHERE id=%s",
                (use.input, use.output, operation),
            )
            c.execute("UPDATE qa_meter SET cached_tokens=%s WHERE operation_id=%s", (use.cached, operation))
            after = available(self.repo._buckets(c, uid, op["billing_period"])["total"])
            if op["cancel_requested_at"]:
                state, claims = "cancelled", []
            c.execute(
                """UPDATE qa_answers SET state=%s,claims=%s,available_after=%s,reason=%s
                         WHERE operation_id=%s""",
                (
                    state,
                    Jsonb(claims or []),
                    after,
                    MISSING if state == "insufficient_evidence" else None,
                    operation,
                ),
            )

    def recover(self) -> None:
        with self.db.connect() as c:
            rows = c.execute(
                """SELECT o.owner_id,o.id,a.id FROM ai_operations o JOIN qa_meter qm ON qm.operation_id=o.id
                LEFT JOIN ai_attempts a ON a.operation_id=o.id WHERE
                ((o.status='held' AND o.created_at<=%s) OR (o.status='dispatched' AND o.updated_at<=%s))""",
                (self.now() - 120, self.now() - 180),
            ).fetchall()
        for uid, operation, attempt in rows:
            if attempt:
                self.finish(uid, operation, attempt, Outcome(None))
            else:
                self.abandon(uid, operation)

    def read(self, ctx: Any, answer: str, reused: bool = False, citation: str | None = None) -> Hit:
        with self.db.connect() as c:
            row, evidence = self.snapshot(c, ctx, answer)
            op_id = row["operation_id"]
            op = (
                dict(
                    c.execute(
                        "SELECT * FROM ai_operations WHERE id=%s AND owner_id=%s", (op_id, ctx.user.id)
                    ).fetchone()
                )
                if op_id
                else {}
            )
            ids = list(dict.fromkeys(k for claim in row["claims"] for k in claim["citation_ids"]))
            citations = []
            for k in ids:
                hit = evidence.get(k)
                if not hit:
                    raise error("SOURCE_CHANGED")
                page = hit["page_number"]
                label = f"Trang {page}"
                if len(hit["spans"]) > 1:
                    label += " · " + hit["excerpt"].split(" | ")[0][:60]
                citations.append(
                    dict(id=k, document_version_id=row["document_version_id"], page_number=page, label=label)
                )
            authorize(self.search, c, ctx, row["document_version_id"])
            if citation is not None:
                for item in citations:
                    if item["id"] == citation:
                        return {**evidence[citation], **item}
                raise error("RESOURCE_NOT_FOUND", 404)
        status = op.get("status", "no_charge")
        pending = status in ("held", "dispatched", "unknown")
        hold = op.get("held_total_tokens", 0)
        return dict(
            answer_id=answer,
            operation_id=op_id,
            answer_status=row["state"],
            billing_status=status,
            is_simulated=row["config"]["mock"],
            reused=reused,
            reason=row["reason"],
            claims=row["claims"],
            citations=citations,
            warnings=row["config"]["warnings"],
            usage=dict(
                billing_period=row["billing_period"],
                available_before=row["available_before"],
                reserved_tokens=hold,
                held_tokens=hold if pending else 0,
                provider_tokens=None if pending else op.get("provider_reported_tokens", 0),
                plan_charged_tokens=None if pending else op.get("plan_charged_tokens", 0),
                released_tokens=None if pending else op.get("released_tokens", 0),
                available_after=row["available_after"],
            ),
        )
