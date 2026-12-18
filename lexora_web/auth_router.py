"""OIDC Authorization Code + PKCE authentication & server-side session router."""

from __future__ import annotations

import secrets
import time
from typing import Annotated, Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

from lexora_web.config import WebSettings
from lexora_web.security import (
    AUTH_TX_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    AuthCtxDep,
    CsrfCtxDep,
    DbDep,
    SettingsDep,
    generate_pkce_pair,
    pkce_challenge_s256,
    sanitize_redirect_path,
    sign_hs256_jwt,
    verify_hs256_id_token,
)

auth_router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_session_cookies(
    response: RedirectResponse | JSONResponse,
    *,
    session_id: str,
    csrf_token: str,
    settings: WebSettings,
) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=settings.session_ttl_seconds,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    response.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")


def _clear_session_cookies(response: JSONResponse) -> None:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/")
    response.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")


@auth_router.get("/providers")
def list_auth_providers(
    settings: SettingsDep,
    db: DbDep,
) -> dict[str, Any]:
    """Return active auth mode and local dev identities (strictly disabled in production)."""
    dev_accounts: list[dict[str, str]] = []
    if settings.auth_mode == "dev_idp" and settings.env != "production":
        for user in db.list_users():
            grants = db.get_active_staff_grants(user.id) if user.role == "staff" else []
            grant_note = (
                f"{len(grants)} nhóm quyền đang hiệu lực"
                if user.role == "staff" and grants
                else ("Quyền nhân viên đã hết hạn" if user.role == "staff" else user.plan_code.upper())
            )
            dev_accounts.append(
                {
                    "email": user.email,
                    "display_name": user.display_name,
                    "role": user.role,
                    "note": grant_note,
                }
            )
    return {
        "auth_mode": settings.auth_mode,
        "env": settings.env,
        "oidc_configured": bool(
            settings.oidc_issuer
            and settings.oidc_client_id
            and settings.oidc_authorize_url
            and settings.oidc_token_url
        ),
        "dev_idp_enabled": settings.auth_mode == "dev_idp" and settings.env != "production",
        "dev_accounts": dev_accounts,
    }


@auth_router.get("/login")
def start_login(
    settings: SettingsDep,
    db: DbDep,
    next_path: Annotated[str | None, Query(alias="next")] = None,
    account: str | None = None,
    simulate_error: str | None = None,
) -> RedirectResponse:
    """Start OIDC Authorization Code + PKCE login flow."""
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier, code_challenge = generate_pkce_pair()
    safe_next = sanitize_redirect_path(next_path)

    db.create_auth_transaction(
        state=state,
        nonce=nonce,
        code_verifier=code_verifier,
        redirect_to=safe_next,
    )

    if settings.auth_mode == "oidc":
        if not settings.oidc_authorize_url or not settings.oidc_client_id:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "oidc_not_configured",
                    "message": "Dịch vụ định danh OIDC chưa được cấu hình đầy đủ.",
                },
            )
        params = urlencode(
            {
                "response_type": "code",
                "client_id": settings.oidc_client_id,
                "redirect_uri": settings.oidc_redirect_uri,
                "scope": "openid profile email",
                "state": state,
                "nonce": nonce,
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
            }
        )
        redirect_url = f"{settings.oidc_authorize_url}?{params}"
    else:
        if settings.env == "production":
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "dev_idp_forbidden",
                    "message": "Dev IdP không được phép chạy trên production.",
                },
            )
        query: dict[str, str] = {
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "redirect_uri": "/api/auth/callback",
        }
        if account:
            query["account"] = account
        if simulate_error:
            query["simulate_error"] = simulate_error
        redirect_url = f"/api/auth/dev-idp/authorize?{urlencode(query)}"

    response = RedirectResponse(url=redirect_url, status_code=302)
    response.set_cookie(
        key=AUTH_TX_COOKIE_NAME,
        value=state,
        max_age=600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return response


@auth_router.get("/dev-idp/authorize")
def dev_idp_authorize(
    settings: SettingsDep,
    db: DbDep,
    state: str,
    nonce: str,
    code_challenge: str,
    code_challenge_method: str = "S256",
    account: str | None = None,
    simulate_error: str | None = None,
) -> RedirectResponse:
    """Isolated Local Development OIDC IdP authorization endpoint (disabled in production)."""
    if settings.env == "production" or settings.auth_mode != "dev_idp":
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Not found"})
    if code_challenge_method != "S256":
        return RedirectResponse(
            url=f"/api/auth/callback?{urlencode({'error': 'invalid_request', 'state': state})}",
            status_code=302,
        )
    if simulate_error:
        return RedirectResponse(
            url=f"/api/auth/callback?{urlencode({'error': simulate_error, 'state': state})}",
            status_code=302,
        )

    if not account:
        return RedirectResponse(
            url=f"/login?{urlencode({'state': state, 'mode': 'dev_idp'})}",
            status_code=302,
        )

    user = db.get_user_by_email(account)
    if user is None:
        return RedirectResponse(
            url=f"/api/auth/callback?{urlencode({'error': 'access_denied', 'state': state})}",
            status_code=302,
        )

    code = secrets.token_urlsafe(32)
    db.create_dev_idp_code(
        code=code,
        user_id=user.id,
        state=state,
        nonce=nonce,
        code_challenge=code_challenge,
    )
    return RedirectResponse(
        url=f"/api/auth/callback?{urlencode({'code': code, 'state': state})}",
        status_code=302,
    )


class DevIdpApproveBody(BaseModel):
    email: str | None = None
    next: str | None = None
    simulate_error: str | None = None


@auth_router.post("/dev-idp/login")
def dev_idp_login_start(
    body: DevIdpApproveBody,
    settings: SettingsDep,
) -> dict[str, str]:
    """Convenience helper for the /login SPA form to obtain the OIDC+PKCE /api/auth/login URL."""
    if settings.env == "production" or settings.auth_mode != "dev_idp":
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Not found"})
    params: dict[str, str] = {}
    if body.next:
        safe = sanitize_redirect_path(body.next)
        if safe:
            params["next"] = safe
    if body.email:
        params["account"] = body.email
    if body.simulate_error:
        params["simulate_error"] = body.simulate_error
    return {"redirect_url": f"/api/auth/login?{urlencode(params)}"}


async def _exchange_oidc_code(
    *,
    code: str,
    code_verifier: str,
    settings: WebSettings,
) -> dict[str, Any]:
    """Exchange Authorization Code + PKCE verifier with an external OIDC Token Endpoint."""
    data = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": settings.oidc_redirect_uri,
        "client_id": settings.oidc_client_id,
        "code_verifier": code_verifier,
    }
    if settings.oidc_client_secret:
        data["client_secret"] = settings.oidc_client_secret
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(settings.oidc_token_url, data=data)
        if resp.status_code != 200:
            raise ValueError("OIDC token exchange failed.")
        return resp.json()  # type: ignore[no-any-return]


