"""Role-based workspace APIs with strict server-side authorization and audit logging."""

from __future__ import annotations

import time
import re
import time
from dataclasses import asdict
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException

from lexora_web.database import LexoraDatabase, StaffGrantRecord, UserRecord
from lexora_web.ai.repository import TokenLedgerRepository
from lexora_web.releases_service import lookup_latest_release
from lexora_web.library.repository import LibraryRepository
from lexora_web.library.service import telemetry
from lexora_web.security import (
    AuthCtxDep,
    AuthenticatedContext,
    DbDep,
    SettingsDep,
    require_roles,
    require_staff_scope,
    verify_csrf,
)

workspaces_router = APIRouter(prefix="/api", tags=["workspaces"])

AdminDep = Annotated[AuthenticatedContext, Depends(require_roles("admin"))]
StaffOrAdminDep = Annotated[AuthenticatedContext, Depends(require_roles("staff", "admin"))]
OpsAlertsDep = Annotated[AuthenticatedContext, Depends(require_staff_scope("ops_alerts"))]

PLANS: list[dict[str, Any]] = [
    {"code": code, "name": name, "tokens": tokens, "pro_tokens": pro, "ultra_tokens": ultra}
    for code, name, tokens, pro, ultra in [
        ("free", "Free", 200_000, 0, 0),
        ("plus", "Plus", 800_000, 0, 0),
        ("pro", "Pro", 2_000_000, 100_000, 0),
        ("ultra", "Ultra", 10_000_000, 400_000, 100_000),
    ]
]

MODELS: list[dict[str, str]] = [
    {"name": "Lexora AI", "model": "gpt-6-luna"},
    {"name": "Lexora AI Pro", "model": "gpt-6.1-terra"},
    {"name": "Lexora AI Ultra", "model": "gpt-6.2-sol"},
]


def public_user(user: UserRecord) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role,
        "status": user.status,
        "plan_code": user.plan_code,
    }


def grant_summary(grant: StaffGrantRecord) -> dict[str, Any]:
    status = (
        "revoked"
        if grant.revoked_at is not None
        else ("expired" if grant.expires_at <= time.time() else "active")
    )
    return {**asdict(grant), "status": status}


def audit(
    db: LexoraDatabase,
    ctx: AuthenticatedContext,
    action: str,
    resource: str,
    decision: str = "allow",
    metadata: dict[str, Any] | None = None,
) -> None:
    db.log_audit(
        actor_user_id=ctx.user.id,
        actor_role=ctx.user.role,
        action=action,
        resource=resource,
        decision=decision,
        reason=action,
        metadata=metadata,
    )


@workspaces_router.get("/user/workspace")
def user_workspace(
    ctx: AuthCtxDep,
    db: DbDep,
    settings: SettingsDep,
) -> dict[str, Any]:
    plan = next((p for p in PLANS if p["code"] == ctx.user.plan_code), PLANS[0])
    quota = TokenLedgerRepository(db, settings).get_quota_summary(ctx.user)
    return {
        "user": public_user(ctx.user),
        "plan": {**plan, **{key: quota[key] for key in (
            'used_tokens', 'held_tokens', 'available_tokens', 'subsidized_tokens', 'billing_period')},
            "is_sample_data": False},
        "models": [
            {
                **m,
                "enabled": i == 0
                or (i == 1 and int(plan["pro_tokens"]) > 0)
                or (i == 2 and int(plan["ultra_tokens"]) > 0),
            }
            for i, m in enumerate(MODELS)
        ],
        "notebooks": LibraryRepository(db).listing("notebook", ctx.user, limit=None, owned_only=True)[0],
        "documents": LibraryRepository(db).listing("document", ctx.user, limit=None, owned_only=True)[0],
        "desktop_release": lookup_latest_release(
            db,
            settings,
            os="windows",
            arch="x64",
            channel="stable",
            current_version="1.2.0",
        ),
    }


@workspaces_router.get("/staff/workspace")
def staff_workspace(
    ctx: StaffOrAdminDep,
    db: DbDep,
) -> dict[str, Any]:
    if ctx.user.role == "staff" and not ctx.active_grants:
        audit(db, ctx, "staff.workspace", "/api/staff/workspace", "deny")
        raise HTTPException(
            403,
            detail={
                "code": "staff_scope_denied",
                "message": "Tài khoản nhân viên chưa có quyền hợp lệ hoặc quyền đã hết hạn.",
            },
        )
    scopes = {g.scope for g in ctx.active_grants}
    if ctx.user.role == "admin":
        scopes = {"support_tickets", "ops_queue", "ops_alerts", "eval_samples"}
    sections: dict[str, list[dict[str, Any]]] = {}
    if "support_tickets" in scopes:
        ids = sorted(
            {t for g in ctx.active_grants if g.scope == "support_tickets" for t in g.ticket_ids}
        )
        sections["support_tickets"] = [
            {"id": t, "status": "Chờ xử lý", "is_sample_data": True} for t in ids
        ]
    if "ops_queue" in scopes:
        sections["ops_queue"] = [
            {"id": "P0-J01", "status": "Đang chờ", "is_sample_data": True}
        ]
    if "ops_alerts" in scopes:
        sections["ops_alerts"] = [
            {"id": "P0-A01", "status": "Cần kiểm tra", "is_sample_data": True}
        ]
    if "eval_samples" in scopes:
        sections["eval_samples"] = [
            {"id": "P0-E01", "status": "Cần đánh giá", "is_sample_data": True}
        ]
    return {
        "active_grants": [grant_summary(g) for g in ctx.active_grants],
        "sections": sections,
    }


