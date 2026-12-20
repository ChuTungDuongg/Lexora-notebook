"""Construct a bounded, scope-specific prompt without checkpointing its contents."""

import json
import re
from typing import Any

from backend.qa.evidence import authorize, digest, load, location, scope
from backend.qa.schemas import Selection
from backend.retrieval import queries
from backend.retrieval.keywords import fold
from backend.retrieval.schemas import Scope as SearchScope
from backend.retrieval.schemas import Search

from .content import annotation
from .grounded import comparable_fields
from .practice import aligned
from .schemas import Scope, Turn
from .store import Row, check_sources, fail, memory, new, one, save_source


def query(text: str) -> str:
    words = " ".join(text.split())
    if len(words) <= 500:
        return words
    # Keep both boundaries, quantities, units and negated clauses.
    important = re.findall(
        r"(?i)(?:\b(?:không|chưa|trừ|not|never|except)\b|[-+]?\d+[.,]?\d*)\s*\S+", words[140:-160]
    )
    return words[:140] + " " + " ".join(dict.fromkeys(important))[:198] + " " + words[-160:]


def catalog(search: Any, ctx: Any, s: Scope) -> tuple[list[str], Row]:
    result: Row = dict(
        total=0, ready=0, not_ready=0, failed=0, searched=0, matched=0, needs_ocr=0, warnings=[]
    )
    if s.type == "none":
        return [], result
    if s.document_version_id:
        with search.db.connect() as c:
            authorize(search, c, ctx, s.document_version_id, s.page_number)
        return [s.document_version_id], dict(result, total=1, ready=1)
    group = (
        SearchScope(type="library")
        if s.type in ("library", "owned_library")
        else SearchScope(type="notebook" if s.type == "notebook" else "document_versions", ids=s.ids)
    )
    # Derive coverage from exactly the same grant-filtered versions used by search.
    with search.db.connect() as c:
        ready, _ = search.access(ctx, group, conn=c)
        rows = c.execute(
            """SELECT a.id,a.ready,v.status='failed' OR d.status='failed'
             OR EXISTS (SELECT 1 FROM document_pages p WHERE p.document_version_id=v.id AND p.extraction_status='failed') failed
             FROM ("""
            + queries.ACCESS
            + """) a JOIN document_versions v ON a.id=v.id JOIN documents d ON d.id=v.document_id
             WHERE (NOT %(owned)s OR v.owner_id=%(uid)s) ORDER BY a.id""",
            dict(
                uid=ctx.user.id,
                sid=ctx.session.id,
                book=s.ids[0] if s.type == "notebook" else None,
                ids=s.ids if s.type == "document_versions" else None,
                owned=s.type == "owned_library",
            ),
        ).fetchall()
    versions = [r[0] for r in rows if r[1]]
    # Keep explicit document ordinals stable across turns, independent of random UUIDs.
    if s.type == "document_versions":
        versions = [v for v in s.ids if v in versions]
    if not set(versions) <= set(ready):
        raise fail("SOURCE_CHANGED", 409)
    failed = sum(bool(r[2]) for r in rows)
    result.update(
        total=len(rows), ready=len(versions), failed=failed, not_ready=len(rows) - len(versions) - failed
    )
    if len(rows) != len(versions):
        result["warnings"].append("index_not_ready")
    return versions, result


def expand_neighbours(c: Any, version: str, refs: list[Selection], page: int | None) -> list[Selection]:
    """Short matches such as section titles often introduce evidence in adjacent lines."""
    if not refs or len(refs) >= 6:
        return refs
    blocks = [ref.block_id for ref in refs]
    rows = c.execute(
        """SELECT b.id, min(abs(b.block_index-a.block_index)) AS distance, b.block_index
           FROM document_blocks a JOIN document_blocks b ON b.page_id=a.page_id
            AND b.document_version_id=a.document_version_id
           JOIN document_pages p ON p.id=b.page_id
           WHERE a.document_version_id=%s AND a.id=ANY(%s) AND NOT (b.id=ANY(%s))
            AND (%s::int IS NULL OR b.page_number=%s) AND p.extraction_status='extracted'
            AND abs(b.block_index-a.block_index)<=3
            AND b.block_type NOT IN ('heading','table_number') AND char_length(b.text) BETWEEN 4 AND 1000
           GROUP BY b.id,b.block_index ORDER BY distance,b.block_index,b.id LIMIT %s""",
        (version, blocks, blocks, page, page, 6 - len(refs)),
    ).fetchall()
    return [*refs, *(Selection(block_id=row[0]) for row in rows)]


