import asyncio
import json
import re
import time
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.responses import StreamingResponse
from pydantic import Field
from starlette.concurrency import run_in_threadpool

from backend.ai.repository import LedgerError
from backend.ai.router import authorize, http_error
from backend.qa.evidence import location
from backend.retrieval.schemas import Resolve, Strict
from backend.security import AuthCtxDep, DbDep, require_roles, verify_csrf

from . import composition
from .agentic import ClarificationReply, set_phase
from .content import safe_block
from .lesson import QuickCheck
from .schemas import (
    LIMITS,
    Attempt,
    Change,
    Confirm,
    Create,
    Decision,
    Evidence,
    Memory,
    Preferences,
    ResearchEdit,
    Revision,
    Study,
    Turn,
)
from .service import Chat, live, run_row, stop
from .store import Row, change_memory, check_sources, claim, conversation, event, fail, memory, one

Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=240, pattern=r"^[!-~]+$")]
Limit = Annotated[int, Query(ge=1, le=100)]


def access(request: Request, ctx: AuthCtxDep, db: DbDep) -> Chat:
    authorize(request, ctx, db)
    chat: Chat = request.app.state.chat
    if not chat.settings.chat_enabled and not request.url.path.endswith("/capabilities"):
        raise fail("CHAT_DISABLED", 503)
    return chat


Service = Annotated[Chat, Depends(access)]
router = APIRouter(prefix="/api/chat", tags=["chat"], dependencies=[Depends(verify_csrf), Depends(access)])


@router.get("/capabilities")
def capabilities(s: Service) -> Row:
    features = s.features()
    enabled = s.settings.chat_enabled
    reasons = {
        "read_link": "SAFE_FETCH_UNAVAILABLE",
        "external_search": "RESEARCH_DISABLED",
        "multi_agent": "NOT_CONFIGURED",
        "analysis": "ANALYSIS_DISABLED",
    }
    if s.settings.ai_provider_mode != "mock" and not s.settings.chat_online_budget_tokens:
        reasons["chat"] = "CHAT_BUDGET_EXCEEDED"
        enabled = False
    if features["multi_agent"]:
        reasons.pop("multi_agent")
    if features["analysis"]:
        reasons.pop("analysis")
    if features["external_search"]:
        reasons.pop("external_search")
    if not features["attachments"]:
        reasons["attachments"] = "IMAGE_UNAVAILABLE"
    try:
        s.provider.model("lexora_ai")
    except HTTPException as e:
        enabled = False
        reasons["chat"] = e.detail["code"] if isinstance(e.detail, dict) else "PROVIDER_UNAVAILABLE"
    return dict(
        enabled=enabled,
        is_simulated=s.settings.ai_provider_mode == "mock",
        features=features,
        limits=LIMITS,
        models=[dict(id="lexora_ai", label="Lexora AI", reasoning=[], images=features["attachments"])]
        if enabled
        else [],
        disabled_reasons=reasons,
    )


@router.get("/preferences")
@router.get("/memory")
def get_memory(s: Service, ctx: AuthCtxDep) -> Row:
    with s.db.connect() as c:
        return memory(c, ctx.user.id, s.settings.chat_memory_limit)


def mutate(s: Chat, ctx: Any, body: Any, key: str, action: str, item: str = "") -> Row:
    with s.db.transaction() as c:
        return change_memory(c, ctx, body, key, action, item, s.now(), s.settings.chat_memory_limit)


@router.patch("/preferences")
def prefs(s: Service, ctx: AuthCtxDep, key: Key, body: Preferences) -> Row:
    return mutate(s, ctx, body, key, "preferences")


@router.post("/memory")
def add_memory(s: Service, ctx: AuthCtxDep, key: Key, body: Memory) -> Row:
    return mutate(s, ctx, body, key, "add")


@router.patch("/memory/{item}")
def edit_memory(s: Service, ctx: AuthCtxDep, key: Key, body: Memory, item: str) -> Row:
    return mutate(s, ctx, body, key, "edit", item)


@router.delete("/memory/{item}")
def remove_memory(s: Service, ctx: AuthCtxDep, key: Key, body: Revision, item: str) -> Row:
    return mutate(s, ctx, body, key, "remove", item)


@router.delete("/memory")
def clear_memory(s: Service, ctx: AuthCtxDep, key: Key, body: Confirm) -> Row:
    return mutate(s, ctx, body, key, "clear")