@workspaces_router.post(
    "/staff/alerts/{alert_id}/ack",
    dependencies=[Depends(verify_csrf)],
)
def ack_alert(
    alert_id: str,
    ctx: OpsAlertsDep,
    db: DbDep,
) -> dict[str, Any]:
    if alert_id != "P0-A01":
        raise HTTPException(
            404,
            detail={"code": "alert_not_found", "message": "Không có cảnh báo."},
        )
    audit(db, ctx, "staff.alert.ack", alert_id)
    return {"id": alert_id, "status": "acknowledged", "is_sample_data": True}


@workspaces_router.get("/admin/overview")
def overview(_ctx: AdminDep, settings: SettingsDep, db: DbDep) -> dict[str, Any]:
    with db.connect() as conn:
        document_count = conn.execute("SELECT COUNT(*) FROM documents WHERE status!='archived'").fetchone()[0]
        job_count = conn.execute("SELECT COUNT(*) FROM ingestion_jobs WHERE status IN ('queued','running','retry_wait')").fetchone()[0]
    return {
        "status": "ok",
        "service_mode": settings.service_mode,
        "metrics": {"documents": document_count, "jobs": job_count, "is_sample_data": False},
        "telemetry": telemetry(db),
        "plans": PLANS,
        "is_sample_data": False,
    }


@workspaces_router.get("/admin/users")
def users(_ctx: AdminDep, db: DbDep) -> dict[str, Any]:
    return {"users": [public_user(u) for u in db.list_users()]}


@workspaces_router.get("/admin/staff-grants")
def staff_grants(_ctx: AdminDep, db: DbDep) -> dict[str, Any]:
    return {"grants": [grant_summary(g) for g in db.list_staff_grants()]}


@workspaces_router.post(
    "/admin/staff-grants/{grant_id}/revoke",
    dependencies=[Depends(verify_csrf)],
)
def revoke_grant(
    grant_id: str,
    ctx: AdminDep,
    db: DbDep,
) -> dict[str, Any]:
    before = next((grant_summary(g) for g in db.list_staff_grants() if g.id == grant_id), None)
    grant = db.revoke_staff_grant(grant_id)
    if grant is None:
        raise HTTPException(
            404,
            detail={"code": "grant_not_found", "message": "Không tìm thấy quyền."},
        )
    after = grant_summary(grant)
    audit(
        db,
        ctx,
        "admin.staff_grant.revoke",
        grant_id,
        metadata={"before": before, "after": after},
    )
    return after


def _list_model_mappings(db: Any) -> list[dict[str, Any]]:
    overrides: dict[str, dict[str, Any]] = {}
    with db.connect() as conn:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS admin_model_mappings (
                name TEXT PRIMARY KEY,
                model TEXT NOT NULL,
                provider TEXT NOT NULL DEFAULT 'OpenAI',
                updated_at INTEGER NOT NULL,
                updated_by TEXT
            )"""
        )
        for row in conn.execute(
            "SELECT name, model, provider, updated_at, updated_by FROM admin_model_mappings"
        ).fetchall():
            overrides[row["name"]] = dict(row)
    result: list[dict[str, Any]] = []
    min_plans = {"Lexora AI": "Free", "Lexora AI Pro": "Pro", "Lexora AI Ultra": "Ultra"}
    for base in MODELS:
        ov = overrides.get(base["name"])
        result.append(
            {
                "name": base["name"],
                "model": ov["model"] if ov else base["model"],
                "provider": ov["provider"] if ov else "OpenAI",
                "minimum_plan": min_plans.get(base["name"], "Free"),
                "updated_at": ov["updated_at"] if ov else None,
            }
        )
    return result


@workspaces_router.get("/admin/models")
def models(_ctx: AdminDep, db: DbDep) -> dict[str, Any]:
    return {"models": _list_model_mappings(db)}


@workspaces_router.post(
    "/admin/models/mapping",
    dependencies=[Depends(verify_csrf)],
)
def update_model_mapping(
    payload: dict[str, Any],
    ctx: AdminDep,
    db: DbDep,
) -> dict[str, Any]:
    name = str(payload.get("name") or "").strip()
    model = str(payload.get("model") or "").strip()
    provider = str(payload.get("provider") or "OpenAI").strip() or "OpenAI"
    allowed_names = {m["name"] for m in MODELS}
    if name not in allowed_names:
        raise HTTPException(
            400,
            detail={"code": "invalid_model_slot", "message": "Tên mô hình Lexora không hợp lệ."},
        )
    if not re.fullmatch(r"[A-Za-z0-9._:/-]{2,80}", model):
        raise HTTPException(
            400,
            detail={"code": "invalid_model_id", "message": "Mã mô hình provider không hợp lệ (2–80 ký tự chữ/số/.-_:)."},
        )
    before = next((m for m in _list_model_mappings(db) if m["name"] == name), None)
    now = int(time.time())
    with db.connect() as conn:
        conn.execute(
            """INSERT INTO admin_model_mappings (name, model, provider, updated_at, updated_by)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(name) DO UPDATE SET
                 model = excluded.model,
                 provider = excluded.provider,
                 updated_at = excluded.updated_at,
                 updated_by = excluded.updated_by""",
            (name, model, provider[:40], now, ctx.user.id),
        )
        conn.commit()
    after_list = _list_model_mappings(db)
    after = next((m for m in after_list if m["name"] == name), None)
    audit(
        db,
        ctx,
        "admin.models.mapping",
        name,
        metadata={"before": before, "after": after},
    )
    return {"models": after_list, "updated": after}


@workspaces_router.get("/admin/releases")
def releases(_ctx: AdminDep, db: DbDep) -> dict[str, Any]:
    return {"releases": [asdict(r) for r in db.list_releases()]}


@workspaces_router.get("/admin/audit-logs")
def audit_logs(_ctx: AdminDep, db: DbDep) -> dict[str, Any]:
    return {"logs": db.list_audit_logs()}
