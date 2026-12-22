"""Access, idempotency and private state. All mutations serialize per account."""

from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from backend.qa.evidence import authorize, digest, load
from backend.qa.schemas import Selection

Row = dict[str, Any]
ACTIVE = ("pending", "running", "awaiting_approval")


def new() -> str:
    return uuid4().hex


def fail(code: str = "RESOURCE_NOT_FOUND", status: int = 404) -> HTTPException:
    msg = {
        "MEMORY_DISABLED": "Hãy bật bộ nhớ trước khi lưu sở thích.",
        "MEMORY_CAPACITY_EXCEEDED": "Bộ nhớ đã đầy. Bạn vẫn có thể trò chuyện.",
        "REVISION_CONFLICT": "Dữ liệu đã thay đổi. Hãy tải lại.",
        "SOURCE_CHANGED": "Nguồn đã thay đổi. Vui lòng chọn lại.",
        "SANDBOX_UNAVAILABLE": "Dịch vụ xử lý tệp chưa sẵn sàng.",
        "IDEMPOTENCY_CONFLICT": "Khóa yêu cầu đã được sử dụng.",
        "REASONING_UNSUPPORTED": "Mô hình chưa hỗ trợ mức suy luận này.",
    }
    return HTTPException(
        status, detail=dict(code=code, message=msg.get(code, "Không thể thực hiện yêu cầu."))
    )


def one(c: Any, sql: str, args: tuple) -> Row:
    row = c.execute(sql, args).fetchone()
    if not row:
        raise fail()
    return dict(row)


def claim(
    c: Any, ctx: Any, key: str, route: str, body: Any, now: int, resource: str | None = None
) -> tuple[str, bool]:
    uid = ctx.user.id
    one(
        c,
        "SELECT id FROM users WHERE id=%s AND status='active' AND permission_version=%s FOR NO KEY UPDATE",
        (uid, ctx.user.permission_version),
    )
    fp = digest([route, body])
    prev = c.execute(
        "SELECT resource,fingerprint FROM chat_requests WHERE owner_id=%s AND key=%s", (uid, key)
    ).fetchone()
    if prev:
        if prev[1] != fp:
            raise fail("IDEMPOTENCY_CONFLICT", 409)
        return prev[0], True
    if (
        c.execute(
            "SELECT count(*) FROM chat_requests WHERE owner_id=%s AND created_at>%s", (uid, now - 60)
        ).fetchone()[0]
        >= 90
    ):
        raise fail("RATE_LIMIT", 429)
    resource = resource or new()
    c.execute("INSERT INTO chat_requests VALUES (%s,%s,%s,%s,%s)", (uid, key, fp, resource, now))
    return resource, False


def event(
    c: Any, rid: str, *types: str, step_id: int | None = None,
    duration_ms: int | None = None, sources_count: int | None = None, page_number: int | None = None,
) -> None:
    for name in types:
        c.execute(
            """INSERT INTO chat_events(run_id,kind,step_id,duration_ms,sources_count,page_number)
               VALUES(%s,%s,%s,%s,%s,%s)""",
            (rid, name, step_id, duration_ms, sources_count, page_number),
        )


def conversation(c: Any, ctx: Any, cid: str, now: int, lock: bool = False) -> Row:
    return one(
        c,
        """SELECT id,title,title_source,title_version,revision,pinned,archived,temporary,updated_at,last_message_id,
        (SELECT id FROM chat_runs r WHERE r.conversation_id=t.id AND state IN ('pending','running','awaiting_approval')) active_run_id
        FROM chat_conversations t WHERE id=%s AND owner_id=%s AND (NOT temporary OR session_id=%s)
        AND (expires_at IS NULL OR expires_at>%s)"""
        + (" FOR UPDATE" if lock else ""),
        (cid, ctx.user.id, ctx.session.id, now),
    )


def memory(c: Any, uid: str, limit: int) -> Row:
    row = c.execute("SELECT enabled,revision FROM chat_preferences WHERE owner_id=%s", (uid,)).fetchone()
    items = [
        dict(r)
        for r in c.execute("SELECT id,body AS text FROM chat_memory WHERE owner_id=%s ORDER BY id", (uid,))
    ]
    return dict(
        enabled=row[0] if row else False,
        revision=row[1] if row else 0,
        items=items,
        limit_chars=limit,
        used_chars=sum(len(x["text"]) for x in items),
        item_limit=500,
    )