@router.post("/conversations")
def create(s: Service, ctx: AuthCtxDep, key: Key, body: Create) -> Row:
    now = s.now()
    with s.db.transaction() as c:
        cid, old = claim(c, ctx, key, "create", body.model_dump(), now)
        if not old:
            c.execute(
                """INSERT INTO chat_conversations(id,owner_id,temporary,session_id,updated_at,expires_at)
              VALUES(%s,%s,%s,%s,%s,%s)""",
                (
                    cid,
                    ctx.user.id,
                    body.temporary,
                    ctx.session.id if body.temporary else None,
                    now,
                    now + 3600,
                ),
            )
        return conversation(c, ctx, cid, now)


@router.get("/conversations")
def listing(
    s: Service, ctx: AuthCtxDep, archived: bool = False, limit: Limit = 30, cursor: str | None = None
) -> Row:
    with s.db.connect() as c:
        args: list[Any] = [ctx.user.id, archived]
        predicate = ""
        if cursor:
            current = conversation(c, ctx, cursor, s.now())
            predicate = " AND (pinned,updated_at,id)<(%s,%s,%s)"
            args.extend([current["pinned"], current["updated_at"], cursor])
        rows = c.execute(
            """SELECT id FROM chat_conversations WHERE owner_id=%s AND archived=%s
             AND NOT temporary AND last_message_id IS NOT NULL"""
            + predicate
            + " ORDER BY pinned DESC,updated_at DESC,id DESC LIMIT %s",
            (*args, limit + 1),
        ).fetchall()
        items = [conversation(c, ctx, row[0], s.now()) for row in rows[:limit]]
        return dict(items=items, next_cursor=items[-1]["id"] if len(rows) > limit else None)


@router.get("/conversations/{cid}")
def get_conv(s: Service, ctx: AuthCtxDep, cid: str) -> Row:
    with s.db.connect() as c:
        return conversation(c, ctx, cid, s.now())


@router.patch("/conversations/{cid}")
def patch(s: Service, ctx: AuthCtxDep, cid: str, body: Change, key: Key) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "patch:" + cid, body.model_dump(), s.now())
        obj = conversation(c, ctx, cid, s.now(), True)
        if old:
            return obj
        if obj["revision"] != body.revision:
            raise fail("REVISION_CONFLICT", 409)
        if obj["temporary"]:
            raise fail("TEMPORARY_CHAT", 409)
        c.execute(
            """UPDATE chat_conversations SET pinned=coalesce(%s,pinned),archived=coalesce(%s,archived),
            title=coalesce(%s,title),revision=revision+1,title_version=title_version+%s,
            title_source=CASE WHEN %s THEN 'manual' ELSE title_source END WHERE id=%s""",
            (body.pinned, body.archived, body.title, int(bool(body.title)), bool(body.title), cid),
        )
        if obj["active_run_id"]:
            event(c, obj["active_run_id"], "conversation.updated")
        return conversation(c, ctx, cid, s.now())


@router.delete("/conversations/{cid}")
def delete(s: Service, ctx: AuthCtxDep, cid: str, body: Confirm, key: Key) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "delete:" + cid, body.model_dump(), s.now())
        if not old:
            obj = conversation(c, ctx, cid, s.now(), True)
            if obj["revision"] != body.revision:
                raise fail("REVISION_CONFLICT", 409)
            if obj["active_run_id"]:
                stop(c, s.gateway, run_row(c, ctx, obj["active_run_id"], s.now(), True))
            c.execute("DELETE FROM chat_conversations WHERE id=%s", (cid,))
    return dict(ok=True)


def message(c: Any, s: Chat, ctx: Any, row: Any) -> Row:
    data = dict(row)
    data.pop("activity_status", None)
    data.pop("agentic", None)
    if not data.get("proposal") or data["proposal"]["expires_at"] <= s.now():
        data.pop("proposal", None)
    hits = check_sources(c, s.search, ctx, data["run_id"])
    data["blocks"] = [safe_block(b) for b in data["blocks"]]
    ids = dict.fromkeys(i for b in data["blocks"] for i in b["citation_ids"])
    if not ids.keys() <= hits.keys():
        raise fail("SOURCE_CHANGED", 409)
    data["citations"] = [
        dict(
            id=i,
            document_version_id=hits[i]["document_version_id"],
            page_number=hits[i]["page_number"],
            label=f"{hits[i]['title']} · Trang {hits[i]['page_number']}",
        )
        for i in ids
    ]
    return data


