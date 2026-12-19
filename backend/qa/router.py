from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request, Response

from backend.ai.repository import LedgerError
from backend.ai.router import authorize, http_error
from backend.retrieval.schemas import Resolve
from backend.security import AuthCtxDep, DbDep, verify_csrf

from .evidence import error, location
from .schemas import Question

qa_router = APIRouter(prefix="/api/qa/answers", tags=["qa"])


@qa_router.post("", dependencies=[Depends(verify_csrf)])
def ask(
    request: Request,
    response: Response,
    ctx: AuthCtxDep,
    db: DbDep,
    body: Question,
    key: Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=240, pattern=r"^[!-~]+$")],
) -> dict[str, Any]:
    authorize(request, ctx, db)
    try:
        result: dict[str, Any] = request.app.state.qa.ask(ctx, body, key)
    except LedgerError as exc:
        raise http_error(exc) from exc
    if result["answer_status"] == "pending":
        response.status_code = 202
    return result


@qa_router.get("/{answer}")
def read(answer: str, request: Request, response: Response, ctx: AuthCtxDep, db: DbDep) -> dict[str, Any]:
    authorize(request, ctx, db)
    result: dict[str, Any] = request.app.state.qa.read(ctx, answer)
    if result["answer_status"] == "pending":
        response.status_code = 202
    return result


@qa_router.get("/{answer}/citations/{citation}")
def open_source(answer: str, citation: str, request: Request, ctx: AuthCtxDep, db: DbDep) -> dict[str, Any]:
    authorize(request, ctx, db)
    source = dict(request.app.state.qa.read(ctx, answer, citation=citation))
    ref = location(source)
    current = request.app.state.retrieval.resolve(
        ctx, Resolve(document_version_id=source["document_version_id"], **ref.model_dump())
    )
    if current["spans"] != source["spans"] or current["excerpt"] != source["excerpt"][:500]:
        raise error("SOURCE_CHANGED")
    return {**current, "label": source["label"], "id": citation}
