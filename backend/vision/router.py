from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.ai.repository import LedgerError
from backend.ai.router import http_error
from backend.security import AuthCtxDep, verify_csrf

from .pages import Row
from .service import Vision, error

router = APIRouter(prefix="/api", tags=["vision"])
write = [Depends(verify_csrf)]


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    region_id: str = Field(pattern=r"^[1-9][0-9]{0,7}-[a-f0-9]{48}$")


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    confirmed: bool


class Create(Confirmation, Selection):
    estimate_id: str = Field(pattern=r"^[0-9]{1,12}\.[a-f0-9]{64}$")


def service(request: Request) -> Vision:
    result: Vision = request.app.state.vision
    return result


@router.get("/document-versions/{v}/vision")
def status(v: str, request: Request, ctx: AuthCtxDep, start: int = Query(default=1, ge=1)) -> Row:
    return service(request).status(ctx, v, start)


@router.post("/document-versions/{v}/vision-estimate", dependencies=write)
def estimate(v: str, body: Selection, request: Request, ctx: AuthCtxDep) -> Row:
    return service(request).estimate(ctx, v, body.region_id)


@router.post("/document-versions/{v}/vision-jobs", dependencies=write)
def create(
    v: str,
    body: Create,
    request: Request,
    ctx: AuthCtxDep,
    key: Annotated[str, Header(alias="Idempotency-Key", pattern=r"^[!-~]{1,240}$")],
) -> Row:
    if not body.confirmed:
        raise error("VISION_CONSENT_REQUIRED", 422)
    try:
        return service(request).create(ctx, v, body.region_id, body.estimate_id, key)
    except LedgerError as exc:
        raise http_error(exc) from exc


@router.get("/vision-jobs/{job_id}")
def read(job_id: str, request: Request, ctx: AuthCtxDep) -> Row:
    return service(request).read(ctx, job_id)


@router.post("/vision-jobs/{job_id}/cancel", dependencies=write)
def cancel(job_id: str, request: Request, ctx: AuthCtxDep) -> Row:
    vision = service(request)
    vision.read(ctx, job_id)
    vision.gateway.cancel_operation(ctx.user, job_id)
    return vision.read(ctx, job_id)


@router.post("/vision-jobs/{job_id}/review", dependencies=write)
def review(job_id: str, body: Confirmation, request: Request, ctx: AuthCtxDep) -> Row:
    if not body.confirmed:
        raise error("REVIEW_REQUIRED", 422)
    return service(request).review(ctx, job_id)
