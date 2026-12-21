"""Environment-driven configuration for Lexora Web services."""

from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

AuthMode = Literal["oidc", "dev_idp"]
AppEnv = Literal["development", "test", "staging", "production"]

DEFAULT_ALLOWED_DOWNLOAD_HOSTS: tuple[str, ...] = (
    "downloads.lexora.vn",
    "releases.lexora.vn",
    "github.com",
)


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_hosts(value: str | None) -> tuple[str, ...]:
    if not value:
        return DEFAULT_ALLOWED_DOWNLOAD_HOSTS
    hosts = tuple(h.strip().lower() for h in value.split(",") if h.strip())
    return hosts or DEFAULT_ALLOWED_DOWNLOAD_HOSTS


@dataclass(frozen=True)
class WebSettings:
    env: AppEnv
    auth_mode: AuthMode
    database_url: str = field(repr=False)
    private_storage_dir: Path
    session_secret: str = field(repr=False)
    session_ttl_seconds: int
    cookie_secure: bool
    app_base_url: str
    oidc_issuer: str
    oidc_client_id: str
    oidc_client_secret: str = field(repr=False)
    oidc_authorize_url: str
    oidc_token_url: str
    oidc_jwks_url: str
    oidc_redirect_uri: str
    allowed_download_hosts: tuple[str, ...]
    service_mode: Literal["demo", "production"] = "demo"

    # Configurable Day 04 proposals; tune these development defaults per deployment.
    upload_max_bytes: int = 25 * 1024 * 1024
    upload_max_pages: int = 200
    free_upload_limit: int = 3
    job_lease_seconds: int = 60
    job_max_attempts: int = 3
    extraction_timeout_seconds: int = 60
    free_subsidy_budget_cap: int = 10_000_000
    ai_max_concurrent_ops: int = 20
    ai_default_qa_hold: int = 1_500
    ai_default_translate_hold: int = 6_000
    ai_provider_mode: str = 'mock'
    ai_luna_model_id: str = ''
    ai_luna_model_verified: bool = False
    ai_online_budget_tokens: int = 0
    chat_enabled: bool = False
    chat_online_budget_tokens: int = 0
    chat_memory_limit: int = 20000
    chat_sandbox: bool = False
    chat_multi_agent: bool = False
    chat_grounded_composition: bool = False
    chat_reader_rc2: bool = False
    chat_agentic_rag: bool = False
    chat_image_verified: bool = False
    chat_research: str = 'off'
    vision_enabled: bool = False
    vision_patch_multiplier: float = 0
    vision_image_fraction: float = 0.65
    vision_max_tokens: int = 16000

    def validate(self) -> None:
        """Fail closed when unsafe configurations are requested in production."""
        if not self.database_url:
            raise RuntimeError('LEXORA_DATABASE_URL is required for PostgreSQL.')
        if self.chat_memory_limit<1 or self.chat_online_budget_tokens<0 or self.chat_research not in ('off','fixture','crossref'):
            raise RuntimeError('Invalid chat limits or research mode.')
        if self.ai_provider_mode not in {'mock', 'luna'} or self.ai_online_budget_tokens < 0:
            raise RuntimeError('Invalid server AI provider mode or authorized budget.')
        if self.free_subsidy_budget_cap < 0 or min(
            self.ai_max_concurrent_ops, self.ai_default_qa_hold, self.ai_default_translate_hold
        ) < 1:
            raise RuntimeError('AI holds/concurrency must be positive and subsidy cap nonnegative.')
        if self.env == "production" and self.auth_mode != "oidc":
            raise RuntimeError(
                "Mock/dev Identity Provider (LEXORA_AUTH_MODE=dev_idp) is forbidden in production."
            )
        if self.env == "production" and not self.cookie_secure:
            raise RuntimeError("LEXORA_COOKIE_SECURE must be enabled in production.")
        if self.auth_mode == "oidc":
            missing = [
                name
                for name, val in (
                    ("LEXORA_OIDC_ISSUER", self.oidc_issuer),
                    ("LEXORA_OIDC_CLIENT_ID", self.oidc_client_id),
                    ("LEXORA_OIDC_AUTHORIZE_URL", self.oidc_authorize_url),
                    ("LEXORA_OIDC_TOKEN_URL", self.oidc_token_url),
                )
                if not val
            ]
            if missing and self.env == "production":
                raise RuntimeError(
                    f"Missing required OIDC configuration for production: {', '.join(missing)}"
                )

    @classmethod
    def from_env(cls) -> WebSettings:
        raw_env = os.environ.get("LEXORA_ENV", "development").strip().lower()
        if raw_env not in {"development", "test", "staging", "production"}:
            raise RuntimeError(f"Unsupported LEXORA_ENV: {raw_env}")
        env: AppEnv = raw_env  # type: ignore[assignment]

        default_mode = "oidc" if env == "production" else "dev_idp"
        raw_mode = os.environ.get("LEXORA_AUTH_MODE", default_mode).strip().lower()
        if raw_mode not in {"oidc", "dev_idp"}:
            raise RuntimeError(f"Unsupported LEXORA_AUTH_MODE: {raw_mode}")
        auth_mode: AuthMode = raw_mode  # type: ignore[assignment]

        root = Path(__file__).resolve().parents[1]
        database_url = os.environ.get("LEXORA_DATABASE_URL", "").strip()
        storage = Path(os.environ.get("LEXORA_PRIVATE_STORAGE_DIR") or root / "tmp" / "private_storage")

        secret = os.environ.get("LEXORA_SESSION_SECRET", "").strip()
        if not secret:
            if env == "production":
                raise RuntimeError("LEXORA_SESSION_SECRET must be set in production.")
            secret = secrets.token_urlsafe(48)

        ttl = int(os.environ.get("LEXORA_SESSION_TTL_SECONDS", "28800"))
        cookie_secure = _parse_bool(os.environ.get("LEXORA_COOKIE_SECURE"), env == "production")
        app_base_url = os.environ.get("LEXORA_APP_BASE_URL", "http://127.0.0.1:3000").rstrip("/")

        oidc_issuer = os.environ.get(
            "LEXORA_OIDC_ISSUER",
            "https://dev-idp.lexora.local" if auth_mode == "dev_idp" else "",
        ).strip()
        oidc_client_id = os.environ.get(
            "LEXORA_OIDC_CLIENT_ID",
            "lexora-web-dev" if auth_mode == "dev_idp" else "",
        ).strip()
        oidc_client_secret = os.environ.get("LEXORA_OIDC_CLIENT_SECRET", "").strip()
        oidc_authorize_url = os.environ.get("LEXORA_OIDC_AUTHORIZE_URL", "").strip()
        oidc_token_url = os.environ.get("LEXORA_OIDC_TOKEN_URL", "").strip()
        oidc_jwks_url = os.environ.get("LEXORA_OIDC_JWKS_URL", "").strip()
        oidc_redirect_uri = os.environ.get(
            "LEXORA_OIDC_REDIRECT_URI",
            f"{app_base_url}/api/auth/callback",
        ).strip()
        allowed_hosts = _parse_hosts(os.environ.get("LEXORA_ALLOWED_DOWNLOAD_HOSTS"))
        raw_service_mode = os.environ.get("LEXORA_SERVICE_MODE", "demo").strip().lower()
        service_mode: Literal["demo", "production"] = (
            "production" if raw_service_mode == "production" else "demo"
        )

        ingestion_settings = {
            name: int(os.environ.get('LEXORA_' + name.upper(), str(default)))
            for name, default in (
                ('upload_max_bytes', 25 * 1024 * 1024), ('upload_max_pages', 200),
                ('free_upload_limit', 3), ('job_lease_seconds', 60),
                ('job_max_attempts', 3), ('extraction_timeout_seconds', 60))
        }
        if any(value < 1 for value in ingestion_settings.values()):
            raise RuntimeError('Day 04 limits and timeouts must be positive integers.')
        settings = cls(
            ai_provider_mode=os.environ.get('LEXORA_AI_PROVIDER_MODE', 'mock'),
            ai_luna_model_id=os.environ.get('LEXORA_AI_LUNA_MODEL_ID', '').strip(),
            ai_luna_model_verified=_parse_bool(os.environ.get('LEXORA_AI_LUNA_MODEL_VERIFIED'), False),
            chat_online_budget_tokens=int(os.environ.get('LEXORA_CHAT_ONLINE_BUDGET_TOKENS','0')),
            chat_enabled=_parse_bool(os.environ.get('LEXORA_CHAT_ENABLED'), False),
            chat_memory_limit=int(os.environ.get('LEXORA_CHAT_MEMORY_LIMIT','20000')),
            chat_research=os.environ.get('LEXORA_CHAT_RESEARCH','off'),
            chat_sandbox=_parse_bool(os.environ.get('LEXORA_CHAT_SANDBOX'), False),
            chat_multi_agent=_parse_bool(os.environ.get('LEXORA_CHAT_MULTI_AGENT'), False),
            chat_grounded_composition=_parse_bool(os.environ.get('LEXORA_CHAT_GROUNDED_COMPOSITION'), False),
            chat_reader_rc2=_parse_bool(os.environ.get('LEXORA_CHAT_READER_RC2'), False),
            chat_agentic_rag=_parse_bool(os.environ.get('LEXORA_CHAT_AGENTIC_RAG'), False),
            chat_image_verified=_parse_bool(os.environ.get('LEXORA_CHAT_IMAGE_VERIFIED'), False),
            vision_enabled=_parse_bool(os.environ.get('LEXORA_VISION_ENABLED'), False),
            vision_patch_multiplier=float(os.environ.get('LEXORA_VISION_VERIFIED_PATCH_MULTIPLIER','0')),
            vision_image_fraction=float(os.environ.get('LEXORA_VISION_IMAGE_FRACTION','0.65')),
            vision_max_tokens=int(os.environ.get('LEXORA_VISION_MAX_TOKENS','16000')),
            ai_online_budget_tokens=int(os.environ.get('LEXORA_AI_ONLINE_BUDGET_TOKENS', '0')),
            **{name: int(os.environ.get('LEXORA_' + name.upper(), str(default)))
               for name, default in (
                   ('free_subsidy_budget_cap', 10_000_000), ('ai_max_concurrent_ops', 20),
                   ('ai_default_qa_hold', 1_500), ('ai_default_translate_hold', 6_000))},
            **ingestion_settings,
            env=env,
            auth_mode=auth_mode,
            database_url=database_url,
            private_storage_dir=storage.resolve(),
            session_secret=secret,
            session_ttl_seconds=ttl,
            cookie_secure=cookie_secure,
            app_base_url=app_base_url,
            oidc_issuer=oidc_issuer,
            oidc_client_id=oidc_client_id,
            oidc_client_secret=oidc_client_secret,
            oidc_authorize_url=oidc_authorize_url,
            oidc_token_url=oidc_token_url,
            oidc_jwks_url=oidc_jwks_url,
            oidc_redirect_uri=oidc_redirect_uri,
            allowed_download_hosts=allowed_hosts,
            service_mode=service_mode,
        )
        settings.validate()
        return settings