@router.get("/conversations/{cid}/messages")
def messages(s: Service, ctx: AuthCtxDep, cid: str, cursor: str | None = None, limit: Limit = 50) -> Row:
    with s.db.connect() as c:
        obj = conversation(c, ctx, cid, s.now())
        before = (
            one(c, "SELECT position FROM chat_messages WHERE id=%s AND conversation_id=%s", (cursor, cid))[
                "position"
            ]
            if cursor
            else 2**63 - 1
        )
        rows = c.execute(
            """SELECT m.id,m.role,m.parent_message_id,m.run_id,m.revision,m.body AS text,m.blocks,
            CASE WHEN m.role='assistant' THEN r.coverage->'proposal' ELSE NULL END proposal,
            CASE WHEN m.role='user' THEN r.options->'attachment_ids' ELSE '[]'::jsonb END attachment_ids,
            r.scope,m.created_at,r.state AS activity_status,r.coverage ? 'agent' AS agentic
            FROM chat_messages m JOIN chat_runs r ON m.run_id=r.id WHERE m.conversation_id=%s AND m.position<%s
            ORDER BY position DESC LIMIT %s""",
            (cid, before, limit + 1),
        ).fetchall()
        items = [message(c, s, ctx, r) for r in reversed(rows[:limit])]
        activity = {r["run_id"]: dict(status=r["activity_status"], events=[])
                    for r in rows[:limit] if r["role"] == "assistant" and r["agentic"]}
        if activity:
            events = c.execute(
                """SELECT run_id,event_id,kind,timestamp_ms,step_id,duration_ms,sources_count,page_number
                   FROM chat_events WHERE run_id=ANY(%s) AND timestamp_ms IS NOT NULL ORDER BY event_id""",
                (list(activity),),
            )
            for ev in events:
                activity[ev["run_id"]]["events"].append(public_event(ev))
        return dict(conversation=obj, items=items, activity=activity,
                    next_cursor=items[0]["id"] if len(rows) > limit else None)


@router.post("/conversations/{cid}/turns")
def send(
    s: Service, ctx: AuthCtxDep, cid: str, body: Turn, key: Key, tasks: BackgroundTasks, response: Response
) -> Row:
    try:
        rid, raw = s.accept(ctx, cid, key, body)
    except LedgerError as exc:
        raise http_error(exc) from exc
    if raw is not None:
        tasks.add_task(s.execute, ctx, rid, raw)
    result = s.read(ctx, rid)
    if result["status"] in ("pending", "running"):
        response.status_code = 202
    return result


@router.get("/runs/{rid}")
def run(s: Service, ctx: AuthCtxDep, rid: str) -> Row:
    return s.read(ctx, rid)


def event_batch(s: Chat, ctx: Any, rid: str, cursor: int) -> tuple[list[Row], bool]:
    with s.db.connect() as c:
        now = s.now()
        live(c, ctx, now)
        r = run_row(c, ctx, rid, now)
        check_sources(c, s.search, ctx, rid)
        rows = c.execute(
            """SELECT run_id,event_id,kind,timestamp_ms,step_id,duration_ms,sources_count,page_number
               FROM chat_events WHERE run_id=%s AND event_id>%s ORDER BY event_id LIMIT 200""",
            (rid, cursor),
        ).fetchall()
        return rows, r["state"] not in ("pending", "running")


def public_event(row: Row) -> Row:
    fields = ("timestamp_ms", "step_id", "duration_ms", "sources_count", "page_number")
    return dict(event_id=row["event_id"], run_id=row["run_id"], type=row["kind"],
                **{key: row[key] for key in fields if row[key] is not None})


def event_payload(rows: list[Row]) -> str:
    return "".join(
        f"id: {row['event_id']}\nevent: {row['kind']}\ndata: " + json.dumps(public_event(row)) + "\n\n"
        for row in rows
    )


async def follow_events(
    s: Chat, ctx: Any, rid: str, cursor: int, rows: list[Row], paused: bool
) -> AsyncIterator[str]:
    deadline = time.monotonic() + 15
    heartbeat = time.monotonic()
    while True:
        if rows:
            cursor = rows[-1]["event_id"]
            yield event_payload(rows)
        elif time.monotonic() >= heartbeat:
            yield ": keepalive\n\n"
            heartbeat = time.monotonic() + 4
        if (paused and len(rows) < 200) or time.monotonic() >= deadline:
            return
        if len(rows) < 200:
            await asyncio.sleep(0.8)
        try:
            rows, paused = await run_in_threadpool(event_batch, s, ctx, rid, cursor)
        except HTTPException:
            # The stream already sent headers. Close and let the client recheck access.
            return