def change_memory(c: Any, ctx: Any, body: Any, key: str, action: str, item: str, now: int, limit: int) -> Row:
    uid = ctx.user.id
    mid, again = claim(c, ctx, key, action + ":" + item, body.model_dump(), now)
    c.execute("INSERT INTO chat_preferences(owner_id) VALUES(%s) ON CONFLICT DO NOTHING", (uid,))
    one(c, "SELECT revision FROM chat_preferences WHERE owner_id=%s FOR UPDATE", (uid,))
    data = memory(c, uid, limit)
    if again:
        return data
    if body.revision != data["revision"]:
        raise fail("REVISION_CONFLICT", 409)
    if action == "preferences":
        c.execute("UPDATE chat_preferences SET enabled=%s WHERE owner_id=%s", (body.enabled, uid))
    elif action == "clear":
        c.execute("DELETE FROM chat_memory WHERE owner_id=%s", (uid,))
    elif action == "remove":
        one(c, "DELETE FROM chat_memory WHERE owner_id=%s AND id=%s RETURNING id", (uid, item))
    else:
        if not data["enabled"]:
            raise fail("MEMORY_DISABLED", 409)
        old = (
            one(c, "SELECT body FROM chat_memory WHERE id=%s AND owner_id=%s", (item, uid))["body"]
            if item
            else ""
        )
        delta = len(body.text) - len(old)
        if delta > 0 and data["used_chars"] + delta > limit:
            raise fail("MEMORY_CAPACITY_EXCEEDED", 409)
        if item:
            c.execute("UPDATE chat_memory SET body=%s WHERE owner_id=%s AND id=%s", (body.text, uid, item))
        else:
            c.execute("INSERT INTO chat_memory VALUES(%s,%s,%s)", (mid, uid, body.text))
    c.execute("UPDATE chat_preferences SET revision=revision+1 WHERE owner_id=%s", (uid,))
    return memory(c, uid, limit)


def check_sources(c: Any, search: Any, ctx: Any, rid: str) -> dict[str, Row]:
    refs = c.execute("SELECT * FROM chat_sources WHERE run_id=%s ORDER BY id", (rid,)).fetchall()
    hits = {}
    versions = {}
    for row in refs:
        v = row["version_id"]
        if v not in versions:
            versions[v] = authorize(search, c, ctx, v)
        if versions[v]["content_hash"] != row["revision"]:
            raise fail("SOURCE_CHANGED", 409)
        hit = load(c, v, [Selection.model_validate(row["ref"])])[0]
        if digest(hit) != row["digest"]:
            raise fail("SOURCE_CHANGED", 409)
        hits[row["id"]] = hit
    return hits


def save_source(c: Any, rid: str, citation: str, version: str, revision: str, ref: Row, hit: Row) -> None:
    c.execute(
        "INSERT INTO chat_sources VALUES(%s,%s,%s,%s,%s,%s)",
        (rid, citation, version, revision, Jsonb(ref), digest(hit)),
    )


def complete(
    c: Any, run: Row, now: int, state: str, blocks: list[Row] | None = None, reason: str | None = None
) -> None:
    rid, cid = run["id"], run["conversation_id"]
    if not c.execute(
        "UPDATE chat_runs SET state=%s,reason=%s WHERE id=%s AND state=ANY(%s) RETURNING id",
        (state, reason, rid, list(ACTIVE)),
    ).fetchone():
        return
    if blocks:
        mid = new()
        c.execute(
            """INSERT INTO chat_messages(id,conversation_id,run_id,parent_message_id,role,body,blocks,created_at)
          SELECT %s,%s,%s,id,'assistant',%s,%s,%s FROM chat_messages WHERE run_id=%s AND role='user'""",
            (mid, cid, rid, "\n\n".join(b["fallback"] for b in blocks), Jsonb(blocks), now, rid),
        )
        c.execute(
            "UPDATE chat_conversations SET last_message_id=%s,revision=revision+1 WHERE id=%s", (mid, cid)
        )
        event(c, rid, "message.block")
        if any(b["citation_ids"] for b in blocks):
            event(c, rid, "citation.ready")
    event(
        c,
        rid,
        "usage.updated",
        "conversation.updated",
        "run." + ("completed" if state == "insufficient_evidence" else state),
    )
