"""Admin-only operations API. No endpoint serializes keys or document contents."""
from __future__ import annotations

import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from backend.security import DbDep, SettingsDep, verify_csrf
from backend.workspaces_router import AdminDep, audit

from .keys import key_summary
from .service import AdminOpsService, window

admin_ops_router = APIRouter(prefix='/api/admin', tags=['admin-operations'])
TimeFilter = Annotated[int | None, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]


class ConfigureKeyRequest(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    alias: str = Field(min_length=1, max_length=64)
    enabled: bool
    confirmed: Literal[True]


class EvaluationRequest(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    fixture_id: str = Field(min_length=1, max_length=80)
    confirmed: Literal[True]


@admin_ops_router.get('/finops')
def finops(_ctx: AdminDep, db: DbDep, settings: SettingsDep,
           model: str | None = None, plan: str | None = None, status: str | None = None,
           provider: Literal['mock','luna'] | None = None,
           from_ts: TimeFilter = None, to_ts: TimeFilter = None,
           limit: Limit = 50, offset: Offset = 0) -> dict[str, Any]:
    return AdminOpsService(db, settings).finops(window(from_ts, to_ts), limit, offset,
        model_id=model, plan_code=plan, status=status,
        is_simulated=None if provider is None else int(provider == 'mock'))


@admin_ops_router.get('/monitoring')
def monitoring(_ctx: AdminDep, db: DbDep, settings: SettingsDep,
               from_ts: TimeFilter = None, to_ts: TimeFilter = None,
               limit: Limit = 50, offset: Offset = 0,
               actor_user_id: Annotated[str | None, Query(max_length=120)] = None,
               action: Annotated[str | None, Query(max_length=160)] = None,
               decision: Literal['allow', 'deny'] | None = None,
               job_id: Annotated[str | None, Query(max_length=120)] = None) -> dict[str, Any]:
    return AdminOpsService(db, settings).monitoring(window(from_ts, to_ts), limit, offset,
        actor_user_id=actor_user_id, action=action, decision=decision, job_id=job_id)


@admin_ops_router.get('/mlops')
def mlops(_ctx: AdminDep, db: DbDep, settings: SettingsDep,
          from_ts: TimeFilter = None, to_ts: TimeFilter = None,
          limit: Limit = 50, offset: Offset = 0) -> dict[str, Any]:
    return AdminOpsService(db, settings).mlops(window(from_ts, to_ts), limit, offset)


@admin_ops_router.post('/mlops/evaluations', dependencies=[Depends(verify_csrf)])
def evaluate(ctx: AdminDep, db: DbDep, settings: SettingsDep, body: EvaluationRequest) -> dict[str, Any]:
    result = AdminOpsService(db, settings).run_evaluation(body.fixture_id, ctx.user.id)
    audit(db, ctx, 'admin.mlops.evaluate', result['id'], metadata={
        'fixture_id': result['fixture_id'], 'fixture_version': result['fixture_version'],
        'status': result['status'], 'provider_mode': 'mock'})
    return result


@admin_ops_router.get('/provider-keys')
def provider_keys(_ctx: AdminDep, db: DbDep, settings: SettingsDep) -> dict[str, Any]:
    return {'updated_at': int(time.time()), **key_summary(db, settings)}


@admin_ops_router.post('/provider-keys/configure', dependencies=[Depends(verify_csrf)])
def configure_key(ctx: AdminDep, db: DbDep, settings: SettingsDep, body: ConfigureKeyRequest) -> dict[str, Any]:
    try:
        result = AdminOpsService(db, settings).configure_key(body.alias, body.enabled, ctx.user.id)
    except HTTPException as exc:
        # Never echo a rejected alias: a hostile client may submit a secret as its alias.
        audit(db, ctx, 'admin.provider_key.configure', 'luna', 'deny', metadata={'status_code': exc.status_code})
        raise
    audit(db, ctx, 'admin.provider_key.configure', 'luna', metadata={'alias': body.alias, 'enabled': body.enabled})
    return {'updated_at': int(time.time()), **result}


@admin_ops_router.get('/chat/metrics')
def chat_metrics(_ctx: AdminDep, db: DbDep, from_ts: TimeFilter = None,
                 to_ts: TimeFilter = None) -> dict[str, Any]:
    """One row per provider/graph version. Never expose conversations or source text."""
    period = window(from_ts, to_ts)
    with db.connect() as conn:
        stats = conn.execute("""
            SELECT r.simulated, r.model, r.graph_version, m.prompt_version,
                   count(*) AS runs, count(m.elapsed_ms) AS measured,
                   count(r.elapsed_ms) FILTER (WHERE r.options->>'mode'='analysis') AS analysis_jobs,
                   percentile_cont(0.95) WITHIN GROUP (ORDER BY r.elapsed_ms)
                     FILTER (WHERE r.options->>'mode'='analysis') AS analysis_p95_ms,
                   count(*) FILTER (WHERE r.state='failed') AS failed,
                   count(*) FILTER (WHERE r.state='cancelled') AS cancelled,
                   count(*) FILTER (WHERE r.state='insufficient_evidence') AS insufficient,
                   count(*) FILTER (WHERE r.reason='SOURCE_CHANGED') AS blocked_sources,
                   count(*) FILTER (WHERE o.status='unknown') AS unknown_billing,
                   count(*) FILTER (WHERE (r.coverage->>'truncated')::boolean) AS truncated,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY m.elapsed_ms) AS provider_p50_ms,
                   percentile_cont(0.95) WITHIN GROUP (ORDER BY m.elapsed_ms) AS provider_p95_ms
              FROM chat_runs r LEFT JOIN ai_operations o ON o.id=r.operation_id
              LEFT JOIN chat_meter m ON m.operation_id=r.operation_id
             WHERE r.created_at BETWEEN %s AND %s
             GROUP BY r.simulated, r.model, r.graph_version, m.prompt_version
             ORDER BY 1,2,3,4""", (period['from'], period['to'])).fetchall()
    return {'window': period, 'cohort': 'retained_chat_runs', 'items': [dict(row) for row in stats]}
