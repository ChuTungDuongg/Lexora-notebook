"""Single-region consent, atomic reservation and fenced settlement."""

import hashlib
import hmac
import json
import threading
import time
from typing import Any

import pymupdf as pdf
from fastapi import HTTPException
from psycopg.types.json import Jsonb

from backend.ingestion.extraction import DesktopPdfExtractionAdapter

from .pages import Row, digest, proposals, render
from .provider import PROMPT, Outcome, VisionProvider, estimate, parse

RENDER = threading.BoundedSemaphore(1)
ACTIVE = "state NOT IN ('failed','cancelled')"
SCOPE = """SELECT v.* FROM document_versions v JOIN documents d ON v.document_id=d.id
 JOIN notebooks n ON n.id=d.notebook_id JOIN users u ON u.id=v.owner_id
 JOIN sessions s ON s.user_id=u.id WHERE v.id=%s AND u.id=%s AND s.id=%s
 AND s.permission_version=u.permission_version AND u.status='active' AND u.role='user'
 AND s.revoked_at IS NULL AND s.expires_at>extract(epoch from statement_timestamp())
 AND n.status='active' AND d.status='ready' AND v.status='ready'"""
JOB = """SELECT j.*,o.status AS billing,o.cancel_requested_at,o.is_simulated,o.held_total_tokens,
 o.provider_reported_tokens,o.plan_charged_tokens,o.released_tokens,o.operation_type
 FROM vision_jobs j JOIN ai_operations o ON o.id=j.operation_id WHERE j.operation_id=%s"""


def error(code: str, status: int = 409) -> HTTPException:
    return HTTPException(
        status,
        detail=dict(
            code=code,
            message={
                "ESTIMATE_RECONFIRMATION_REQUIRED": "Cần xác nhận lại dự toán.",
                "RESOURCE_NOT_FOUND": "Không tìm thấy nguồn.",
                "ACCESS_REVOKED": "Phiên hoặc quyền đọc đã thay đổi.",
                "IDEMPOTENCY_CONFLICT": "Khóa đã dùng cho thao tác khác.",
            }.get(code, "Không thể nhận dạng vùng này. Bạn vẫn có thể đọc bản gốc."),
        ),
    )


def budget(conn: Any, cap: int, extra: int) -> None:
    conn.execute("SELECT pg_advisory_xact_lock(703,1)")
    committed = conn.execute("""SELECT COALESCE(sum(CASE WHEN status IN ('settled','released')
        THEN provider_reported_tokens ELSE greatest(estimated_tokens,provider_reported_tokens) END),0)
        FROM ai_operations WHERE is_simulated=0""").fetchone()[0]
    if committed + extra > cap:
        raise error("PROVIDER_BUDGET_EXCEEDED", 429)