@router.get("/runs/{rid}/events")
def events(
    s: Service,
    ctx: AuthCtxDep,
    rid: str,
    after: int = 0,
    last_event_id: Annotated[int, Header()] = 0,
    follow: Annotated[bool, Query(alias="live")] = False,
) -> Response:
    cursor = max(0, after, last_event_id)
    rows, paused = event_batch(s, ctx, rid, cursor)
    headers = {"X-Accel-Buffering": "no", "Cache-Control": "private, no-store, no-transform"}
    if not follow:
        return Response(event_payload(rows), media_type="text/event-stream", headers=headers)
    return StreamingResponse(
        follow_events(s, ctx, rid, cursor, rows, paused),
        media_type="text/event-stream",
        headers=headers,
    )


@router.post("/runs/{rid}/cancel")
def cancel(s: Service, ctx: AuthCtxDep, rid: str, key: Key) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "cancel:" + rid, {}, s.now())
        r = run_row(c, ctx, rid, s.now(), True)
        if not old:
            stop(c, s.gateway, r)
    return s.read(ctx, rid)


@router.post("/runs/{rid}/clarification")
def clarify(
    s: Service, ctx: AuthCtxDep, rid: str, key: Key, body: ClarificationReply,
    tasks: BackgroundTasks, response: Response,
) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "clarification:" + rid, body.model_dump(), s.now())
        run = run_row(c, ctx, rid, s.now(), True)
        if not old:
            phase = run["coverage"].get("agent", {})
            pending = phase.get("clarification")
            if (run["state"] != "awaiting_approval" or not pending
                or pending["id"] != body.clarification_id):
                raise fail("CLARIFICATION_CLOSED", 409)
            s.validate(c, ctx, rid)
            if body.kind == "choice":
                value = next((o["label"] for o in pending["options"] if o["id"] == body.value), None)
            else:
                value = body.value
            if (body.kind == "skip" and value is not None
                or body.kind != "skip" and (not value or not composition.clean_text(value))):
                raise fail("INVALID_SELECTION", 422)
            phase.pop("clarification")
            phase.pop("action")
            phase["clarification_answer"] = dict(question=pending["question"], kind=body.kind, value=value)
            set_phase(c, rid, phase)
            c.execute("UPDATE chat_runs SET state='running' WHERE id=%s", (rid,))
            event(c, rid, "clarification.resumed")
    if not old:
        tasks.add_task(s.execute, ctx, rid, b"", "clarification")
        response.status_code = 202
    return s.read(ctx, rid)


@router.patch("/runs/{rid}/research-query")
def edit_research(s: Service, ctx: AuthCtxDep, rid: str, key: Key, body: ResearchEdit) -> Row:
    """Revise the pending query without resuming the graph or extending the consent deadline."""
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "research-query:" + rid, body.model_dump(), s.now())
        r = run_row(c, ctx, rid, s.now(), True)
        if not old:
            if r["state"] != "awaiting_approval":
                raise fail("APPROVAL_CLOSED", 409)
            s.validate(c, ctx, rid)
            if not c.execute(
                """UPDATE chat_actions SET revision=revision+1,
                   payload=jsonb_set(payload,'{query}',to_jsonb(%s::text))
                   WHERE run_id=%s AND id=%s AND revision=%s AND kind='research'
                   AND decision IS NULL AND expires_at>%s RETURNING id""",
                (body.query, rid, body.action_id, body.revision, s.now()),
            ).fetchone():
                raise fail("REVISION_CONFLICT", 409)
    return s.read(ctx, rid)


@router.post("/runs/{rid}/decisions")
def decide(
    s: Service,
    ctx: AuthCtxDep,
    rid: str,
    key: Key,
    body: Decision,
    tasks: BackgroundTasks,
    response: Response,
    background: bool = False,
) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "decision:" + rid, body.model_dump(), s.now())
        r = run_row(c, ctx, rid, s.now(), True)
        if not old:
            if r["state"] != "awaiting_approval":
                raise fail("APPROVAL_CLOSED", 409)
            s.validate(c, ctx, rid)
            if not c.execute(
                """UPDATE chat_actions SET decision=%s WHERE run_id=%s AND id=%s AND revision=%s AND
                expires_at>%s AND decision IS NULL RETURNING id""",
                (body.decision, rid, body.action_id, body.revision, s.now()),
            ).fetchone():
                raise fail("INVALID_APPROVAL", 409)
            c.execute("UPDATE chat_runs SET state='running' WHERE id=%s", (rid,))
    if not old:
        if background and body.decision == "approve":
            tasks.add_task(s.execute, ctx, rid, b"", body.decision)
            response.status_code = 202
        else:
            s.execute(ctx, rid, b"", body.decision)
    return s.read(ctx, rid)