@auth_router.get("/callback")
async def auth_callback(
    request: Request,
    settings: SettingsDep,
    db: DbDep,
    state: str = "",
    code: str = "",
    error: str = "",
) -> RedirectResponse:
    """Complete OIDC callback, verify PKCE/state/nonce/signature, rotate session, redirect."""
    tx_cookie = request.cookies.get(AUTH_TX_COOKIE_NAME, "")
    if not state or not tx_cookie or not secrets.compare_digest(state, tx_cookie):
        db.log_audit(
            actor_user_id=None,
            actor_role=None,
            action="auth.callback",
            resource="/api/auth/callback",
            decision="deny",
            reason="invalid_or_missing_state_binding",
        )
        resp = RedirectResponse(url="/login?error=invalid_state", status_code=302)
        resp.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")
        return resp

    tx = db.consume_auth_transaction(state)
    if tx is None:
        db.log_audit(
            actor_user_id=None,
            actor_role=None,
            action="auth.callback",
            resource="/api/auth/callback",
            decision="deny",
            reason="expired_or_replayed_state",
        )
        resp = RedirectResponse(url="/login?error=expired_state", status_code=302)
        resp.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")
        return resp

    if error or not code:
        db.log_audit(
            actor_user_id=None,
            actor_role=None,
            action="auth.callback",
            resource="/api/auth/callback",
            decision="deny",
            reason=f"idp_error_{error or 'missing_code'}",
        )
        resp = RedirectResponse(
            url=f"/login?{urlencode({'error': 'auth_failed', 'reason': error or 'missing_code'})}",
            status_code=302,
        )
        resp.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")
        return resp

    try:
        if settings.auth_mode == "dev_idp":
            if settings.env == "production":
                raise ValueError("Dev IdP forbidden in production.")
            idp_record = db.consume_dev_idp_code(code)
            if idp_record is None:
                raise ValueError("Authorization code invalid, expired, or replayed.")
            if not secrets.compare_digest(idp_record["state"], state):
                raise ValueError("Authorization code state mismatch.")
            computed_challenge = pkce_challenge_s256(tx["code_verifier"])
            if not secrets.compare_digest(computed_challenge, idp_record["code_challenge"]):
                raise ValueError("PKCE code_verifier verification failed.")

            dev_user = db.get_user_by_id(idp_record["user_id"])
            if dev_user is None:
                raise ValueError("Identity not found.")

            now = int(time.time())
            id_token = sign_hs256_jwt(
                {
                    "iss": settings.oidc_issuer,
                    "sub": dev_user.subject,
                    "aud": settings.oidc_client_id,
                    "nonce": idp_record["nonce"],
                    "email": dev_user.email,
                    "name": dev_user.display_name,
                    "iat": now,
                    "exp": now + 300,
                },
                settings.session_secret,
            )
            claims = verify_hs256_id_token(
                id_token,
                secret=settings.session_secret,
                expected_issuer=settings.oidc_issuer,
                expected_audience=settings.oidc_client_id,
                expected_nonce=tx["nonce"],
            )
        else:
            token_data = await _exchange_oidc_code(
                code=code,
                code_verifier=tx["code_verifier"],
                settings=settings,
            )
            id_token = token_data.get("id_token", "")
            claims = verify_hs256_id_token(
                id_token,
                secret=settings.oidc_client_secret or settings.session_secret,
                expected_issuer=settings.oidc_issuer,
                expected_audience=settings.oidc_client_id,
                expected_nonce=tx["nonce"],
            )
    except ValueError as exc:
        db.log_audit(
            actor_user_id=None,
            actor_role=None,
            action="auth.callback",
            resource="/api/auth/callback",
            decision="deny",
            reason=f"token_verification_failed:{exc.__class__.__name__}",
        )
        resp = RedirectResponse(url="/login?error=auth_failed", status_code=302)
        resp.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")
        return resp

    user = db.get_or_create_oidc_user(
        issuer=str(claims["iss"]),
        subject=str(claims["sub"]),
        email=str(claims.get("email", "")),
        display_name=str(claims.get("name", "")),
    )
    if user.status != "active":
        db.log_audit(
            actor_user_id=user.id,
            actor_role=user.role,
            action="auth.login",
            resource="/api/auth/callback",
            decision="deny",
            reason=f"account_{user.status}",
        )
        resp = RedirectResponse(url="/login?error=account_inactive", status_code=302)
        resp.delete_cookie(key=AUTH_TX_COOKIE_NAME, path="/")
        return resp

    # Anti-session-fixation: revoke any old session and always rotate to a fresh session ID.
    prior_session_id = request.cookies.get(SESSION_COOKIE_NAME)
    if prior_session_id:
        db.revoke_session(prior_session_id)

    new_session_id = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(32)
    db.create_session(
        session_id=new_session_id,
        user=user,
        csrf_token=csrf_token,
        ttl_seconds=settings.session_ttl_seconds,
    )
    db.log_audit(
        actor_user_id=user.id,
        actor_role=user.role,
        action="auth.login",
        resource="/api/auth/callback",
        decision="allow",
        reason=f"login_via_{settings.auth_mode}",
    )

    role_home = "/admin" if user.role == "admin" else ("/staff" if user.role == "staff" else "/app")
    requested_next = sanitize_redirect_path(tx.get("redirect_to"))
    target = requested_next or role_home
    if (target.startswith("/admin") and user.role != "admin") or (
        target.startswith("/staff") and user.role not in {"staff", "admin"}
    ):
        target = "/forbidden"

    response = RedirectResponse(url=target, status_code=302)
    _set_session_cookies(
        response,
        session_id=new_session_id,
        csrf_token=csrf_token,
        settings=settings,
    )
    return response


