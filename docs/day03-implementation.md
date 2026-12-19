# Lexora — Day 03 Implementation Summary (20/12/2026)

## 1. Mission & Scope
Day 03 implements **Personal Library Isolation, Resource-Level Authorization, Document & Version Ownership, Private PDF Storage, Active-Session Permission Revocation, Audit Evidence**, and a **complete Lexora Emerald Green UI/UX Redesign** across all three workspaces (`/app`, `/app/notebooks/[notebookId]/documents/[documentId]`, `/admin`, `/staff`) while preserving 100% of Day 01 Desktop and Day 02 Web functionality.

## 2. Backend Architecture (`lexora_web/library/`)
- **Layered Separation**:
  - `schema.py`: Additive, idempotent SQLite DDL (PostgreSQL-ready) with `PRAGMA foreign_keys = ON`.
  - `models.py` / `schemas.py`: Strict Pydantic public allowlists — `storage_key` and filesystem paths are never serialized in any API response.
  - `storage.py`: `PrivateStorageAdapter` protocol + `LocalPrivateStorage` (`LEXORA_PRIVATE_STORAGE_DIR` or `<db_dir>/private_storage`) with strict path-traversal, Windows drive/ADS, and symlink/junction rejection, plus bounded HTTP single-range streaming.
  - `repository.py`: Ownership-scoped SQLite queries where visibility predicates precede `SEARCH`, `COUNT`, and `LIMIT/OFFSET` pagination.
  - `policy.py`: Centralized `LibraryPolicy` invoked on every request (never cached across requests) with independent committed audit denial logging (`audit_logs`).
  - `service.py`: Use cases (`create_notebook`, `patch_notebook`, `document_detail`), operational metadata telemetry (`telemetry`), and idempotent dev/test fixture seeding (strictly disabled in `staging`/`production`).
  - `router.py`: REST API mounted in `lexora_web/app.py` with `X-Request-ID` correlation middleware and preserved security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Referrer-Policy`).

## 3. Database Schema & Composite Ownership Integrity
Aligned with Engineering Report Figure 25 (`User -> Notebook -> Document -> DocumentVersion -> ProcessingProgress & Citations`):
- `notebooks(id, owner_id, title, description, status, created_at, updated_at, UNIQUE(owner_id, id))`
- `documents(id, owner_id, notebook_id, title, original_filename, category, status, created_at, updated_at, UNIQUE(owner_id, id), FOREIGN KEY(owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE)`
- `document_versions(id, owner_id, document_id, version_number, content_hash, storage_key, page_count, file_size, status, created_at, UNIQUE(owner_id, id), UNIQUE(document_id, version_number), FOREIGN KEY(owner_id, document_id) REFERENCES documents(owner_id, id) ON DELETE CASCADE)`
- `document_processing_progress(..., FOREIGN KEY(owner_id, document_version_id) REFERENCES document_versions(owner_id, id) ON DELETE CASCADE)`
- `citations(..., FOREIGN KEY(owner_id, document_version_id) REFERENCES document_versions(owner_id, id) ON DELETE CASCADE)`
- `resource_access_grants(id, resource_type, resource_id, owner_id, grantee_user_id, permission, expires_at, revoked_at, created_at)`

Composite foreign keys enforce at the SQLite engine level that a document, version, progress row, or citation owned by User A can never reference a parent owned by User B.

## 4. Authorization Policy & HTTP Contract
| Caller / Case | HTTP Status | Error Code | Audit Decision & Reason |
| --- | --- | --- | --- |
| Guest / expired / revoked session | `401` | `unauthenticated` / `session_expired` / `session_revoked` | `deny` (`UNAUTHENTICATED` / `SESSION_EXPIRED`) |
| Owner (`owner_id == ctx.user.id`) | `200` / `201` / `206` | — | Allow |
| Non-owner User with active read grant | `200` / `206` (read-only; `403` on owner-only PATCH) | — | Allow |
| Non-owner User with revoked/expired grant | `403` | `ACCESS_REVOKED` | `deny` (`ACCESS_REVOKED`) |
| Non-owner User never granted | `404` | `RESOURCE_NOT_FOUND` (no existence leak) | `deny` (`RESOURCE_OWNERSHIP_MISMATCH`) |
| Staff / Admin requesting private user resource | `403` | `RESOURCE_ACCESS_DENIED` | `deny` (`RESOURCE_ACCESS_DENIED`) |

### Library & Admin Endpoints
- `GET /api/notebooks`, `POST /api/notebooks` (CSRF), `GET /api/notebooks/{notebook_id}`, `PATCH /api/notebooks/{notebook_id}` (CSRF, owner-only)
- `GET /api/notebooks/{notebook_id}/documents`, `GET /api/documents`, `GET /api/documents/{document_id}`
- `GET /api/documents/{document_id}/versions`, `GET /api/document-versions/{version_id}`
- `GET /api/document-versions/{version_id}/content` (`Range` `206`, `?download=1`, `Cache-Control: no-store, private`)
- `GET /api/document-versions/{version_id}/progress`
- `GET /api/document-versions/{version_id}/citations`, `GET /api/citations/{citation_id}`
- `GET /api/admin/resource-grants`, `POST /api/admin/resource-grants/{grant_id}/revoke` (Admin + CSRF)
- `POST /api/admin/users/{user_id}/revoke-sessions` (Admin + CSRF)

## 5. Frontend Workspace Redesign (`apps/web/`)
All workspaces retain Lexora's emerald green identity (`#165B52`, `#0D8E85`, `#E0F2EC`, `#F2F8F4`, obsidian dark `#091311`/`#12231F`), Lexend + JetBrains Mono typography, dark/light mode, and VI/EN switcher:
- **User Library (`/app`)**: 3-column Kintsugi-inspired folder workspace (`LibrarySidebar`, `NotebookFolder` with sculpted folder tab + peeking paper layers + emerald selected state, `DocumentList` grid/list views, collapsible `DocumentInfoPanel` + mobile `Sheet`).
- **User PDF Reader (`/app/notebooks/[notebookId]/documents/[documentId]`)**: Reference-03-inspired layout strictly in Lexora emerald green (zero orange): 56px tool rail with tooltips, top document tab bar, `pdfjs-dist` DPR-scaled canvas renderer (`PdfCanvasViewer`) fetching protected bytes without weakening `X-Frame-Options: DENY`, `ResizableSplit` handle, real version switcher (`v2`/`v1`), real authorized progress & citations (`AssistantPanel`), BFCache `pageshow` + `Cache-Control: no-store` guard, and dedicated Access Denied/Revoked view.
- **Admin Workspace (`/admin`) & Staff Workspace (`/staff`)**: Sypher-inspired operational top-bar (`OpsShell`) with full-width non-clipping Vietnamese tab row, hairline quadrant telemetry from live DB metrics, inline-filtered audit logs with pagination, and `ConfirmDialog` before revoking staff grants, resource grants, or user sessions.

## 6. Seeded Dev Accounts & Local Run Instructions
- **Account A (User)**: `minh.nguyen@lexora.local` (`nb_minh_science` -> `Light and Color` v1 & v2, `nb_minh_notes`)
- **Account B (User)**: `lan.vo@lexora.local` (`nb_lan_econ` -> `Market Days` v1)
- **Staff Active**: `linh.tran@lexora.local` · **Staff Expired**: `huy.le@lexora.local` · **Admin**: `an.pham@lexora.local`

```powershell
# 1. Start FastAPI backend (port 8000)
.\.runtime\Scripts\python.exe -m uvicorn lexora_web.app:app --host 127.0.0.1 --port 8000

# 2. Build & start Next.js frontend (port 3000)
Set-Location apps\web
npm.cmd run build
npm.cmd run start -- -H 127.0.0.1 -p 3000
```

## 7. Real vs. Simulated Boundaries & Day 04 Readiness
- **Real**: Ownership schema & composite FKs, private local PDF storage with HTTP Range + auth on every request, cross-account isolation, grant/session revocation, audit logging, real `pdfjs-dist` PDF rendering, notebook create/rename/search, Admin telemetry & confirmation-gated revocation.
- **Simulated / P0 Preview**: Local Dev OIDC IdP (blocked in production), P0 AI Assistant reply preview (no external LLM calls), P0 token quota numbers, P0 Staff sample queues, and Day 04 PDF upload dialog notice.
- **Ready for Day 04**: `PrivateStorageAdapter`, immutable `document_versions(content_hash, storage_key, version_number)`, and `document_processing_progress` tables are ready for resumable PDF ingestion without schema redesign.
