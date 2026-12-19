"""Cryptographic primitives, OIDC token validation, and server-side RBAC dependencies."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Any, NoReturn, cast

from fastapi import Depends, HTTPException, Request

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase, SessionRecord, StaffGrantRecord, UserRecord

SESSION_COOKIE_NAME = "lexora_session"
CSRF_COOKIE_NAME = "lexora_csrf"
AUTH_TX_COOKIE_NAME = "lexora_auth_tx"


@dataclass(frozen=True)
class AuthenticatedContext:
    user: UserRecord
    session: SessionRecord
    active_grants: tuple[StaffGrantRecord, ...]

    @property
    def workspace_home(self) -> str:
        if self.user.role == "admin":
            return "/admin"
        if self.user.role == "staff":
            return "/staff"
        return "/app"


def b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def pkce_challenge_s256(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return b64url_encode(digest)


def generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    return verifier, pkce_challenge_s256(verifier)


def sign_hs256_jwt(payload: dict[str, Any], secret: str) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    h_b64 = b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{h_b64}.{p_b64}.{b64url_encode(sig)}"


def verify_hs256_id_token(
    token: str,
    *,
    secret: str,
    expected_issuer: str,
    expected_audience: str,
    expected_nonce: str,
    now: int | None = None,
) -> dict[str, Any]:
    """Verify JWT signature, issuer, audience, nonce, and expiration."""
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid ID token format.")
    h_b64, p_b64, s_b64 = parts
    try:
        header = json.loads(b64url_decode(h_b64))
        payload = json.loads(b64url_decode(p_b64))
        actual_sig = b64url_decode(s_b64)
    except Exception as exc:
        raise ValueError("Malformed ID token encoding.") from exc

    if header.get("alg") != "HS256":
        raise ValueError("Unsupported ID token signing algorithm.")

    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    expected_sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    if not hmac.compare_digest(actual_sig, expected_sig):
        raise ValueError("Invalid ID token signature.")

    ts = int(time.time()) if now is None else now
    if payload.get("iss") != expected_issuer:
        raise ValueError("ID token issuer mismatch.")
    aud = payload.get("aud")
    valid_aud = aud == expected_audience or (isinstance(aud, list) and expected_audience in aud)
    if not valid_aud:
        raise ValueError("ID token audience mismatch.")
    if payload.get("nonce") != expected_nonce:
        raise ValueError("ID token nonce mismatch.")
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or int(exp) <= ts:
        raise ValueError("ID token expired.")
    if not payload.get("sub"):
        raise ValueError("ID token missing subject.")
    return cast(dict[str, Any], payload)


def sanitize_redirect_path(next_path: str | None) -> str:
    """Allow only safe relative app paths to prevent open redirect attacks."""
    if not next_path:
        return ""
    candidate = next_path.strip()
    if not candidate.startswith("/") or candidate.startswith("//") or "\\" in candidate:
        return ""
    if candidate.startswith("/api/") or candidate.startswith("/v1/"):
        return ""
    return candidate


def get_settings(request: Request) -> WebSettings:
    return cast(WebSettings, request.app.state.settings)


def get_db(request: Request) -> LexoraDatabase:
    return cast(LexoraDatabase, request.app.state.db)


SettingsDep = Annotated[WebSettings, Depends(get_settings)]
DbDep = Annotated[LexoraDatabase, Depends(get_db)]


def _raise_auth_error(status_code: int, code: str, message: str) -> NoReturn:
    raise HTTPException(status_code=status_code, detail={"code": code, "message": message})


def get_current_context(
    request: Request,
    db: DbDep,
) -> AuthenticatedContext:
    """Resolve authenticated identity and active server-side permissions strictly from DB."""
    session_id = request.cookies.get(SESSION_COOKIE_NAME)
    if not session_id:
        _raise_auth_error(401, "unauthenticated", "Phiên đăng nhập chưa tồn tại. Vui lòng đăng nhập.")

    session = db.get_session(session_id)
    if session is None:
        _raise_auth_error(401, "unauthenticated", "Phiên đăng nhập không hợp lệ.")

    now = int(time.time())
    if session.revoked_at is not None:
        _raise_auth_error(401, "session_revoked", "Phiên đăng nhập đã được thu hồi.")
    if session.expires_at <= now:
        _raise_auth_error(401, "session_expired", "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.")

    user = db.get_user_by_id(session.user_id)
    if user is None:
        _raise_auth_error(401, "unauthenticated", "Tài khoản không tồn tại.")
    if user.status != "active":
        _raise_auth_error(403, "account_inactive", "Tài khoản hiện không ở trạng thái hoạt động.")
    if session.permission_version != user.permission_version:
        db.revoke_session(session.id)
        _raise_auth_error(
            401,
            "session_revoked",
            "Quyền của tài khoản đã thay đổi. Vui lòng đăng nhập lại.",
        )

    db.touch_session(session.id)
    grants = tuple(db.get_active_staff_grants(user.id, now=now)) if user.role == "staff" else ()
    return AuthenticatedContext(user=user, session=session, active_grants=grants)


AuthCtxDep = Annotated[AuthenticatedContext, Depends(get_current_context)]


def _request_audit_metadata(request: Request) -> dict[str, Any]:
    """Correlate denials using identifiers only, without query strings or bodies."""
    parts = request.url.path.split("/")
    kinds = {
        "notebooks": "notebook", "documents": "document",
        "document-versions": "document_version", "citations": "citation",
    }
    metadata = {"request_id": getattr(request.state, "request_id", None)}
    if len(parts) > 2 and parts[2] in kinds:
        metadata.update(resource_type=kinds[parts[2]],
                        resource_id=parts[3] if len(parts) > 3 else "collection")
    return metadata


def verify_csrf(
    request: Request,
    ctx: AuthCtxDep,
    db: DbDep,
) -> AuthenticatedContext:
    """Protect state-changing cookie-authenticated endpoints against CSRF."""
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return ctx
    if request.headers.get("sec-fetch-site") == "cross-site":
        db.log_audit(
            actor_user_id=ctx.user.id,
            actor_role=ctx.user.role,
            action="csrf.check",
            resource=request.url.path,
            decision="deny",
            reason="cross_site_request_blocked",
            metadata=_request_audit_metadata(request),
        )
        _raise_auth_error(403, "csrf_failed", "Yêu cầu cross-site bị từ chối.")

    header_token = request.headers.get("x-csrf-token", "")
    if not header_token or not hmac.compare_digest(header_token, ctx.session.csrf_token):
        db.log_audit(
            actor_user_id=ctx.user.id,
            actor_role=ctx.user.role,
            action="csrf.check",
            resource=request.url.path,
            decision="deny",
            reason="missing_or_invalid_csrf_token",
            metadata=_request_audit_metadata(request),
        )
        _raise_auth_error(403, "csrf_failed", "Mã bảo vệ CSRF không hợp lệ hoặc bị thiếu.")
    return ctx


CsrfCtxDep = Annotated[AuthenticatedContext, Depends(verify_csrf)]


def require_roles(*allowed_roles: str) -> Callable[..., AuthenticatedContext]:
    """Enforce server-side role authorization (deny by default)."""

    def dependency(
        request: Request,
        ctx: AuthCtxDep,
        db: DbDep,
    ) -> AuthenticatedContext:
        if ctx.user.role not in allowed_roles:
            db.log_audit(
                actor_user_id=ctx.user.id,
                actor_role=ctx.user.role,
                action="rbac.authorize",
                resource=request.url.path,
                decision="deny",
                reason=f"role_{ctx.user.role}_not_in_{'_'.join(allowed_roles)}",
            )
            _raise_auth_error(
                403,
                "forbidden",
                "Bạn không có quyền truy cập tài nguyên này.",
            )
        return ctx

    return dependency


def require_staff_scope(scope: str) -> Callable[..., AuthenticatedContext]:
    """Enforce scoped, time-bound staff authorization; Admins have policy-based read access."""

    def dependency(
        request: Request,
        ctx: AuthCtxDep,
        db: DbDep,
    ) -> AuthenticatedContext:
        if ctx.user.role not in {"staff", "admin"}:
            db.log_audit(
                actor_user_id=ctx.user.id,
                actor_role=ctx.user.role,
                action="rbac.authorize",
                resource=request.url.path,
                decision="deny",
                reason=f"role_{ctx.user.role}_not_in_staff_admin",
            )
            _raise_auth_error(
                403,
                "forbidden",
                "Bạn không có quyền truy cập tài nguyên này.",
            )
        if ctx.user.role == "admin":
            return ctx
        active_scopes = {g.scope for g in ctx.active_grants}
        if scope not in active_scopes:
            db.log_audit(
                actor_user_id=ctx.user.id,
                actor_role=ctx.user.role,
                action="rbac.staff_scope",
                resource=request.url.path,
                decision="deny",
                reason=f"missing_or_expired_scope_{scope}",
            )
            _raise_auth_error(
                403,
                "staff_scope_denied",
                "Phạm vi công việc của nhân viên không tồn tại, đã bị thu hồi hoặc đã hết hạn.",
            )
        return ctx

    return dependency
