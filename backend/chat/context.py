"""Construct a bounded, scope-specific prompt without checkpointing its contents."""

import json
import re
from typing import Any

from fastapi import HTTPException

from backend.qa.evidence import authorize, digest, load, location, scope
from backend.qa.schemas import Selection
from backend.retrieval import queries
from backend.retrieval.keywords import fold
from backend.retrieval.schemas import Scope as SearchScope
from backend.retrieval.schemas import Search

from .composition import is_table_row
from .content import annotation, summary_language, teaching_overview_language
from .grounded import comparable_fields
from .lesson import QuickCheck
from .overview import MAX_SOURCES, section_starts, sections, sentence_spans
from .practice import MAX_EXERCISES, aligned, practice_request
from .quantities import table_cells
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


def reading_task(run: Row, question: str) -> Row:
    stored = run["coverage"].get("reading_task")
    if stored is not None:
        return stored
    options = run["options"]
    if (
        run["scope"]["type"] in ("document", "document_versions", "page", "selection")
        and options["mode"] == "standard"
        and not options.get("attachment_ids")
        and not options.get("visual")
    ):
        return dict(
            teaching=teaching_overview_language(question),
            summary=summary_language(question),
        )
    return dict(teaching=None, summary=None)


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


def retrieval_continuity(c: Any, search: Any, ctx: Any, cid: str, turn: Turn) -> Row:
    """Recover the immediately preceding user goal and evidence the learner saw."""
    if not turn.parent_message_id or turn.scope.type == "selection":
        return {}
    parent = c.execute(
        """SELECT m.blocks, r.id, r.scope, u.body FROM chat_messages m
        JOIN chat_runs r ON r.id=m.run_id
        JOIN chat_messages u ON u.run_id=r.id AND u.role='user'
        LEFT JOIN chat_preferences p ON p.owner_id=r.owner_id
        WHERE m.id=%s AND m.conversation_id=%s AND r.owner_id=%s AND m.role='assistant'
        AND r.state IN ('completed','insufficient_evidence') AND r.memory_revision=COALESCE(p.revision,0)""",
        (turn.parent_message_id, cid, ctx.user.id),
    ).fetchone()
    if not parent or Scope.model_validate(parent["scope"]) != turn.scope:
        return {}
    try:
        sources = check_sources(c, search, ctx, parent["id"])
    except HTTPException:
        return {}
    cited = dict.fromkeys(key for block in parent["blocks"] for key in block["citation_ids"])
    shown = [sources[key] for key in cited if key in sources]
    return dict(
        goal=parent["body"],
        visual=next((block for block in parent["blocks"] if block["kind"] in ("process", "pyramid")), None),
        sources=shown[:4],
    )