@auth_router.get("/me")
def get_me(
    ctx: AuthCtxDep,
    settings: SettingsDep,
) -> dict[str, Any]:
    """Return server-verified identity, role, active staff scopes, and CSRF token."""
    return {
        "authenticated": True,
        "auth_mode": settings.auth_mode,
        "service_mode": settings.service_mode,
        "user": {
            "id": ctx.user.id,
            "email": ctx.user.email,
            "display_name": ctx.user.display_name,
            "role": ctx.user.role,
            "status": ctx.user.status,
            "plan_code": ctx.user.plan_code,
        },
        "workspace_home": ctx.workspace_home,
        "active_scopes": [
            {
                "id": g.id,
                "scope": g.scope,
                "ticket_ids": list(g.ticket_ids),
                "expires_at": g.expires_at,
            }
            for g in ctx.active_grants
        ],
        "csrf_token": ctx.session.csrf_token,
        "session": {
            "created_at": ctx.session.created_at,
            "expires_at": ctx.session.expires_at,
        },
    }


@auth_router.post("/logout")
def logout(
    ctx: CsrfCtxDep,
    db: DbDep,
) -> JSONResponse:
    """Revoke server-side session immediately and clear session cookies."""
    db.revoke_session(ctx.session.id)
    db.log_audit(
        actor_user_id=ctx.user.id,
        actor_role=ctx.user.role,
        action="auth.logout",
        resource="/api/auth/logout",
        decision="allow",
        reason="user_logout",
    )
    response = JSONResponse(
        content={"ok": True, "message": "Đã đăng xuất và thu hồi phiên làm việc."},
        status_code=200,
    )
    _clear_session_cookies(response)
    return response
