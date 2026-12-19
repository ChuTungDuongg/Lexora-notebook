# Lexora — Day 03 QA & Verification Report (20/12/2026)

## 1. Test Execution Summary
| Suite | Command / Scope | Result |
| --- | --- | --- |
| Day 03 Independent QA (API/DB/Audit/Revocation) | `tests/test_day03_library_qa.py` (OWN-01..10, DOC-01..10, SRC-01..08, REV-01..09) | **41 passed, 0 failed** |
| Day 03 Backend Unit & Migration Tests | `tests/test_day03_library_backend.py` | **75 passed, 1 skipped** (Windows symlink privilege), **0 failed** |
| Day 02 Auth, RBAC & U02 Release Regression | `tests/test_web_auth_rbac.py`, `tests/test_releases_u02.py`, `tests/test_releases_unit.py` | **94 passed, 0 failed** |
| Full Repository Non-E2E Regression (Desktop + Web Day 02 + Day 03) | `pytest tests --ignore=tests/test_web_e2e_day02.py --ignore=tests/test_day03_e2e.py -q` | **457 passed, 1 skipped** (Windows symlink privilege), **0 failed** |
| Day 02 Live Playwright E2E Regression | `tests/test_web_e2e_day02.py` | **19 passed, 0 failed** |
| Day 03 Dual-Context Live Playwright E2E | `tests/test_day03_e2e.py` (A/B contexts, 7 viewports, logout/back, session & grant revocation) | **11 passed, 0 failed** |
| Frontend Static Quality & Production Build | `npm run typecheck`, `npm run lint`, `npm run build` | **0 TypeScript errors, 0 ESLint errors/warnings, Build green** |

## 2. Authorization & Isolation Evidence Matrix
| Actor | Resource / Endpoint | Expected | Actual | HTTP | Audit Event |
| --- | --- | --- | --- | --- | --- |
| Guest | `GET /api/notebooks`, `/content`, `/progress`, `/citations/{id}` | Deny unauthenticated | Denied | `401` | `deny` / `UNAUTHENTICATED` |
| Account A (`usr_minh`) | `GET /api/document-versions/ver_minh_light_v1/content` | Allow own PDF bytes | Real `sample.pdf` bytes | `200` / `206` | — |
| Account B (`usr_lan`) | `GET /api/notebooks/nb_minh_science` | Deny cross-account | Denied (`RESOURCE_NOT_FOUND`) | `404` | `deny` / `RESOURCE_OWNERSHIP_MISMATCH` |
| Account B (`usr_lan`) | `GET /api/document-versions/ver_minh_light_v1/content` | Deny cross-account PDF | Denied, 0 PDF bytes | `404` | `deny` / `RESOURCE_OWNERSHIP_MISMATCH` |
| Account B (`usr_lan`) | `GET /api/document-versions/ver_minh_light_v1/progress` | Deny cross-account progress | Denied | `404` | `deny` / `RESOURCE_OWNERSHIP_MISMATCH` |
| Account B (`usr_lan`) | `GET /api/citations/cit_minh_light_1` | Deny cross-account excerpt | Denied, excerpt absent | `404` | `deny` / `RESOURCE_OWNERSHIP_MISMATCH` |
| Account B (revoked grant) | `GET /api/document-versions/ver_minh_light_v1/content` + browser back | Deny immediately on active session | Denied (`ACCESS_REVOKED`), 0 canvases | `403` | `deny` / `ACCESS_REVOKED` |
| Account A (revoked session) | Reload & browser back on active Reader | Redirect to `/login`, 0 BFCache leak | Redirected & 0 canvases | `401` | `admin.user.revoke_sessions` |
| Staff (`usr_linh`) / Admin (`usr_an_admin`) | `GET /api/document-versions/ver_minh_light_v1/content` | Deny private user PDF | Denied (`RESOURCE_ACCESS_DENIED`) | `403` | `deny` / `RESOURCE_ACCESS_DENIED` |
| SQLite Direct Insert | Cross-owner `(owner_id, notebook_id)` / `(owner_id, document_id)` / `(owner_id, document_version_id)` | Reject at DB engine | `sqlite3.IntegrityError` | N/A | Composite FK enforced |

## 3. Visual QA & Responsive Verification
Verified via headless Chromium screenshots across **7 viewports** (`1920x1080`, `1440x900`, `1366x768`, `1280x800`, `768x1024`, `390x844`, `375x812`) in Light and Dark modes:
- **Round 1 findings fixed in Round 2**:
  1. Eliminated duplicate `Đăng xuất` header button on desktop caused by `.lx-button` display specificity overriding `md:hidden`.
  2. Moved Admin/Staff horizontal tabs onto a dedicated full-width underline strip so all 7 Vietnamese labels fit with zero clipping at `1280px–1920px`.
  3. Raised peeking folder preview paper inside `NotebookFolder` so document previews sit cleanly above the stepped folder notch.
  4. Defaulted initial library selection to the active notebook containing documents so the Info panel immediately displays real storage metadata.
- **Zero horizontal overflow** across all 7 tested viewports and **zero unhandled page errors**.

## 4. Global Tooling Verification
- **UI UX Pro Max**: Verified globally (`~/.agents/skills/ui-ux-pro-max` and `~/.codex/skills/ui-ux-pro-max`); readable by Neon, Codex Developer, and Codex BA/QA; design queries executed via Python script.
- **shadcn MCP Server (Global)**: Configured in `C:\Users\ADMIN\.gemini\config\mcp_config.json` and `C:\Users\ADMIN\.codex\config.toml`. Live registry discovery confirmed across all three agent contexts:
  - Neon: `dashboard` (`dashboard-01`), `sidebar` (31 items), `resizable` (5 items).
  - Codex Developer (`gpt-6.1-sol`, high): `table` (18 items including `@shadcn/table`, `@shadcn/data-table-demo`).
  - Codex BA/QA (`gpt-6.1-sol`, high): `dialog` (9 items) and `tooltip` (15 items).