def citation(c: Any, s: Chat, ctx: Any, mid: str, ref: str) -> Row:
    r = one(
        c,
        """SELECT m.run_id,m.blocks,m.conversation_id FROM chat_messages m JOIN chat_runs r ON r.id=m.run_id
         WHERE m.id=%s AND r.owner_id=%s AND m.role='assistant'""",
        (mid, ctx.user.id),
    )
    conversation(c, ctx, r["conversation_id"], s.now())
    if ref not in {i for b in r["blocks"] for i in b["citation_ids"]}:
        raise fail()
    hits = check_sources(c, s.search, ctx, r["run_id"])
    if ref not in hits:
        raise fail("SOURCE_CHANGED", 409)
    return hits[ref]


@router.get("/messages/{mid}/citations/{ref}")
def source(s: Service, ctx: AuthCtxDep, mid: str, ref: str) -> Row:
    with s.db.connect() as c:
        hit = citation(c, s, ctx, mid, ref)
    current = s.search.resolve(
        ctx, Resolve(document_version_id=hit["document_version_id"], **location(hit).model_dump())
    )
    if hit["spans"] != current["spans"] or current["excerpt"] != hit["excerpt"][:500]:
        raise fail("SOURCE_CHANGED", 409)
    return dict(**current, id=ref, label=f"Trang {hit['page_number']}")


def card(c: Any, s: Chat, ctx: Any, card_id: str) -> Row:
    row = one(
        c,
        "SELECT id,message_id,citation_id FROM chat_evidence WHERE id=%s AND owner_id=%s",
        (card_id, ctx.user.id),
    )
    hit = citation(c, s, ctx, row["message_id"], row["citation_id"])
    return dict(**row, text=hit["excerpt"], label=f"{hit['title']} · Trang {hit['page_number']}")


@router.post("/evidence")
def save(s: Service, ctx: AuthCtxDep, key: Key, body: Evidence) -> Row:
    with s.db.transaction() as c:
        one(c, "SELECT id FROM users WHERE id=%s FOR NO KEY UPDATE", (ctx.user.id,))
        prev = c.execute(
            "SELECT id FROM chat_evidence WHERE owner_id=%s AND message_id=%s AND citation_id=%s",
            (ctx.user.id, body.message_id, body.citation_id),
        ).fetchone()
        eid, old = claim(c, ctx, key, "save", body.model_dump(), s.now(), prev[0] if prev else None)
        if not old and not prev:
            row = one(
                c,
                "SELECT t.temporary FROM chat_conversations t JOIN chat_messages m ON m.conversation_id=t.id WHERE t.owner_id=%s AND m.id=%s",
                (ctx.user.id, body.message_id),
            )
            if row["temporary"]:
                raise fail("TEMPORARY_CHAT", 409)
            c.execute(
                "INSERT INTO chat_evidence VALUES(%s,%s,%s,%s)",
                (eid, ctx.user.id, body.message_id, body.citation_id),
            )
        return card(c, s, ctx, eid)


@router.get("/evidence")
def evidence(s: Service, ctx: AuthCtxDep) -> Row:
    with s.db.connect() as c:
        ids = c.execute(
            "SELECT id FROM chat_evidence WHERE owner_id=%s ORDER BY id", (ctx.user.id,)
        ).fetchall()
        return dict(items=[card(c, s, ctx, row[0]) for row in ids])


@router.delete("/evidence/{eid}")
def forget(s: Service, ctx: AuthCtxDep, key: Key, eid: str) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "forget:" + eid, {}, s.now())
        if not old:
            one(c, "DELETE FROM chat_evidence WHERE id=%s AND owner_id=%s RETURNING id", (eid, ctx.user.id))
    return dict(ok=True)


def exercise(item: Row) -> Row:
    text = item["text"]
    found = re.search(r"\d+(?:[.,]\d+)*|\w{4,}", text)
    if not found:
        raise fail("NO_EXERCISE", 422)
    start, end = found.span()
    return dict(
        id=item["id"],
        prompt="Điền vào chỗ trống · " + text[:start] + "____" + text[end:],
        answer=text[start:end],
        explanation=item["label"] + " · " + text,
    )


