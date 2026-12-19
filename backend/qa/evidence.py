"""Resolve complete source units in one batch, preserving the Reader's geometry."""

import hashlib
import json
import secrets
from typing import Any

from fastapi import HTTPException

from backend.retrieval import queries
from backend.retrieval.keywords import Hit
from backend.retrieval.schemas import Scope, Search
from backend.retrieval.service import Retrieval, rank
from backend.translation.sentences import valid_rect

from .proof import overview
from .schemas import Question, Selection

BATCH = (
    """WITH candidates AS (SELECT unnest(%(blocks)s::text[]) AS id,
           NULL::text AS aligned,1 AS score)"""
    + queries.LOAD
)


def error(code: str, status: int = 409) -> HTTPException:
    return HTTPException(
        status,
        detail={
            "code": code,
            "message": {
                "DEMO_LIMIT": "Đã hết số lượt demo được duyệt.",
                "DEMO_MARKET_DAYS_ONLY": "Demo Luna chỉ mở cho Market Days của Võ Lan.",
                "INDEX_NOT_READY": "Tài liệu chưa sẵn sàng.",
                "NEEDS_OCR": "Trang này chưa có văn bản được duyệt.",
                "SOURCE_CHANGED": "Nguồn đã thay đổi. Vui lòng chọn lại.",
                "INVALID_SELECTION": "Lựa chọn không thuộc phiên bản này.",
                "IDEMPOTENCY_CONFLICT": "Khóa đã dùng cho yêu cầu khác.",
                "RESOURCE_NOT_FOUND": "Không tìm thấy câu trả lời.",
            }.get(code, "Không thể thực hiện yêu cầu."),
        },
    )


def digest(data: Any) -> str:
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def scope(version: str) -> Scope:
    return Scope(type="document_versions", ids=[version])


def authorize(search: Retrieval, c: Any, ctx: Any, version: str, page: int | None = None) -> Hit:
    ready, warnings = search.access(ctx, scope(version), conn=c)
    if not ready:
        raise error("INDEX_NOT_READY")
    v = dict(
        c.execute(
            "SELECT document_id,content_hash,page_count FROM document_versions WHERE id=%s", (version,)
        ).fetchone()
    )
    if page and page > v["page_count"]:
        raise error("INVALID_SELECTION", 422)
    if (
        "needs_ocr" in warnings
        and not c.execute(
            """SELECT 1 FROM document_pages WHERE document_version_id=%s AND extraction_status='extracted'
           AND (%s::int IS NULL OR page_number=%s) LIMIT 1""",
            (version, page, page),
        ).fetchone()
    ):
        raise error("NEEDS_OCR")
    return v


def location(hit: Hit) -> Selection:
    span = hit["spans"][0]
    return Selection(block_id=span["block_id"], source_sentence_id=span["source_sentence_id"])


def load(c: Any, version: str, refs: list[Selection], *, selected: bool = False) -> list[Hit]:
    if not refs:
        return []
    rows = {
        r["id"]: r
        for r in c.execute(BATCH, dict(versions=[version], blocks=list({x.block_id for x in refs})))
    }
    positions = {(ref.block_id, ref.source_sentence_id) for ref in refs}
    result = []
    covered: set[str] = set()
    for order, ref in enumerate(refs, 1):
        row = rows.get(ref.block_id)
        if row:
            for hit in rank([row], [], "A" if ref.source_sentence_id else "C", full=True):
                if ref.source_sentence_id and ref != location(hit):
                    continue
                spans = hit["spans"]
                if (
                    selected
                    and row["row_links"]
                    and not all(
                        (s["block_id"], s["source_sentence_id"]) in positions
                        or (s["block_id"], None) in positions
                        for s in spans
                    )
                ):
                    # A single label never authorizes expansion to the rest of the row.
                    break
                if any(not s["rects"] or not all(valid_rect(box) for box in s["rects"]) for s in spans):
                    raise error("SOURCE_CHANGED")
                del hit["order"]
                hit.update(rank=order, matched_language="en")
                result.append(hit)
                if row["row_links"]:
                    covered.update(s["block_id"] for s in spans[1:])
                break
            else:
                raise error("INVALID_SELECTION", 422) if selected else error("SOURCE_CHANGED")
        else:
            raise error("INVALID_SELECTION", 422) if selected else error("SOURCE_CHANGED")
    if selected:
        return [h for h in result if location(h).block_id not in covered]
    return result


def collect(search: Retrieval, ctx: Any, q: Question) -> tuple[Hit, dict[str, Hit], list[str]]:
    version = q.document_version_id
    warnings = []
    refs = q.selection
    broad = overview(q.prompt) is not None and not refs
    if not refs and not broad:
        found = search.search(
            ctx,
            Search(query=q.prompt, scope=scope(version), context=q.context, top_k=20),
            mode="D",
            page=q.page_number,
        )
        refs = [location(hit) for hit in found["results"]]
        warnings = found["warnings"]
    with search.db.connect() as c:
        v = authorize(search, c, ctx, version, q.page_number)
        if broad:
            # Generic summary prompts have no topical search terms. Read a bounded
            # set in document order, preserving the same page/permission boundary.
            rows = c.execute(
                """SELECT id FROM document_blocks WHERE document_version_id=%s
                   AND (%s::int IS NULL OR page_number=%s) AND block_type NOT IN ('table_number','heading')
                   ORDER BY page_number,block_index LIMIT 21""",
                (version, q.page_number, q.page_number),
            ).fetchall()
            if len(rows) > 20:
                return v, {}, ["context_too_large"]
            refs = [Selection(block_id=r[0]) for r in rows]
        hits = load(c, version, refs, selected=bool(q.selection))
    evidence: dict[str, Hit] = {}
    size = 0
    nonce = secrets.token_hex(6)
    for hit in hits:
        text = hit["excerpt"].strip()
        if q.page_number and hit["page_number"] != q.page_number:
            raise error("SOURCE_CHANGED")
        if not text or not any(ch.isalpha() for ch in text):
            continue
        size += len(text.encode())
        if size > 6000 or len(text) > 800:
            # Never truncate the last fact, drop a qualifier or split a table.
            return v, {}, [*warnings, "context_too_large"]
        evidence[f"E{len(evidence) + 1}_{nonce}"] = hit
    return v, evidence, warnings
