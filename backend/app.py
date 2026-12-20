"""FastAPI application factory for Lexora Web backend (Day 02)."""

from __future__ import annotations

import logging
import re
import uuid
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response

from backend.auth_router import auth_router
from backend.config import WebSettings
from backend.database import LexoraDatabase

log = logging.getLogger("backend")


def _try_include_optional_routers(app: FastAPI) -> None:
    """Mount modular domain routers (U02 releases & role workspaces)."""
    try:
        from backend.releases_router import releases_router

        app.include_router(releases_router)
    except ImportError:
        log.debug("releases_router not yet available")

    try:
        from backend.workspaces_router import workspaces_router

        app.include_router(workspaces_router)
    except ImportError:
        log.debug("workspaces_router not yet available")


def create_web_app(settings: WebSettings | None = None, *, seed_dev_data: bool = False) -> FastAPI:
    """Create the Lexora Web FastAPI application with security headers and isolated DB."""
    resolved = settings or WebSettings.from_env()
    resolved.validate()

    db = LexoraDatabase(resolved.database_url)
    if seed_dev_data and resolved.env in ("development", "test"):
        db.seed_dev_fixtures(issuer=resolved.oidc_issuer or "https://dev-idp.lexora.local")

    from backend.library.service import LibraryService, seed_dev_fixtures
    from backend.library.storage import LocalPrivateStorage
    storage = LocalPrivateStorage.from_settings(resolved)
    if seed_dev_data and resolved.env in ("development", "test"):
        seed_dev_fixtures(db, storage, resolved)

    @asynccontextmanager
    async def lifespan(app):
        try:
            yield
        finally:
            db.close()

    app = FastAPI(
        lifespan=lifespan,
        title="Lexora Web API",
        version="0.2.0",
        docs_url="/api/docs" if resolved.env != "production" else None,
        redoc_url=None,
    )
    app.state.settings = resolved
    app.state.db = db
    app.state.library = LibraryService(db, storage)
    from backend.ai.adapter import TokenLedgerAllowanceAdapter
    from backend.ai.service import AiGatewayService
    from backend.ingestion.service import IngestionService

    token_adapter = TokenLedgerAllowanceAdapter(db, resolved)
    app.state.ingestion = IngestionService(db, storage, resolved, token_adapter=token_adapter)
    app.state.ai_gateway = AiGatewayService(db, resolved)
    from backend.translation.service import TranslationService
    app.state.translation = TranslationService(db, resolved, app.state.ai_gateway)
    app.state.ingestion.translation = app.state.translation

    @app.middleware("http")
    async def security_headers(request: Request, call_next: Any) -> Response:
        supplied = request.headers.get("x-request-id", "")
        request.state.request_id = supplied if re.fullmatch(r"[A-Za-z0-9_-]{1,80}", supplied) else uuid.uuid4().hex
        response: Response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        # Authentication dependencies execute before route handlers, including CSRF.
        # Audit failed authentication here so all library endpoints are covered.
        if request.url.path.startswith(("/api/chat/", "/api/admin/feedback", "/api/admin/chat/", "/api/retrieval/", "/api/qa/", "/api/ai/", "/api/user/")):
            is_event_stream = response.headers.get("Content-Type", "").startswith("text/event-stream")
            response.headers["Cache-Control"] = (
                "private, no-store, no-transform" if is_event_stream else "private, no-store"
            )
        prefixes = ("/api/chat", "/api/qa", "/api/retrieval", "/api/notebooks", "/api/documents", "/api/document-versions", "/api/citations", "/api/ai", "/api/user/quota", "/api/user/usage")
        if response.status_code == 401 and any(request.url.path == p or request.url.path.startswith(p + "/") for p in prefixes):
            from backend.library.policy import audit_denial
            from backend.security import SESSION_COOKIE_NAME
            session = db.get_session(request.cookies.get(SESSION_COOKIE_NAME, ""))
            import time
            reason = "SESSION_EXPIRED" if session and session.expires_at <= int(time.time()) else "UNAUTHENTICATED"
            parts = request.url.path.split("/")
            kind_map = {
                "notebooks": "notebook",
                "documents": "document",
                "document-versions": "document_version",
                "citations": "citation",
                "ai": "ai_operation",
                "user": "user_quota",
            }
            kind = kind_map.get(parts[2], "resource")
            resource_id = parts[3] if len(parts) > 3 else "collection"
            audit_denial(db, request, None, kind, resource_id, reason)
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    @app.get("/api/health", tags=["system"])
    def health() -> dict[str, Any]:
        from fastapi import HTTPException
        from psycopg import Error
        from psycopg_pool import PoolTimeout
        try:
            with db.connect() as conn:
                conn.execute("SELECT 1")
        except (Error, PoolTimeout):
            raise HTTPException(503, detail={"code": "DATABASE_UNAVAILABLE"}) from None
        return {
            "status": "ok",
            "service": "lexora-web-api",
            "env": resolved.env,
            "auth_mode": resolved.auth_mode,
            "service_mode": resolved.service_mode,
        }

    from backend.library.router import library_router
    app.include_router(library_router)
    from backend.ingestion.router import ingestion_router
    app.include_router(ingestion_router)
    from backend.ai.router import ai_router
    app.include_router(ai_router)
    from backend.retrieval.router import router as retrieval_router
    from backend.retrieval.service import Retrieval
    app.state.retrieval = Retrieval(db, resolved)
    app.include_router(retrieval_router)
    from backend.qa.router import qa_router
    from backend.qa.service import Questions
    app.state.qa = Questions(app.state.ai_gateway, app.state.retrieval)
    app.include_router(qa_router)
    from backend.chat.router import install
    install(app)
    from backend.vision.router import router as vision_router
    from backend.vision.service import Vision
    app.state.vision = Vision(app.state.ai_gateway, storage)
    app.include_router(vision_router)
    from backend.translation.router import translation_router
    app.include_router(translation_router)
    from backend.admin_ops.router import admin_ops_router
    app.include_router(admin_ops_router)
    app.include_router(auth_router)
    _try_include_optional_routers(app)
    return app


def __getattr__(name: str):
    # Uvicorn imports app in the worker process. Tests and CLI tools import just the factory.
    if name == "app":
        return create_web_app()
    raise AttributeError(name)
