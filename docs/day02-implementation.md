# Lexora — Day 02 Implementation Summary (19/12/2026)

## 1. Scope & Architecture
Day 02 delivers the web authentication layer, server-side RBAC, three role-based workspaces, the read-only Desktop Release Lookup API (`U02`), and the Dantora-inspired editorial landing page — while preserving 100% of the Day 01 Desktop codebase (`songngu/`, `frontend/desktop/`, `installer/` and all 246 existing Desktop tests).

- **Frontend (`frontend/web/`)**: Next.js 16.5.3 (App Router, Turbopack), React 19, TypeScript 5, Tailwind CSS 4, `lucide-react`, **Lexend** + **JetBrains Mono** (`vietnamese` + `latin`), built-in **`VI / EN` switcher** (`LocaleProvider`), **Dark / Light Mode** (`ThemeProvider` with WCAG-tuned emerald-obsidian dark tokens & bioluminescent Hero canvas), zero-layout-shift fixed-width navigation controls, and design tokens synthesized via global **UI UX Pro Max** (`frontend/web/src/styles/tokens.css`).
  - Proxies `/api/*` and `/v1/*` to the FastAPI backend (`LEXORA_API_ORIGIN`, default `http://127.0.0.1:8000`).
  - Routes: `/` (Landing Page with 1,550-dot articulated ink-particle morphing across 20 academic disciplines), `/login`, `/forbidden`, `/app` (User), `/admin` (Admin), `/staff` (Staff).
- **Backend (`backend/`)**: FastAPI (`create_web_app()`) + SQLite (`backend/database.py`), completely decoupled from the Desktop local server (`songngu/server.py`).
  - **Authentication & Sessions** (`auth_router.py`, `security.py`): OIDC Authorization Code + PKCE (`S256`), `state`/`nonce`/signature/`iss`/`aud`/`exp` verification, HttpOnly + SameSite=Lax (+ Secure in prod) session cookies, session rotation (anti-fixation), CSRF protection (`X-CSRF-Token` + `Sec-Fetch-Site`), permission-version invalidation, and server-side revocation on `POST /api/auth/logout`.
  - **Production Fail-Closed Guard** (`config.py`): `LEXORA_ENV=production` refuses to boot with `LEXORA_AUTH_MODE=dev_idp` or `LEXORA_COOKIE_SECURE=false`.
  - **RBAC (Deny by Default)** (`security.py`, `workspaces_router.py`): Backend resolves role and active time-bound staff grants on every request; client headers/query/cookies cannot escalate privileges. All denied attempts and mutations are recorded in `audit_logs`.

## 2. RBAC Matrix

| Resource | Guest | User | Staff | Admin |
| --- | --- | --- | --- | --- |
| `/` (Landing page) | Allow | Allow | Allow | Allow |
| `GET /v1/releases/latest` | Allow (read-only) | Allow | Allow | Allow |
| `GET /api/user/workspace` (`/app`) | `401` | Allow (own) | `403` | Allow (policy) |
| `GET /api/staff/workspace` (`/staff`) | `401` | `403` | Scoped & unexpired (`403 staff_scope_denied` if expired/revoked) | Allow (policy) |
| `POST /api/staff/alerts/{id}/ack` | `401` | `403` | Requires `ops_alerts` active grant + CSRF | Allow + CSRF |
| `/api/admin/*` (`/admin`) | `401` | `403` | `403` | Allow |
| `POST /api/admin/staff-grants/{id}/revoke` | `401` | `403` | `403` | Allow + CSRF |

## 3. U02 Desktop Release Lookup API Contract

`GET /v1/releases/latest?os=<os>&arch=<arch>&channel=<channel>&current_version=<semver>`

- **Inputs**:
  - `os`: `windows | macos | linux` (else `400 invalid_os`)
  - `arch`: `x64 | arm64` (else `400 invalid_arch`)
  - `channel`: `stable | beta | internal` (else `400 invalid_channel`; decoupled from deployment `service_mode=demo|production`)
  - `current_version`: canonical SemVer `MAJOR.MINOR.PATCH[-prerelease]` (else `400 invalid_version`)