class Vision:
    def __init__(self, gateway: Any, storage: Any) -> None:
        self.gateway, self.storage = gateway, storage
        self.db, self.repo, self.settings = gateway.db, gateway.repo, gateway.settings
        self.provider = VisionProvider(self.db, self.settings)
        self.now = gateway.now

    @property
    def mock(self) -> bool:
        return bool(self.settings.ai_provider_mode == "mock")

    @property
    def model(self) -> str:
        return "mock-vision" if self.mock else str(self.settings.ai_luna_model_id)

    def authorize(self, c: Any, ctx: Any, v: str) -> Row:
        row = c.execute(SCOPE, (v, ctx.user.id, ctx.session.id)).fetchone()
        if not row:
            raise error("ACCESS_REVOKED", 403)
        return dict(row)

    def cache_key(self, version: Row, region: Row) -> str:
        return digest(
            version["owner_id"], version["id"], version["content_hash"], region, self.model, PROMPT, self.mock
        )

    def regions(
        self, ctx: Any, v: str, start: int = 1, *, region_id: str = "", pixels: bool = False
    ) -> tuple[Row, list[Row], bytes]:
        with self.db.connect() as c:
            version = self.authorize(c, ctx, v)
        if region_id:
            start = int(region_id.split("-")[0])
        if not 1 <= start <= version["page_count"]:
            raise error("INVALID_REGION", 422)
        adapter = DesktopPdfExtractionAdapter()
        regions = []
        image = b""
        with RENDER, adapter.prepare_workspace(self.storage, version["storage_key"], "vision") as root:
            path = root / "source.pdf"
            with path.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != version["content_hash"]:
                    raise error("SOURCE_CHANGED")
            with pdf.open(path) as doc:
                for i in range(start, min(len(doc), start + (0 if region_id else 9)) + 1):
                    page = doc[i - 1]
                    for r in proposals(page, self.settings.vision_image_fraction, figures=True):
                        r["region_id"] = str(i) + "-" + r["region_id"][:48]
                        if region_id and r["region_id"] != region_id:
                            continue
                        regions.append(r)
                        if pixels and region_id:
                            image = render(page, r)
        if region_id and len(regions) != 1:
            raise error("INVALID_REGION", 422)
        return version, regions, image

    def status(self, ctx: Any, v: str, start: int = 1) -> Row:
        version, regions, _ = self.regions(ctx, v, start)
        with self.db.connect() as c:
            self.authorize(c, ctx, v)
            reason = self.provider.blocked(c)
            keys = [self.cache_key(version, r) for r in regions]
            jobs = {
                j["cache_key"]: j
                for j in c.execute(
                    "SELECT cache_key,operation_id,state FROM vision_jobs WHERE cache_key=ANY(%s) AND "
                    + ACTIVE,
                    (keys,),
                )
            }
        for key, region in zip(keys, regions, strict=True):
            job = jobs.get(key)
            region.update(
                job_id=job["operation_id"] if job else None,
                status=job["state"] if job else "available",
                cached=bool(job and job["state"] in ("completed", "needs_review")),
            )
        return dict(
            document_version_id=v,
            page_count=version["page_count"],
            regions=regions,
            is_simulated=self.mock,
            available=not reason,
            unavailable_reason=reason,
            next_page=start + 10 if start + 10 <= version["page_count"] else None,
        )

    def quote(self, c: Any, version: Row, r: Row, expires: int) -> Row:
        cache = self.cache_key(version, r)
        job = c.execute(
            "SELECT operation_id,state FROM vision_jobs WHERE cache_key=%s AND " + ACTIVE, (cache,)
        ).fetchone()
        reason = self.provider.blocked(c)
        total = (
            0
            if job
            else None
            if reason
            else estimate(self.model, r, 1 if self.mock else self.settings.vision_patch_multiplier)
        )
        if total and total > self.settings.vision_max_tokens:
            reason = "VISION_LIMIT"
        fp = digest(
            cache, expires, total, self.settings.ai_online_budget_tokens, self.settings.vision_max_tokens
        )
        signature = hmac.digest(self.settings.session_secret.encode(), fp.encode(), "sha256").hex()
        return dict(
            region_id=r["region_id"],
            estimate_id=f"{expires}.{signature}",
            expires_at=expires,
            model=self.model,
            estimated_tokens=total,
            estimated_cost=None,
            available=bool(job or not reason),
            unavailable_reason=None if job else reason,
            cached=bool(job),
            job_id=job["operation_id"] if job else None,
            is_simulated=self.mock,
            external_processing=not self.mock and not job,
        )

    def estimate(self, ctx: Any, v: str, rid: str) -> Row:
        version, regions, _ = self.regions(ctx, v, region_id=rid)
        with self.db.connect() as c:
            self.authorize(c, ctx, v)
            return self.quote(c, version, regions[0], self.now() + 600)

    def create(self, ctx: Any, v: str, rid: str, token: str, key: str) -> Row:
        uid = ctx.user.id
        fp = digest("vision", v, rid)
        with self.db.connect() as c:
            self.authorize(c, ctx, v)
            previous = c.execute(
                "SELECT * FROM vision_keys WHERE owner_id=%s AND request_key=%s", (uid, key)
            ).fetchone()
        if previous:
            if previous["fingerprint"] != fp:
                raise error("IDEMPOTENCY_CONFLICT")
            return self.read(ctx, previous["job_id"], cached=previous["cache_hit"])
        version, regions, _ = self.regions(ctx, v, region_id=rid)
        r = regions[0]
        cache = self.cache_key(version, r)
        expires = int(token.split(".")[0])
        with self.db.transaction() as c:
            c.execute("SELECT id FROM users WHERE id=%s FOR NO KEY UPDATE", (uid,))
            current = self.authorize(c, ctx, v)
            if current["content_hash"] != version["content_hash"]:
                raise error("SOURCE_CHANGED")
            previous = c.execute(
                "SELECT * FROM vision_keys WHERE owner_id=%s AND request_key=%s", (uid, key)
            ).fetchone()
            if previous and previous["fingerprint"] != fp:
                raise error("IDEMPOTENCY_CONFLICT")
            if (
                not previous
                and c.execute(
                    "SELECT 1 FROM ai_operations WHERE owner_id=%s AND idempotency_key=%s "
                    "UNION ALL SELECT 1 FROM qa_answers WHERE owner_id=%s AND request_key=%s", (uid, key, uid, key)
                ).fetchone()
            ):
                raise error("IDEMPOTENCY_CONFLICT")
            quote = self.quote(c, version, r, expires)
            job_id = previous["job_id"] if previous else quote["job_id"]
            reuse = bool(job_id)
            if not reuse:
                if not quote["available"]:
                    raise error(quote["unavailable_reason"], 503)
                if expires <= self.now() or not hmac.compare_digest(quote["estimate_id"], token):
                    raise error("ESTIMATE_RECONFIRMATION_REQUIRED")
                total = quote["estimated_tokens"]
                if not self.mock:
                    budget(c, self.settings.ai_online_budget_tokens, total)
                op, reused = self.repo.reserve_operation(
                    ctx.user,
                    idempotency_key=key,
                    operation_type=r["purpose"],
                    request_fingerprint=fp,
                    model_id="lexora_ai",
                    document_id=version["document_id"],
                    document_version_id=v,
                    scope="region",
                    estimated_tokens=total,
                    now=self.now(),
                    conn=c,
                )
                if reused:
                    raise error("IDEMPOTENCY_CONFLICT")
                job_id = op["id"]
                c.execute("UPDATE ai_operations SET is_simulated=%s WHERE id=%s", (int(self.mock), job_id))
                c.execute(
                    """INSERT INTO vision_jobs(operation_id,owner_id,document_version_id,region_id,cache_key,
                    page_number,region,provider_model,prompt_revision,state,lease_until)
                    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,'held',%s)""",
                    (
                        job_id,
                        uid,
                        v,
                        rid,
                        cache,
                        r["page_number"],
                        Jsonb(r),
                        self.model,
                        PROMPT,
                        self.now() + 120,
                    ),
                )
            if not previous:
                c.execute(
                    "INSERT INTO vision_keys VALUES(%s,%s,%s,%s,%s,%s)",
                    (uid, key, fp, job_id, reuse, self.now()),
                )
        if not reuse:
            self.dispatch(ctx, v, rid, job_id)
        return self.read(ctx, job_id, cached=reuse)

    def dispatch(self, ctx: Any, v: str, rid: str, job_id: str) -> None:
        try:
            version, regions, image = self.regions(ctx, v, region_id=rid, pixels=True)
            with self.db.transaction() as c:
                job = dict(c.execute(JOB + " FOR UPDATE OF j,o", (job_id,)).fetchone())
                if job["billing"] != "held":
                    return
                self.authorize(c, ctx, v)
                if (
                    self.provider.blocked(c)
                    or job["cache_key"] != self.cache_key(version, regions[0])
                    or job["lease_until"] <= self.now()
                ):
                    raise error("VISION_UNAVAILABLE", 503)
                if not self.mock:
                    budget(c, self.settings.ai_online_budget_tokens, 0)
                attempt = self.repo.mark_dispatched(ctx.user.id, job_id, self.now(), conn=c)
                job["attempt_id"] = attempt["id"]
                c.execute(
                    "UPDATE vision_jobs SET state='dispatched',attempt_id=%s,lease_until=%s WHERE operation_id=%s",
                    (attempt["id"], self.now() + 180, job_id),
                )
        except HTTPException:
            self.abandon(job_id)
            raise
        except Exception:
            self.abandon(job_id)
            raise error("VISION_NOT_SENT", 503) from None
        start = time.monotonic()
        try:
            outcome = self.gateway.vision_region(self.provider, job, image)
        except Exception:
            outcome = Outcome(None)
        self.finish(job_id, job["attempt_id"], outcome, int(1000 * (time.monotonic() - start)))

    def abandon(self, job_id: str) -> None:
        with self.db.transaction() as c:
            job = c.execute(JOB + " FOR UPDATE OF j,o", (job_id,)).fetchone()
            if job and job["billing"] == "held":
                op = self.repo._operation(c, job["owner_id"], job_id)
                self.repo._release(c, op, "vision_not_sent", False, self.now())
                c.execute("UPDATE vision_jobs SET state='cancelled' WHERE operation_id=%s", (job_id,))

    def finish(self, job_id: str, attempt: str, outcome: Outcome, elapsed: int = 0) -> None:
        # A late provider acknowledgement uses this same server-only checkpoint.
        now = self.now()
        with self.db.transaction() as c:
            job = c.execute(JOB + " FOR UPDATE OF j,o", (job_id,)).fetchone()
            if not job or job["attempt_id"] != attempt or job["billing"] not in ("dispatched", "unknown"):
                return
            op = self.repo._operation(c, job["owner_id"], job_id)
            usage = outcome.usage
            result = None
            if usage:
                self.repo._record(
                    c,
                    op,
                    attempt,
                    "vision_" + attempt,
                    usage.input + usage.output,
                    False,
                    1,
                    True,
                    None,
                    None,
                    now,
                )
                c.execute(
                    "UPDATE ai_operations SET provider_input_tokens=%s,provider_output_tokens=%s WHERE id=%s",
                    (usage.input, usage.output, job_id),
                )
                result = parse(job["region"], outcome.output)
                state = "needs_review" if result else "failed"
                if job["cancel_requested_at"]:
                    state, result = "cancelled", None
            elif outcome.rejected and job["billing"] == "dispatched":
                self.repo._release(c, op, "vision_rejected", True, now)
                state = "failed"
            else:
                state = "unknown"
                c.execute(
                    "UPDATE ai_operations SET status='unknown',updated_at=%s WHERE id=%s", (now, job_id)
                )
                c.execute("UPDATE ai_attempts SET status='unknown' WHERE id=%s", (attempt,))
            c.execute(
                """UPDATE vision_jobs SET state=%s,result=%s,cached_input_tokens=%s,image_tokens=%s,
                elapsed_ms=%s WHERE operation_id=%s""",
                (
                    state,
                    Jsonb(result) if result else None,
                    usage.cached if usage else None,
                    usage.image if usage else None,
                    elapsed,
                    job_id,
                ),
            )

    def recover(self) -> int:
        with self.db.connect() as c:
            stale = c.execute(
                """SELECT operation_id,attempt_id FROM vision_jobs
             WHERE state IN ('held','dispatched') AND lease_until<=%s""",
                (self.now(),),
            ).fetchall()
        for job_id, attempt in stale:
            if attempt:
                self.finish(job_id, attempt, Outcome(None))
            else:
                self.abandon(job_id)
        return len(stale)

    def read(self, ctx: Any, job_id: str, cached: bool = False) -> Row:
        with self.db.connect() as c:
            row = c.execute(JOB + " AND j.owner_id=%s", (job_id, ctx.user.id)).fetchone()
            if not row:
                raise error("RESOURCE_NOT_FOUND", 404)
            self.authorize(c, ctx, row["document_version_id"])
        settled = row["billing"] == "settled"
        pending = row["billing"] in ("held", "dispatched", "unknown")
        return dict(
            id=job_id,
            operation_id=job_id,
            document_version_id=row["document_version_id"],
            page_number=row["page_number"],
            crop_rect=row["region"]["crop_rect"],
            purpose=row["operation_type"],
            precision=row["region"]["precision"],
            is_simulated=bool(row["is_simulated"]),
            cached=cached,
            status=row["state"],
            held_tokens=row["held_total_tokens"] if pending else 0,
            provider_tokens=row["provider_reported_tokens"] if settled else None,
            plan_charged_tokens=row["plan_charged_tokens"] if not pending else None,
            released_tokens=row["released_tokens"],
            text=(row["result"] or {}).get("text"),
            description=(row["result"] or {}).get("description"),
        )

    def review(self, ctx: Any, job_id: str) -> Row:
        """Only an explicit owner review can promote a non-simulated transcript."""
        with self.db.transaction() as c:
            job = c.execute(JOB + " AND j.owner_id=%s FOR UPDATE OF j,o", (job_id, ctx.user.id)).fetchone()
            if not job:
                raise error("RESOURCE_NOT_FOUND", 404)
            v = job["document_version_id"]
            c.execute("SELECT id FROM users WHERE id=%s FOR NO KEY UPDATE", (ctx.user.id,))
            current = self.authorize(c, ctx, v)
            if (
                job["is_simulated"]
                or job["state"] != "needs_review"
                or not job["result"]
                or job["result"]["uncertain"]
                or self.cache_key(current, job["region"]) != job["cache_key"]
            ):
                raise error("REVIEW_REQUIRED")
            if c.execute(
                "SELECT 1 FROM translation_jobs WHERE document_version_id=%s AND status IN ('running','queued','paused','unknown','cancel_requested')",
                (v,),
            ).fetchone():
                raise error("TRANSLATION_SCOPE_BUSY")
            text = job["result"]["text"].strip()
            if job["operation_type"] == "table_extraction":
                rows = [r.split("\t") for r in text.splitlines()]
                if (
                    len(rows) < 2
                    or len(rows[0]) < 2
                    or any(len(r) != len(rows[0]) or not all(r) for r in rows)
                ):
                    raise error("INVALID_TABLE")
            p = c.execute(
                "SELECT * FROM document_pages WHERE document_version_id=%s AND page_number=%s FOR UPDATE",
                (v, job["page_number"]),
            ).fetchone()
            blocks = c.execute(
                "SELECT text,block_index FROM document_blocks WHERE page_id=%s", (p["id"],)
            ).fetchall()
            canonical = " ".join(text.casefold().split())
            if any(" ".join(b["text"].casefold().split()) == canonical for b in blocks):
                raise error("DUPLICATE_NATIVE")
            index = max((b["block_index"] for b in blocks), default=-1) + 1
            rect = job["region"]["crop_rect"]
            bbox = [v * d for v, d in zip(rect, [p["width"], p["height"]] * 2, strict=True)]
            bid = "block_" + job_id
            c.execute(
                """INSERT INTO document_blocks(id,owner_id,page_id,document_version_id,page_number,
                 block_index,text,bbox_json,normalized_bbox_json,block_type)
                 VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (
                    bid,
                    ctx.user.id,
                    p["id"],
                    v,
                    p["page_number"],
                    index,
                    text,
                    json.dumps(bbox),
                    json.dumps(rect),
                    "vision_" + job["region"]["precision"],
                ),
            )
            c.execute(
                "UPDATE document_pages SET block_count=block_count+1,extraction_status='extracted' WHERE id=%s",
                (p["id"],),
            )
            c.execute(
                "UPDATE vision_jobs SET state='completed',block_id=%s WHERE operation_id=%s", (bid, job_id)
            )
        return self.read(ctx, job_id)