def retrieve(
    search: Any, ctx: Any, turn: Turn, *, read_small_page: bool = False, read_small_document: bool = False,
    rc2: bool = False, continuity: Row | None = None,
) -> tuple[list[Row], Row]:
    s = turn.scope
    versions, coverage = catalog(search, ctx, s)
    units = []
    task = reading_task(
        dict(
            coverage={},
            scope={"type": s.type},
            options=dict(mode=turn.mode, attachment_ids=turn.attachment_ids, visual=turn.visual),
        ),
        turn.text,
    )
    coverage["reading_task"] = task
    learning = s.type != "selection" and task["teaching"] is not None
    summary = task["summary"] is not None
    practice = practice_request(turn.text) if turn.mode == "standard" and not turn.visual else None
    # Broad study prompts often share vocabulary with the interface but none with the PDF.
    # Keep topical quiz requests in keyword search so the requested concept stays primary.
    practice_overview = (
        practice is not None
        and s.type in ("document", "document_versions", "page")
        and not turn.attachment_ids
        and not re.search(
            r"\b(?:ve|chu de|lien quan den|about|topic of|compare|phan biet)\b",
            fold(turn.text),
        )
        and (
            practice[1] > 1
            or re.search(r"\b(?:tai lieu|trang|chuong|pdf|document|page|chapter)\b", fold(turn.text))
        )
    )
    overview = learning or summary or practice_overview
    broad = overview or bool(
        re.search(r"\b(?:summari[sz]e|summary|overview|tom tat|tong quan|y chinh)\b", fold(turn.text))
    )
    summary_boundaries = {}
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
        # An overview or a general teaching request may share no terms with the document.
        # Sample complete units across pages, still inside the authorized version and page.
        if not refs and broad:
            with search.db.connect() as c:
                authorized = authorize(search, c, ctx, version, s.page_number)
                starts = [1]
                if summary and not s.page_number:
                    headings = c.execute(
                        """SELECT page_number,text FROM document_blocks WHERE document_version_id=%s
                        AND block_type='heading' AND char_length(text) BETWEEN 4 AND 140
                        ORDER BY page_number,block_index LIMIT 257""",
                        (version,),
                    ).fetchall()
                    starts = section_starts(
                        authorized["page_count"], headings if len(headings) <= 256 else []
                    )
                if summary:
                    summary_boundaries[version] = starts
                rows = c.execute(
                    """SELECT id FROM (SELECT id,page_number,row_number() OVER(
                      PARTITION BY section ORDER BY page_slot, page_number) AS section_slot FROM (
                    SELECT b.id,b.page_number,
                      (SELECT count(*) FROM unnest(%s::int[]) AS start_page WHERE start_page<=b.page_number) section,
                      row_number() OVER(
                      PARTITION BY b.page_number
                      ORDER BY CASE WHEN %s THEN CASE
                        WHEN char_length(b.text)<36 OR b.text ~*
                          '^[[:space:]]*(fig(ure)?[.]|(table|chapter|part)[[:space:]]+[0-9])' THEN 4
                        WHEN b.text !~ '[.!?][[:space:]]*$' THEN 3
                        WHEN b.text !~ '^[[:space:]]*[[:upper:]]' THEN 2
                        WHEN prev.block_type='heading' THEN 0
                        ELSE 1 END ELSE 0 END,b.block_index) page_slot
                    FROM document_blocks b JOIN document_pages p ON p.id=b.page_id
                    LEFT JOIN document_blocks prev ON prev.page_id=b.page_id AND prev.block_index=b.block_index-1
                    WHERE b.document_version_id=%s AND p.extraction_status='extracted'
                    AND (%s::int IS NULL OR b.page_number=%s) AND b.block_type NOT IN ('heading','table_number')
                    AND char_length(b.text) BETWEEN 8 AND 1200) pages) ranked
                    ORDER BY section_slot,page_number LIMIT %s""",
                    (
                        starts,
                        overview,
                        version,
                        s.page_number,
                        s.page_number,
                        MAX_SOURCES
                        if summary
                        else min(2 * MAX_EXERCISES, 2 * practice[1] + 4)
                        if practice_overview
                        else 8,
                    ),
                ).fetchall()
                refs = [Selection(block_id=r[0]) for r in rows]
                coverage["sampled"] = True
        if not refs and turn.text:
            result = search.search(
                ctx,
                Search(query=query(turn.text), scope=scope(version), top_k=8),
                page=s.page_number,
            )
            refs = [location(hit) for hit in result["results"]]
            if continuity:
                visual = continuity["visual"] or {}
                prior = [
                    hit for hit in continuity["sources"] if hit["document_version_id"] == version
                    and (not s.page_number or hit["page_number"] == s.page_number)
                ]
                hint = " ".join((
                    continuity["goal"][:160],
                    visual.get("title", "")[:80],
                    " ".join(item["label"] for item in visual.get("items", []))[:100],
                    prior[0]["excerpt"][:160] if prior else "",
                )).strip()
                if hint:
                    contextual = search.search(
                        ctx,
                        Search(query=query(turn.text[:220] + " " + hint), scope=scope(version), top_k=4),
                        page=s.page_number,
                    )
                    seen_blocks = {ref.block_id for ref in refs}
                    additions = {}
                    for hit in [*contextual["results"], *prior]:
                        ref = location(hit)
                        if ref.block_id not in seen_blocks:
                            additions.setdefault(ref.block_id, ref)
                    if additions:
                        refs[2:2] = list(additions.values())[:2]
                        coverage["contextual_retrieval"] = True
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
            whole_document = read_small_document and s.type == "document"
            single_page = read_small_page and s.type == "page" and s.page_number
            if (whole_document or single_page) and not s.selection:
                authorize(search, c, ctx, version, s.page_number)
                candidates = c.execute(
                    """SELECT b.id,octet_length(b.text) AS bytes FROM document_blocks b
                    JOIN document_pages p ON p.id=b.page_id
                    WHERE b.document_version_id=%s AND (%s::int IS NULL OR b.page_number=%s)
                    AND p.extraction_status='extracted'
                    AND b.block_type NOT IN ('heading','table_number')
                    AND char_length(b.text) BETWEEN 24 AND 1200
                    ORDER BY b.page_number,b.block_index LIMIT %s""",
                    (version, s.page_number, s.page_number, MAX_SOURCES + 1),
                ).fetchall()
                if candidates and len(candidates) <= MAX_SOURCES and sum(r["bytes"] for r in candidates) <= 12000:
                    existing = {ref.block_id for ref in refs if ref.source_sentence_id is None}
                    refs = [
                        *refs,
                        *(Selection(block_id=row[0]) for row in candidates if row[0] not in existing),
                    ]
                    coverage["small_document_context" if whole_document else "small_page_context"] = True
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
    seen: set[tuple[str, str]] = set()
    for unit in sorted(units, key=lambda u: u["rank"]):
        hit = unit["hit"]
        dedupe = (unit["version"], " ".join(hit["excerpt"].casefold().split()))
        if (summary or rc2 and not s.selection) and dedupe in seen:
            continue
        if len(chosen) >= MAX_SOURCES:
            break
        length = len(hit["excerpt"].encode())
        if size + length > 12000:
            if summary or rc2:
                continue
            break
        size += length
        chosen.append(unit)
        seen.add(dedupe)
    if coverage["needs_ocr"]:
        coverage["warnings"].append("needs_ocr")
    coverage["included"] = len({u["version"] for u in chosen})
    coverage["truncated"] = len(chosen) < len(units) or bool(coverage.get("sampled"))
    if summary:
        coverage["summary_boundaries"] = summary_boundaries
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
    message = one(c, "SELECT body,parent_message_id FROM chat_messages WHERE run_id=%s AND role='user'", (rid,))
    question = message["body"]
    previous_turn = None
    if run["coverage"].get("reader_rc2") and message["parent_message_id"]:
        parent = c.execute(
            """SELECT r.state,r.scope,r.memory_revision,m.blocks FROM chat_messages m
            JOIN chat_runs r ON r.id=m.run_id WHERE m.id=%s AND m.conversation_id=%s AND r.owner_id=%s""",
            (message["parent_message_id"], cid, ctx.user.id),
        ).fetchone()
        if parent and parent["scope"] == run["scope"] and parent["memory_revision"] == prefs["revision"]:
            delivered = [b["kind"] for b in parent["blocks"]] if parent["state"] in (
                "completed", "insufficient_evidence",
            ) else []
            previous_turn = dict(state=parent["state"], delivered=delivered)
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
        """SELECT m.id,m.body,m.role,m.run_id,m.blocks,r.scope,r.memory_revision,
        r.coverage->'proposal' AS proposal FROM chat_messages m
       JOIN chat_runs r ON r.id=m.run_id WHERE m.conversation_id=%s AND m.run_id<>%s
       AND r.state IN ('completed','insufficient_evidence') ORDER BY position DESC LIMIT 17""",
        (cid, rid),
    ).fetchall()
    pending = None
    pending_feedback = False
    quiz_results = [] if previous_turn and previous_turn["state"] in ("failed", "cancelled") else None
    for row in rows[:16]:
        if row["scope"] != run["scope"] or row["memory_revision"] != prefs["revision"]:
            break
        if len(row["body"]) > budget:
            break
        include(row["run_id"])
        message: Row = dict(role=row["role"], text=row["body"])
        if run["coverage"].get("reader_rc2") and quiz_results is None and row["role"] == "assistant":
            quizzes = [b for b in row["blocks"] if b["kind"] == "quick_check"]
            if quizzes:
                choices = dict(c.execute(
                    "SELECT block_id,choice FROM chat_quick_check_choices WHERE message_id=%s AND conversation_id=%s",
                    (row["id"], cid),
                ).fetchall())
                quiz_results = []
                for block in quizzes:
                    choice = choices.get(block["block_id"])
                    if choice is not None:
                        check = QuickCheck.from_block(block)
                        picked = check.answers[choice]
                        quiz_results.append(dict(question=check.question, chosen=picked.label,
                                                 correct=choice == check.correct, feedback=picked.explanation))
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
    limited = dict(list(current.items())[:MAX_SOURCES])
    pairs = comparable_fields(limited, version_order or [])
    task = reading_task(run, question)
    teaching, summary = task["teaching"], task["summary"]
    translations = aligned(
        c,
        ctx.user.id,
        limited,
        whole_blocks=bool(
            summary == "vi"
            or teaching == "vi"
            or options["mode"] != "multi_agent" and practice_request(question) is not None
        ),
    )
    table_sources = {key: hit["excerpt"] for key, hit in limited.items() if is_table_row(hit)} \
        if "agent" in run["coverage"] else {}
    # Only authorize citations from the current retrieval or a validated history dependency.
    return dict(
        question=question,
        history=history[::-1],
        **({"previous_turn": previous_turn} if previous_turn else {}),
        **({"quiz_results": quiz_results or []} if run["coverage"].get("reader_rc2") else {}),
        **({"pending_search": pending} if pending else {}),
        **({"pending_feedback": True} if pending_feedback else {}),
        quotes=quoted,
        scoped=run["scope"]["type"] != "none",
        preferences=[x["text"] for x in prefs["items"]][:8] if prefs["enabled"] and not temporary else [],
        sources={k: h["excerpt"] for k, h in limited.items()},
        **({"table_source_ids": list(table_sources),
            "table_columns": {key: list(table_cells(row)) for key, row in table_sources.items()}}
           if table_sources else {}),
        **({"paired_fields": pairs} if pairs else {}),
        **({"summary": summary} if summary else {}),
        **(
            {
                "summary_sections": sections(limited, run["coverage"].get("summary_boundaries", {})),
                "sentence_counts": {k: len(sentence_spans(h["excerpt"])) for k, h in limited.items()},
                "translated_sentence_counts": {
                    k: len(sentence_spans(passage)) for k, passage in translations.items()
                },
            }
            if summary
            else {}
        ),
        **({"teaching": teaching} if teaching == "vi" and not run["simulated"] else {}),
        **({"translations": translations} if limited else {}),
        locations={
            k: dict(document=by_version[h["document_version_id"]], page=h["page_number"])
            for k, h in limited.items()
        },
        visual=options.get("visual"),
        images=[dict(position=n + 1) for n in range(len(options["attachment_ids"]))],
        truncated=len(history) < len(rows),
    ), prefs["revision"]