def retrieve(search: Any, ctx: Any, turn: Turn) -> tuple[list[Row], Row]:
    s = turn.scope
    versions, coverage = catalog(search, ctx, s)
    units = []
    broad = bool(
        re.search(r"\b(?:summari[sz]e|summary|overview|tom tat|tong quan|y chinh)\b", fold(turn.text))
    )
    for version in versions:
        with search.db.connect() as c:
            ready, issues = search.access(ctx, scope(version), conn=c)
            if not ready:
                raise fail("SOURCE_CHANGED", 409)
            if "needs_ocr" in issues:
                coverage["needs_ocr"] += 1
                # Keep the single-document NEEDS_OCR response. In a collection an
                # unreadable scan must not hide usable evidence from other files.
                if (
                    not s.document_version_id
                    and not c.execute(
                        """SELECT 1 FROM document_pages WHERE document_version_id=%s
                       AND extraction_status='extracted' LIMIT 1""",
                        (version,),
                    ).fetchone()
                ):
                    coverage["searched"] += 1
                    coverage["ocr_only"] = coverage.get("ocr_only", 0) + 1
                    continue
        refs = s.selection
        # For a global overview there may be no lexical terms in common with the document.
        # Sample complete units across pages, still inside the authorized version and page.
        if not refs and broad:
            with search.db.connect() as c:
                authorize(search, c, ctx, version, s.page_number)
                rows = c.execute(
                    """SELECT id FROM (
                    SELECT b.id,b.page_number,row_number() OVER(PARTITION BY b.page_number ORDER BY b.block_index) n
                    FROM document_blocks b JOIN document_pages p ON p.id=b.page_id
                    WHERE b.document_version_id=%s AND p.extraction_status='extracted'
                    AND (%s::int IS NULL OR b.page_number=%s) AND b.block_type NOT IN ('heading','table_number')
                    AND char_length(b.text) BETWEEN 8 AND 1200) t ORDER BY n,page_number LIMIT 8""",
                    (version, s.page_number, s.page_number),
                ).fetchall()
                refs = [Selection(block_id=r[0]) for r in rows]
                coverage["sampled"] = True
        if not refs and turn.text:
            result = search.search(
                ctx, Search(query=query(turn.text), scope=scope(version), top_k=8), page=s.page_number
            )
            refs = [location(hit) for hit in result["results"]]
            if not refs and s.type in ("document", "document_versions", "page"):
                # A short explicitly selected paper can be read even when the question
                # is in a different language. Never sample the user's library implicitly.
                with search.db.connect() as c:
                    current = authorize(search, c, ctx, version, s.page_number)
                    if current["page_count"] <= 2 or s.page_number:
                        candidates = c.execute(
                            """SELECT b.id FROM document_blocks b JOIN document_pages p ON p.id=b.page_id
                            WHERE b.document_version_id=%s AND p.extraction_status='extracted' AND (%s::int IS NULL OR b.page_number=%s)
                            AND char_length(b.text) BETWEEN 4 AND 1000 ORDER BY b.page_number,b.block_index LIMIT 9""",
                            (version, s.page_number, s.page_number),
                        ).fetchall()
                        if len(candidates) <= 8:
                            refs = [Selection(block_id=x[0]) for x in candidates]
                            coverage["short_document"] = True
        with search.db.connect() as c:
            if not refs:
                coverage["searched"] += 1
                continue
            rev = authorize(search, c, ctx, version, s.page_number)["content_hash"]
            if not s.selection and not broad:
                refs = expand_neighbours(c, version, refs, s.page_number)
            hits = load(c, version, refs, selected=bool(s.selection))
            if s.selection and not hits:
                raise fail("INVALID_SELECTION", 422)
            coverage["searched"] += 1
            if hits:
                coverage["matched"] += 1
            # Keep complete numeric observations near the head when a bare heading was matched.
            if not s.selection and not broad and len(hits) > 1 and len(hits) <= 6:
                hits.sort(key=lambda h: not bool(re.search(r"\d+(?:[.,]\d+)?\s*[^\W\d_]+", h["excerpt"])))
            for rank, hit in enumerate(hits):
                if s.page_number and s.page_number != hit["page_number"]:
                    raise fail("SOURCE_CHANGED", 409)
                hit["rank"] = 1
                if len(hit["excerpt"]) <= 1200:
                    units.append(
                        dict(
                            rank=rank, version=version, revision=rev, ref=location(hit).model_dump(), hit=hit
                        )
                    )
    chosen: list[Row] = []
    size = 0
    for unit in sorted(units, key=lambda u: u["rank"]):
        size += len(unit["hit"]["excerpt"].encode())
        if size > 12000 or len(chosen) >= 20:
            break
        chosen.append(unit)
    if coverage["needs_ocr"]:
        coverage["warnings"].append("needs_ocr")
    coverage["included"] = len({u["version"] for u in chosen})
    coverage["truncated"] = len(chosen) < len(units) or bool(coverage.get("sampled"))
    return chosen, coverage


def remember_units(c: Any, search: Any, ctx: Any, run: Row, units: list[Row]) -> None:
    for position, u in enumerate(units):
        save_source(
            c, run["id"], f"C{position:02d}_" + new()[:8], u["version"], u["revision"], u["ref"], u["hit"]
        )
    check_sources(c, search, ctx, run["id"])


