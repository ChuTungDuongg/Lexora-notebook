"""Reusable evidence service. A fresh SQL snapshot fences both search and resolve."""

import json
from contextlib import nullcontext
from typing import Any, Never

from fastapi import HTTPException

from backend.translation.profiles import resolve_context
from backend.translation.sentences import source_sentences, valid_rect

from . import queries
from .keywords import Hit, direct_terms, expand, fuse, tokens
from .schemas import Resolve, Scope, Search


def deny(status: int = 404) -> Never:
    raise HTTPException(
        status,
        detail={
            "code": {
                401: "SESSION_EXPIRED",
                403: "ACCESS_REVOKED",
                404: "RESOURCE_NOT_FOUND",
                409: "INDEX_NOT_READY",
            }[status],
            "message": "Không thể mở nguồn. Vui lòng kiểm tra phiên và quyền đọc.",
        },
    )


def sentences(row: Any, block: Any) -> list[Hit]:
    return source_sentences(
        row["owner_id"],
        row["document_version_id"],
        row["page_number"],
        block["id"],
        block["text"],
        json.loads(block["normalized_bbox_json"]),
        json.loads(block["sentences_json"]),
    )


def pieces(row: Any, whole: bool) -> list[tuple[str, list[Hit]]]:
    def span(item: Hit) -> Hit:
        return {k: item[k] for k in ("block_id", "source_sentence_id", "precision", "page_number", "rects")}

    if row["row_links"]:
        blocks = [row, *(row["members"] or [])]
        if len(blocks) != len(row["row_links"]) + 1:
            return []
        parts = [s for block in blocks for s in sentences(row, block)]
        if not all(s["rects"] for s in parts):
            return []
        return [(" | ".join(b["text"] for b in blocks), [span(s) for s in parts])]
    vision = row["block_type"] in ("vision_page","vision_region")
    if whole or vision:
        box = json.loads(row["normalized_bbox_json"])
        if not valid_rect(box):
            return []
        return [
            (
                row["text"],
                [
                    dict(
                        block_id=row["id"],
                        source_sentence_id=None,
                        precision=row["block_type"][7:] if vision else "block",
                        page_number=row["page_number"],
                        rects=[box],
                    )
                ],
            )
        ]
    return [(s["source_text"], [span(s)]) for s in sentences(row, row) if s["rects"]]


def rank(rows: Any, words: list[str], branch: str, *, full: bool = False) -> list[Hit]:
    results = []
    wanted = set(words)
    for row in rows:
        translations = {
            s["source_sentence_id"]: s["target_text"]
            for s in json.loads(row["aligned"] or "[]")
            if s.get("source_sentence_id") and s.get("target_text")
        }
        units = pieces(row, branch == "C" and not translations)
        if translations:
            aligned = [
                u
                for u in units
                if wanted.intersection(tokens(translations.get(u[1][0]["source_sentence_id"], "")))
            ]
            units = aligned or pieces(row, True)
        for index, (text, spans) in enumerate(units):
            matched = translations.get(spans[0]["source_sentence_id"], text)
            overlap = len(wanted.intersection(tokens(matched)))
            if words and branch != "C" and not overlap and len(units) > 1:
                continue
            hit = {
                k: row[k]
                for k in (
                    "title",
                    "document_id",
                    "document_version_id",
                    "version_number",
                    "page_number",
                    "notebook_id",
                )
            }
            hit.update(
                spans=spans,
                excerpt=text if full else text[:500],
                matched_language="vi" if branch == "C" else "en",
                order=(row["title"], row["page_number"], row["block_index"], index),
            )
            results.append((-overlap, -row["score"], hit["order"], hit))
    return [item[-1] for item in sorted(results, key=lambda item: item[:3])[: 20 if words else None]]


class Retrieval:
    def __init__(self, db: Any, settings: Any) -> None:
        self.db = db
        self.settings = settings

    def access(self, ctx: Any, scope: Scope, *, conn: Any = None) -> tuple[list[str], list[str]]:
        if ctx.user.role != "user":
            deny(403)
        ids = scope.ids if scope.type == "document_versions" else None
        book = scope.ids[0] if scope.type == "notebook" else None
        with nullcontext(conn) if conn is not None else self.db.connect() as conn:
            rows = conn.execute(
                queries.ACCESS, dict(uid=ctx.user.id, sid=ctx.session.id, ids=ids, book=book)
            ).fetchall()
        if not rows[0]["active"]:
            deny(401)
        if (book and not rows[0]["notebook_ok"]) or (ids and set(ids) != {r["id"] for r in rows}):
            deny()
        warnings = []
        if any(r["id"] and not r["ready"] for r in rows):
            warnings.append("index_not_ready")
        if any(r["ready"] and r["ocr"] for r in rows):
            warnings.append("needs_ocr")
        return sorted(r["id"] for r in rows if r["ready"]), warnings

    def fetch(self, query: str, params: Hit) -> list[Hit]:
        with self.db.connect() as conn:
            return [dict(r) for r in conn.execute(query + queries.LOAD, params)]

    def search(self, ctx: Any, body: Search, mode: str = "D", *, page: int | None = None) -> Hit:
        profile = resolve_context(body.context)
        versions, initial = self.access(ctx, body.scope)
        warnings = initial.copy()
        words = tokens(body.query)[:64]
        if not words:
            warnings.append("no_search_terms")
        params = dict(
            versions=versions,
            page=page,
            context=profile["requested_context"],
            profile=json.dumps(profile, sort_keys=True),
            prompt=profile["prompt_version"],
            provider=self.settings.ai_provider_mode,
            model=self.settings.ai_luna_model_id,
        )
        branches = []
        if words and versions:
            for name, terms in (
                ("A", direct_terms(words) if mode == "D" else words),
                ("B", expand(words, preserve_accents=self.settings.chat_reader_rc2)),
                ("C", words),
            ):
                if mode not in (name, "D") or not terms:
                    continue
                if name == "C":
                    with self.db.connect() as conn:
                        available = conn.execute(
                            queries.COMPATIBLE + " SELECT EXISTS(SELECT FROM chosen)", params
                        ).fetchone()[0]
                    if not available:
                        warnings.append("translation_unavailable")
                        continue
                rows = self.fetch(
                    queries.TARGET if name == "C" else queries.SOURCE, dict(params, words=terms)
                )
                branches.append(rank(rows, terms, name))
        results = fuse(branches, body.top_k)
        for hit in results:
            del hit["order"]
        if self.access(ctx, body.scope) != (versions, initial):
            deny(403)
        return dict(mode="lexical", results=results, warnings=warnings)

    def resolve(self, ctx: Any, body: Resolve) -> Hit:
        scope = Scope(type="document_versions", ids=[body.document_version_id])
        versions, _ = self.access(ctx, scope)
        if not versions:
            deny(409)
        rows = self.fetch(queries.DIRECT, dict(versions=versions, block=body.block_id))
        for hit in rank(rows, [], "A" if body.source_sentence_id else "C"):
            if (
                body.source_sentence_id is None
                or hit["spans"][0]["source_sentence_id"] == body.source_sentence_id
            ):
                if self.access(ctx, scope)[0] != versions:
                    deny(403)
                del hit["order"]
                hit.update(rank=1, matched_language="en")
                return hit
        deny()
