from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile

from backend.security import AuthCtxDep, verify_csrf

from .router import Key, Service, access
from .sandbox import fingerprint, inspect
from .schemas import LIMITS
from .service import live
from .store import Row, claim, conversation, fail, one

files = APIRouter(prefix="/api/chat/attachments", dependencies=[Depends(verify_csrf), Depends(access)])


@files.post("")
def upload(s: Service, ctx: AuthCtxDep, key: Key, file: Annotated[UploadFile, File()]) -> Row:
    if not s.features()["attachments"]:
        raise fail("SANDBOX_UNAVAILABLE", 503)
    data = file.file.read(LIMITS["image_bytes"] + 1)
    if len(data) > LIMITS["image_bytes"]:
        raise fail("IMAGE_TOO_LARGE", 413)
    if not data:
        raise fail("INVALID_IMAGE", 422)
    uid = ctx.user.id
    with s.db.transaction() as c:
        aid, old = claim(c, ctx, key, "attachment", fingerprint(data), s.now())
        if old:
            row = one(
                c,
                "SELECT id,width,height,size,conversation_id FROM chat_attachments WHERE owner_id=%s AND id=%s",
                (uid, aid),
            )
            cid = row.pop("conversation_id")
            if cid:
                conversation(c, ctx, cid, s.now())
            return dict(**row, mime="image/png")
    try:
        result, w, h = inspect(s.db, uid, aid, data)
        with s.db.transaction() as c:
            live(c, ctx, s.now())
            c.execute(
                """INSERT INTO chat_attachments(id,owner_id,created_at,width,height,size,data)
                 VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                (aid, uid, s.now(), w, h, max(len(data), len(result)), result),
            )
        return dict(id=aid, width=w, height=h, size=max(len(data), len(result)), mime="image/png")
    finally:
        with s.db.transaction() as c:
            c.execute("DELETE FROM chat_jobs WHERE id=%s AND owner_id=%s", (aid, uid))


@files.get("/{aid}")
def get_file(s: Service, ctx: AuthCtxDep, aid: str) -> Response:
    with s.db.connect() as c:
        row = one(
            c,
            """SELECT conversation_id,data FROM chat_attachments WHERE id=%s AND owner_id=%s
            AND (conversation_id IS NOT NULL OR created_at>%s)""",
            (aid, ctx.user.id, s.now() - 3600),
        )
        if row["conversation_id"]:
            conversation(c, ctx, row["conversation_id"], s.now())
        return Response(bytes(row["data"]), media_type="image/png")


@files.delete("/{aid}")
def remove(s: Service, ctx: AuthCtxDep, key: Key, aid: str) -> Row:
    with s.db.transaction() as c:
        _, old = claim(c, ctx, key, "drop-file:" + aid, {}, s.now())
        if not old:
            one(
                c,
                "DELETE FROM chat_attachments WHERE id=%s AND owner_id=%s AND conversation_id IS NULL RETURNING id",
                (aid, ctx.user.id),
            )
    return dict(ok=True)