- **Business Rules**:
  - Returns only `status="published"`, `revoked_at IS NULL`, `published_at <= now_utc`, exact `(os, arch, channel)` match, valid HTTPS allowlisted `download_url` (`LEXORA_ALLOWED_DOWNLOAD_HOSTS`).
  - `stable` NEVER returns `beta`, `internal`, or prerelease versions (`1.4.0-beta.1` rejected even if mislabeled in storage); zero cross-channel fallback.
  - Strict SemVer precedence (`1.10.0 > 1.9.0`). Never recommends downgrade.
  - Deterministic `status` enum: `update_available`, `up_to_date`, `ahead_of_latest`, `no_compatible_release`, `service_unavailable` (`503`).
  - Requires zero private user data (no PDFs, filenames, notes, or AI API keys).
  - *Provisional Day 02 policy note*: `channel=internal` is strictly channel-isolated and read-only in U02; signed internal device entitlement gating is deferred to a future release-publishing sprint.

## 4. Real vs. Mock / Fixture Breakdown

- **Implemented for real**:
  - FastAPI server, SQLite schema (`users`, `staff_grants`, `auth_transactions`, `dev_idp_codes`, `sessions`, `audit_logs`, `desktop_releases`), real OIDC+PKCE protocol mechanics, server-side sessions, CSRF protection, audit logging, live grant expiration/revocation checks, U02 SemVer/channel/allowlist lookup engine, Next.js production app, Lexend typography, `VI / EN` switcher, and 20-discipline 1,550-dot articulated Canvas hero.
- **Simulated / P0 Fixtures (clearly labeled in UI & API)**:
  - **Local Dev OIDC IdP** (`LEXORA_AUTH_MODE=dev_idp`): Used locally because external IdP credentials (`LEXORA_OIDC_*`) are not yet provisioned. Strictly blocked in `LEXORA_ENV=production`.
  - **P0 Workspace Sample Data**: Sample documents (`Light and Color`, `Market Days`), P0 quota figures, P0 proposed service tiers, P0 support tickets (`TK-104`, `TK-109`), task queue (`P0-J01`), alerts (`P0-A01`), eval samples (`P0-E01`), and seeded Desktop release records (`1.2.0`, `1.3.0`, revoked `1.3.1`, draft `1.4.0`, beta `1.4.0`, internal `1.5.0`).

## 5. Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `LEXORA_ENV` | `development` | `development \| test \| staging \| production` |
| `LEXORA_AUTH_MODE` | `dev_idp` (`oidc` in prod) | Identity provider mode (`dev_idp` forbidden in prod) |
| `LEXORA_DB_PATH` | `tmp/lexora-web.sqlite3` | SQLite database file path |
| `LEXORA_SESSION_SECRET` | Random ephemeral (required in prod) | Signing secret for dev IdP tokens / sessions |
| `LEXORA_SESSION_TTL_SECONDS` | `28800` | Server-side session TTL (8 hours) |
| `LEXORA_COOKIE_SECURE` | `false` (`true` in prod) | Require HTTPS for session cookies |
| `LEXORA_APP_BASE_URL` | `http://127.0.0.1:3000` | Public web origin used for OIDC callbacks |
| `LEXORA_SERVICE_MODE` | `demo` | Service banner mode (`demo \| production`), decoupled from release channels |
| `LEXORA_ALLOWED_DOWNLOAD_HOSTS` | `downloads.lexora.vn,releases.lexora.vn,github.com` | Comma-separated HTTPS allowlist for Desktop downloads |
| `LEXORA_OIDC_ISSUER`, `LEXORA_OIDC_CLIENT_ID`, `LEXORA_OIDC_CLIENT_SECRET`, `LEXORA_OIDC_AUTHORIZE_URL`, `LEXORA_OIDC_TOKEN_URL`, `LEXORA_OIDC_JWKS_URL`, `LEXORA_OIDC_REDIRECT_URI` | Empty locally | Real OIDC provider configuration (required in production) |
| `LEXORA_API_ORIGIN` (frontend) | `http://127.0.0.1:8000` | FastAPI backend target for Next.js rewrites |

## 6. Local Development & Verification Guide

```powershell
# 1. Start FastAPI backend (port 8000)
.\.runtime\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8000

# 2. Start Next.js frontend (port 3000)
Set-Location frontend\web
npm.cmd install
npm.cmd run build
npm.cmd run start -- -H 127.0.0.1 -p 3000

# 3. Run full regression suite (Desktop + Day 02 Backend + Live Playwright E2E)
.\.runtime\Scripts\python.exe -m pytest tests -q
```

Seeded local test identities (Local Dev OIDC):
- **User (`/app`)**: `minh.nguyen@lexora.local`
- **Staff active (`/staff`)**: `linh.tran@lexora.local` (`TK-104`, `TK-109`, `ops_queue`, `ops_alerts`, `eval_samples`)
- **Staff expired (`/staff` -> `403 staff_scope_denied`)**: `huy.le@lexora.local`
- **Admin (`/admin`)**: `an.pham@lexora.local`