@router.post("/study")
def study(s: Service, ctx: AuthCtxDep, key: Key, body: Study) -> Row:
    with s.db.transaction() as c:
        claim(c, ctx, key, "study", body.model_dump(), s.now())
        items = [card(c, s, ctx, i) for i in dict.fromkeys(body.ids)]
        return dict(matrix=items, questions=[exercise(i) for i in items])


class QuickCheckChoice(Strict):
    choice: int = Field(ge=0, le=5)


@router.get("/conversations/{cid}/messages/{mid}/quick-check-choices")
def quick_check_choices(s: Service, ctx: AuthCtxDep, cid: str, mid: str) -> Row:
    with s.db.connect() as c:
        conversation(c, ctx, cid, s.now())
        message = one(c, "SELECT run_id FROM chat_messages WHERE id=%s AND conversation_id=%s AND role='assistant'", (mid, cid))
        check_sources(c, s.search, ctx, message["run_id"])
        return {"choices": dict(c.execute(
            "SELECT block_id,choice FROM chat_quick_check_choices WHERE conversation_id=%s AND message_id=%s",
            (cid, mid),
        ).fetchall())}


@router.put("/conversations/{cid}/messages/{mid}/quick-check-choices/{block_id}")
def choose_quick_check(s: Service, ctx: AuthCtxDep, cid: str, mid: str, block_id: str, body: QuickCheckChoice) -> Row:
    with s.db.transaction() as c:
        conversation(c, ctx, cid, s.now(), lock=True)
        message = one(c, """SELECT m.blocks,m.run_id FROM chat_messages m
            JOIN chat_runs r ON r.id=m.run_id WHERE m.id=%s AND m.conversation_id=%s
            AND m.role='assistant' AND r.state='completed' AND r.coverage->'reader_rc2'='true'::jsonb""", (mid, cid))
        block = next((b for b in message["blocks"] if b["block_id"] == block_id and b["kind"] == "quick_check"), None)
        if not block:
            raise fail()
        check_sources(c, s.search, ctx, message["run_id"])
        check = QuickCheck.from_block(block)
        if body.choice >= len(check.answers):
            raise fail("INVALID_SELECTION", 422)
        c.execute(
            """INSERT INTO chat_quick_check_choices VALUES(%s,%s,%s,%s)
            ON CONFLICT(message_id,block_id) DO NOTHING""", (cid, mid, block_id, body.choice),
        )
        saved = one(c, "SELECT choice FROM chat_quick_check_choices WHERE message_id=%s AND block_id=%s",
                    (mid, block_id))["choice"]
        return dict(choice=saved, passed=saved == check.correct)


@router.post("/study/{eid}")
def attempt(s: Service, ctx: AuthCtxDep, key: Key, eid: str, body: Attempt) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "attempt:" + eid, body.model_dump(), s.now())
        q = exercise(card(c, s, ctx, eid))
        correct = body.answer.casefold() == q["answer"].casefold()
        if not old:
            c.execute(
                """INSERT INTO chat_progress VALUES(%s,%s,1,%s) ON CONFLICT(owner_id,card_id)
            DO UPDATE SET attempts=chat_progress.attempts+1,correct=chat_progress.correct+EXCLUDED.correct""",
                (ctx.user.id, eid, int(correct)),
            )
        return dict(
            **q,
            passed=correct,
            progress=one(
                c,
                "SELECT attempts,correct FROM chat_progress WHERE owner_id=%s AND card_id=%s",
                (ctx.user.id, eid),
            ),
        )


@router.delete("/study/{eid}")
def reset(s: Service, ctx: AuthCtxDep, key: Key, eid: str) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "reset:" + eid, {}, s.now())
        if not old:
            c.execute("DELETE FROM chat_progress WHERE owner_id=%s AND card_id=%s", (ctx.user.id, eid))
        return dict(ok=True)


def install(app: FastAPI) -> None:
    from .attachments import files

    app.state.chat = Chat(app.state.ai_gateway, app.state.retrieval)
    app.include_router(router)
    app.include_router(files)

    @app.get("/api/admin/feedback", dependencies=[Depends(require_roles("admin"))])
    def inbox(db: DbDep) -> Row:
        with db.connect() as c:
            return dict(
                items=[
                    dict(r)
                    for r in c.execute(
                        "SELECT id,category,body AS text,status,created_at FROM chat_feedback ORDER BY created_at DESC LIMIT 100"
                    )
                ]
            )
