from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from lexora_web.library.policy import audit_denial
from lexora_web.security import AuthCtxDep, verify_csrf

from .schemas import Resolve, Search

router = APIRouter(prefix="/api/retrieval", tags=["retrieval"], dependencies=[Depends(verify_csrf)])


def run(request: Request, ctx: Any, body: Search | Resolve) -> dict[str, Any]:
    service = request.app.state.retrieval
    try:
        result: dict[str, Any] = (
            service.search(ctx, body) if isinstance(body, Search) else service.resolve(ctx, body)
        )
        return result
    except HTTPException as exc:
        detail: Any = exc.detail
        audit_denial(service.db, request, ctx, "retrieval", "scope", detail["code"])
        raise


@router.post("/search")
def search(request: Request, ctx: AuthCtxDep, body: Search) -> dict[str, Any]:
    return run(request, ctx, body)


@router.post("/resolve")
def resolve(request: Request, ctx: AuthCtxDep, body: Resolve) -> dict[str, Any]:
    return run(request, ctx, body)
