"""Authenticated HTTP boundary for the local AI gateway."""
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request

from backend.security import AuthCtxDep, DbDep, SettingsDep, verify_csrf

from .repository import LedgerError, TokenLedgerRepository
from .schemas import CreateAiOperationRequest, DailyUsageResponse, QuotaSummaryResponse, UsageHistoryResponse

ai_router = APIRouter(prefix='/api', tags=['ai'])


def authorize(request: Request, ctx: Any, db: Any) -> None:
    if ctx.user.role != 'user' or ctx.user.status != 'active':
        db.log_audit(actor_user_id=ctx.user.id, actor_role=ctx.user.role, action='ai.authorize',
                     resource=request.url.path, decision='deny', reason='OWNER_ONLY')
        raise HTTPException(403, detail={'code': 'OWNER_ONLY', 'message': 'Chỉ chủ sở hữu được truy cập.'})


def http_error(exc: LedgerError) -> HTTPException:
    return HTTPException(exc.status_code, detail={'code': exc.code, 'message': exc.message})


@ai_router.get('/user/quota', response_model=QuotaSummaryResponse)
def quota(request: Request, ctx: AuthCtxDep, db: DbDep, settings: SettingsDep) -> dict[str, Any]:
    authorize(request, ctx, db)
    try:
        return TokenLedgerRepository(db, settings).get_quota_summary(ctx.user)
    except LedgerError as exc:
        raise http_error(exc) from exc


@ai_router.get('/user/usage', response_model=UsageHistoryResponse)
def usage(request: Request, ctx: AuthCtxDep, db: DbDep, settings: SettingsDep,
          billing_period: Annotated[str | None, Query(pattern=r'^\d{4}-(0[1-9]|1[0-2])$')] = None,
          limit: Annotated[int, Query(ge=1, le=200)] = 50,
          offset: Annotated[int, Query(ge=0)] = 0) -> dict[str, Any]:
    authorize(request, ctx, db)
    result = TokenLedgerRepository(db, settings).list_operations(
        ctx.user.id, billing_period=billing_period, limit=limit, offset=offset)
    # Financial history is not a transcript. Keep old package totals even
    # when a private answer or the underlying document no longer exists.
    for op in result['operations']:
        if op['operation_type'] == 'qa':
            op.update(result_text=None, document_id='', document_version_id='', scope='')
    return result


@ai_router.get('/ai/operations', response_model=UsageHistoryResponse)
def list_ai_operations(request: Request, ctx: AuthCtxDep, db: DbDep, settings: SettingsDep,
                       billing_period: Annotated[str | None, Query(pattern=r'^\d{4}-(0[1-9]|1[0-2])$')] = None,
                       limit: Annotated[int, Query(ge=1, le=200)] = 50,
                       offset: Annotated[int, Query(ge=0)] = 0) -> dict[str, Any]:
    return usage(request, ctx, db, settings, billing_period, limit, offset)


@ai_router.get('/user/usage/daily', response_model=DailyUsageResponse)
def daily_usage(request: Request, ctx: AuthCtxDep, db: DbDep, settings: SettingsDep,
                days: Annotated[int, Query(ge=1, le=366)] = 84) -> dict[str, Any]:
    authorize(request, ctx, db)
    return dict(days=TokenLedgerRepository(db, settings).daily_usage(ctx.user.id, days))


@ai_router.post('/ai/operations', dependencies=[Depends(verify_csrf)])
def create(request: Request, ctx: AuthCtxDep, db: DbDep, body: CreateAiOperationRequest,
           idempotency_key: Annotated[str, Header(alias='Idempotency-Key', min_length=1, max_length=240)]
           ) -> dict[str, Any]:
    authorize(request, ctx, db)
    try:
        result = request.app.state.ai_gateway.create_and_dispatch(
            ctx.user, **{**body.model_dump(), 'client_source': 'web'}, idempotency_key=idempotency_key, request=request)
        if isinstance(result, tuple):
            operation, reused = result
            return {**operation, 'reused': reused}
        return result
    except LedgerError as exc:
        raise http_error(exc) from exc


def owned_operation(request: Request, ctx: Any, db: Any, settings: Any, operation_id: str) -> dict:
    authorize(request, ctx, db)
    op = TokenLedgerRepository(db, settings).get_operation(ctx.user.id, operation_id)
    if op is None:
        db.log_audit(actor_user_id=ctx.user.id, actor_role=ctx.user.role, action='ai.authorize',
                     resource=request.url.path, decision='deny', reason='OPERATION_NOT_FOUND')
        raise HTTPException(404, detail={'code': 'OPERATION_NOT_FOUND', 'message': 'Không tìm thấy thao tác AI.'})
    if op['operation_type'] == 'chat':
        return op
    # Reuse library policy to enforce document permission revocation.
    request.app.state.library.policy.authorize(
        request, ctx, 'document_version', op['document_version_id'], owner_only=op['operation_type'] == 'translate')
    return op


@ai_router.get('/ai/operations/{operation_id}')
def operation(operation_id: str, request: Request, ctx: AuthCtxDep, db: DbDep,
              settings: SettingsDep) -> dict[str, Any]:
    return owned_operation(request, ctx, db, settings, operation_id)


@ai_router.post('/ai/operations/{operation_id}/cancel', dependencies=[Depends(verify_csrf)])
def cancel(operation_id: str, request: Request, ctx: AuthCtxDep, db: DbDep,
           settings: SettingsDep) -> dict[str, Any]:
    owned_operation(request, ctx, db, settings, operation_id)
    try:
        return request.app.state.ai_gateway.cancel_operation(ctx.user, operation_id)
    except LedgerError as exc:
        raise http_error(exc) from exc