def build(c: Any, search: Any, ctx: Any, run: Row, limit: int) -> tuple[Row, int]:
    rid, cid = run["id"], run["conversation_id"]
    options = run["options"]
    prefs = memory(c, ctx.user.id, limit)
    temporary = one(c, "SELECT temporary FROM chat_conversations WHERE id=%s", (cid,))["temporary"]
    question = one(c, "SELECT body FROM chat_messages WHERE run_id=%s AND role='user'", (rid,))["body"]
    hits = check_sources(c, search, ctx, rid)
    history: list[Row] = []
    quoted = []
    seen = set()

    def include(old: str) -> None:
        if old in seen:
            return
        seen.add(old)
        for key, h in check_sources(c, search, ctx, old).items():
            if any(digest(t) == digest(h) for t in hits.values()):
                continue
            v = h["document_version_id"]
            revision = authorize(search, c, ctx, v)["content_hash"]
            save_source(c, rid, "H_" + new()[:10], v, revision, location(h).model_dump(), h)
            hits[key] = h

    # Rebuild quoted text from immutable revisions only, never from client text.
    for a in Turn.model_validate(dict(**options, text=question, scope=run["scope"])).annotations:
        row = one(
            c,
            """SELECT m.*,r.scope FROM chat_messages m JOIN chat_runs r ON r.id=m.run_id
            WHERE m.id=%s AND m.conversation_id=%s""",
            (a.message_id, cid),
        )
        if row["revision"] != a.revision or row["scope"] != run["scope"]:
            raise fail("SOURCE_CHANGED", 409)
        include(row["run_id"])
        block = next((b for b in row["blocks"] if b["block_id"] == a.block_id), None)
        if not block:
            raise fail("INVALID_SELECTION", 422)
        quoted.append(dict(quote=annotation(block, a), user_note=a.note))
    budget = 12000 - sum(len(x["quote"] or "") + len(x["user_note"] or "") for x in quoted)
    if budget < 0:
        raise fail("CONTEXT_LIMIT", 422)
    rows = c.execute(
        """SELECT m.body,m.role,m.run_id,m.blocks,r.scope,r.memory_revision,
        r.coverage->'proposal' AS proposal FROM chat_messages m
       JOIN chat_runs r ON r.id=m.run_id WHERE m.conversation_id=%s AND m.run_id<>%s
       AND r.state IN ('completed','insufficient_evidence') ORDER BY position DESC LIMIT 17""",
        (cid, rid),
    ).fetchall()
    pending = None
    pending_feedback = False
    for row in rows[:16]:
        if row["scope"] != run["scope"] or row["memory_revision"] != prefs["revision"]:
            break
        if len(row["body"]) > budget:
            break
        include(row["run_id"])
        message: Row = dict(role=row["role"], text=row["body"])
        if row["role"] == "assistant" and not history:
            # The last displayed control carries state which is not in its prose fallback.
            for block in row["blocks"]:
                if block.get("kind") in ("process", "pyramid", "parameter_chart"):
                    visual = {k: block[k] for k in ("kind", "title", "control", "parameters") if k in block}
                    if block.get("items"):
                        visual["steps"] = {item["id"]: item["label"] for item in block["items"]}
                        if block.get("transitions"):
                            visual["transitions"] = block["transitions"]
                    size = len(json.dumps(visual, ensure_ascii=False))
                    if size + len(row["body"]) <= budget:
                        message["visual"] = visual
                        budget -= size
            offer = row["proposal"] or {}
            if offer.get("kind") == "search_consent" and offer["expires_at"] > run["created_at"]:
                pending = offer["research_query"]
            if offer.get("kind") == "draft_feedback" and offer["expires_at"] > run["created_at"]:
                pending_feedback = True
        history.append(message)
        budget -= len(row["body"])
    current = check_sources(c, search, ctx, rid)
    # Numeric document ordinals distinguish similarly worded passages without sending paths or file names.
    version_order = run["scope"].get("ids") if run["scope"]["type"] == "document_versions" else None
    by_version = {
        v: n + 1
        for n, v in enumerate(
            version_order or dict.fromkeys(h["document_version_id"] for h in current.values())
        )
    }
    limited = dict(list(current.items())[:20])
    pairs = comparable_fields(limited, version_order or [])
    # Only authorize citations from the current retrieval or a validated history dependency.
    return dict(
        question=question,
        history=history[::-1],
        **({"pending_search": pending} if pending else {}),
        **({"pending_feedback": True} if pending_feedback else {}),
        quotes=quoted,
        scoped=run["scope"]["type"] != "none",
        preferences=[x["text"] for x in prefs["items"]][:8] if prefs["enabled"] and not temporary else [],
        sources={k: h["excerpt"] for k, h in list(current.items())[:20]},
        **({"paired_fields": pairs} if pairs else {}),
        **({"translations": aligned(c, ctx.user.id, limited)} if limited else {}),
        locations={
            k: dict(document=by_version[h["document_version_id"]], page=h["page_number"])
            for k, h in list(current.items())[:20]
        },
        visual=options.get("visual"),
        images=[dict(position=n + 1) for n in range(len(options["attachment_ids"]))],
        truncated=len(history) < len(rows),
    ), prefs["revision"]
