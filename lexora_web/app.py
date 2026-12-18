"""FastAPI application factory for Lexora Web backend (Day 02)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request, Response

from lexora_web.auth_router import auth_router
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase

log = logging.getLogger("lexora_web")


def _try_include_optional_routers(app: FastAPI) -> None:
    """Mount modular domain routers (U02 releases & role workspaces)."""
    try:
        from lexora_web.releases_router import releases_router

        app.include_router(releases_router)
    except ImportError:
        log.debug("releases_router not yet available")

    try:
        from lexora_web.workspaces_router import workspaces_router

        app.include_router(workspaces_router)
    except ImportError:
        log.debug("workspaces_router not yet available")


def create_web_app(settings: WebSettings | None = None, *, seed_dev_data: bool = True) -> FastAPI:
    """Create the Lexora Web FastAPI application with security headers and isolated DB."""
    resolved = settings or WebSettings.from_env()
    resolved.validate()

    db = LexoraDatabase(resolved.db_path)
    if seed_dev_data and resolved.env != "production":
        db.seed_dev_fixtures(issuer=resolved.oidc_issuer or "https://dev-idp.lexora.local")

    app = FastAPI(
        title="Lexora Web API",
        version="0.2.0",
        docs_url="/api/docs" if resolved.env != "production" else None,
        redoc_url=None,
    )
    app.state.settings = resolved
    app.state.db = db

    @app.middleware("http")
    async def security_headers(request: Request, call_next: Any) -> Response:
        response: Response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    @app.get("/api/health", tags=["system"])
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "lexora-web-api",
            "env": resolved.env,
            "auth_mode": resolved.auth_mode,
            "service_mode": resolved.service_mode,
        }

    app.include_router(auth_router)
    _try_include_optional_routers(app)
    return app


app = create_web_app()
