# Lexora — Day 04 Implementation Summary (21/12/2026)

## 1. Mission & Scope
Day 04 implements **Reliable PDF Ingestion, Private Storage (Streaming + Staging + Atomic Publish), Idempotent Upload, Persistent Background Processing, Page-Level Checkpoints, Failure Recovery, Upload Usage Accounting**, and a **Production-Quality Upload & Progress Experience** across backend (`lexora_web/ingestion/`, `lexora_web/library/storage.py`) and frontend (`apps/web/`), reusing the existing Desktop PDF extraction engine (`songngu/pdf/pages.py`) without breaking Day 01 Desktop, Day 02 Auth/RBAC/Releases, or Day 03 Library Isolation.

Additionally, based on Product Owner visual feedback, Dark Mode tokens (`[data-theme="dark"]`) were refreshed to an eye-comfort **Warm Charcoal & Muted Sage** palette (`#161717` / `#212323` canvas/surfaces, `#E4E6E4` off-white text, `#2B7A6B` / `#7CC0B1` muted sage accents, eliminating neon `#5EEAD4` / `#E5F38C` glare) while preserving Light Mode and Lexora's emerald green brand identity.

## 2. Architecture Overview
All long-running PDF extraction runs outside the HTTP request lifecycle via a SQLite-backed persistent queue and a standalone Python worker process (`python -m lexora_web.ingestion.worker`).

```mermaid
flowchart LR
  UI["Next.js Upload Dialog<br/>(FormData + Idempotency-Key)"] -->|POST /api/notebooks/:id/documents| API["FastAPI Ingestion Router"]
  API --> Policy["LibraryPolicy<br/>(Session + CSRF + Owner-only)"]
  Policy --> Stage["LocalPrivateStorage<br/>(Stream -> Staging + SHA-256)"]
  Stage --> Valid["Multi-Layer PDF Validator<br/>(Magic + PyMuPDF + Pages + Encrypted)"]
  Valid --> Tx["SQLite BEGIN IMMEDIATE Tx<br/>(Idempotency + Dedup + Usage + Job)"]
  Tx --> Publish["Atomic Publish<br/>(os.replace -> Private Storage)"]
  Publish -->|HTTP 202 Accepted| UI
  Worker["Standalone Worker Process<br/>(python -m lexora_web.ingestion.worker)"] -->|Lease Claim + Fencing| DB[("SQLite WAL<br/>ingestion_jobs & document_pages")]
  Worker -->|Job-scoped temp source.pdf| Engine["Desktop Engine Adapter<br/>(songngu.pdf.pages)"]
  Engine -->|Per-Page Atomic Checkpoint| DB
  UI -.->|Controlled Polling 1.5s / 5s hidden| Progress["GET /api/document-versions/:id/progress<br/>GET /api/ingestion-jobs/:id"]
```

### Why SQLite-Backed Queue for P0 (and Upgrade Triggers)
- **P0 Fit**: Zero external infrastructure (no Redis/Kafka/Celery), single-host Windows/Linux portability, ACID transactions combining job state, page checkpoints, idempotency records, and upload usage in one database with `PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, and `busy_timeout=15000`.
- **Upgrade Triggers (Post-P0)**: Migrate `IngestionRepository` + `PrivateStorageAdapter` behind their existing Python boundaries to PostgreSQL (`FOR UPDATE SKIP LOCKED`) + S3/R2 object storage + dedicated queue broker once sustained concurrency exceeds single-node SQLite write throughput (>50 concurrent uploads/min), horizontal multi-host workers are required, or object storage must decouple from local disk.

## 3. Module Boundaries (`lexora_web/ingestion/`)
| Module | Responsibility |
| --- | --- |
| `lexora_web/ingestion/schema.py` | Additive, idempotent Day 04 DDL (`upload_operations`, `ingestion_jobs`, `document_pages`, `upload_usage`) with composite `(owner_id, ...)` foreign keys and unique constraints. |
| `lexora_web/ingestion/schemas.py` | Strict public Pydantic response models (`UploadAcceptedResponse`, `IngestionJobResponse`, `VersionPagesResponse`, `UploadUsageResponse`). Never exposes `storage_key` or physical paths. |
| `lexora_web/ingestion/validation.py` | Multi-layer PDF validation: non-empty check, `%PDF-` magic header, streaming size cap, PyMuPDF structural open & page inspection, encrypted/password detection, page-count cap, and Vietnamese user-facing messages. |
| `lexora_web/ingestion/accounting.py` | Owner-scoped monthly upload usage accounting (`Free` limit: 3 PDFs/period, atomic admission, duplicate prevention, no refund on delete) plus Day 05 `TokenAllowanceAdapter` interface (`DevSampleTokenAllowanceAdapter` explicitly flagged `token_allowance_is_sample_data=True`). |
| `lexora_web/ingestion/repository.py` | Scoped SQLite persistence: idempotent upload admission, content deduplication, atomic lease claiming (`lease_generation` + `lease_token`), lease-fenced heartbeat/checkpoint/finalize/retry writes, and page/block queries. |
| `lexora_web/ingestion/service.py` | Coordinates staging, validation, policy enforcement, idempotent/deduplicated admission, atomic publish, staging cleanup, and audit logging. |
| `lexora_web/ingestion/router.py` | REST endpoints: `POST /api/notebooks/{notebook_id}/documents`, `GET /api/ingestion-jobs/{job_id}`, `GET /api/document-versions/{version_id}/pages`, `GET /api/user/upload-usage`. |
| `lexora_web/ingestion/extraction.py` | Thin adapter (`DesktopPdfExtractionAdapter`) reusing `songngu.pdf.pages.extract` & `songngu.pdf.pages.normalize` inside an isolated job-scoped temporary directory (`source.pdf`), preserving page geometry and block bounding boxes; classifies image-only/blank pages without text layers as `needs_ocr` / `empty` without invoking Desktop Tesseract or fabricating text. |
| `lexora_web/ingestion/recovery.py` | Permanent vs transient error classification, bounded exponential backoff (`compute_retry_delay`), and stale staging reconciliation (`reconcile_staging_objects`). |
| `lexora_web/ingestion/worker.py` | Standalone `IngestionWorker` CLI (`python -m lexora_web.ingestion.worker`) with `--once`, `--max-jobs`, `--max-pages-per-run`, `--poll-interval`, `--lease-seconds`, graceful SIGINT/SIGTERM handling, lease renewal, and lease-fenced checkpoint commits. |

## 4. Database Schema & Migration Safety
Additive tables migrated safely on top of Day 03 (`lexora_web/database.py`):
- `upload_operations`: `UNIQUE(owner_id, operation_key)` — guarantees request idempotency across retries and concurrent tabs, storing `request_fingerprint` (`notebook_id + content_hash + title`) to reject reused keys with mismatched payloads (`409 IDEMPOTENCY_CONFLICT`).
- `ingestion_jobs`: `UNIQUE(document_version_id)`, composite `FOREIGN KEY(owner_id, document_version_id) REFERENCES document_versions(owner_id, id)`, tracking `status`, `stage`, `total_pages`, `completed_pages`, `attempts`, `max_attempts`, `lease_owner`, `lease_token`, `lease_generation`, `lease_expires_at`, `next_retry_at`, `error_code`.
- `document_pages`: `UNIQUE(document_version_id, page_number)`, composite `FOREIGN KEY(owner_id, document_version_id)`, persisting `width`, `height`, `rotation`, `extraction_status` (`extracted` / `needs_ocr` / `empty`), `blocks_json` (schema-validated blocks + bounding boxes), and `extracted_at` atomically alongside `ingestion_jobs.completed_pages` and `document_processing_progress`.
- `upload_usage`: `UNIQUE(owner_id, operation_id)` and `UNIQUE(owner_id, document_version_id)` — enforces exactly-once billing per logical accepted upload; survives document deletion without auto-refunding quota.

Migration verified on: (1) fresh DB initialization, (2) upgrade from Day 03 schema with existing notebooks/documents/versions/grants preserved, and (3) repeated app startups (idempotent).

## 5. Private Storage & Atomic Publish (`lexora_web/library/storage.py`)
`LocalPrivateStorage` preserves all Day 03 methods (`write`, `size`, `read_range`) and adds:
- `stage_stream(chunks, max_bytes)` -> streams chunks to `<root>/.staging/<uuid>.part`, computes SHA-256 incrementally, and aborts immediately if `max_bytes` is exceeded (413) without buffering oversized payloads in RAM.
- `publish(staged, key)` -> verifies destination does not overwrite an existing published version, creates parent directories safely, and performs atomic `os.replace`.
- `cleanup_staging(staged)` and `reconcile_orphaned_staging(max_age_seconds)` -> cleans abandoned staging files safely without touching published versions or active uploads.
- Rejects path traversal, Windows drive letters / Alternate Data Streams, and symlinks/junctions.

## 6. Idempotency, Deduplication & Concurrency Contract
1. **Request Idempotency (`Idempotency-Key` header)**:
   - Same `owner_id` + same `operation_key` + matching fingerprint -> HTTP `202` with `reused: true`, returning existing `document_id`, `version_id`, `job_id`, and live status without creating duplicate rows or charging additional upload usage.
   - Same `owner_id` + same `operation_key` + different notebook/file/title -> HTTP `409 IDEMPOTENCY_CONFLICT`.
   - Different `owner_id` + same `operation_key` -> fully isolated (`UNIQUE(owner_id, operation_key)`).
2. **Content Deduplication (Notebook-Scoped)**:
   - Same `owner_id` + same `notebook_id` + same `content_hash` + same normalized import scope -> reuses existing logical document version (`reused: true`), no duplicate version, no duplicate job, no extra upload charge.
   - Cross-account content hashes are **never** deduplicated (prevents existence side-channel leaks).
   - Same user uploading the same PDF into a *different* notebook is permitted and accounted separately.
3. **Concurrency**:
   - SQLite `BEGIN IMMEDIATE` transactions + database `UNIQUE` constraints guarantee two concurrent uploads with the same `Idempotency-Key` or last Free quota slot produce exactly one accepted version, one job, and one usage record (or clean `429 UPLOAD_QUOTA_EXCEEDED`).

## 7. Job State Machine, Lease Fencing & Page-Level Recovery
```mermaid
stateDiagram-v2
  [*] --> queued: Accepted upload (202)
  queued --> running: Worker claims lease (gen = gen + 1)
  running --> running: Commit page N checkpoint (lease-fenced)
  running --> retry_wait: Transient error & attempts < max_attempts
  retry_wait --> running: Backoff elapsed -> new lease claim
  running --> completed: All pages committed -> Version READY
  running --> failed: Permanent error OR max_attempts exhausted -> Version FAILED
```

- **Lease Fencing**: Every claim increments `lease_generation` and mints a new `lease_token`. Every checkpoint write, heartbeat renewal, retry schedule, and finalization includes `WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_generation = ?`. If a slow or zombie worker loses its lease to a new worker, its late writes affect `0` rows and are rejected without corrupting newer state.
- **Page-Level Checkpoints**: After extracting page `p`, the worker writes the `document_pages` row (`ON CONFLICT DO NOTHING` / idempotent), recalculates `completed_pages`, updates `document_processing_progress`, and refreshes `updated_at` in a single atomic transaction. On restart after page 1 or page 2, the worker reads already-committed page numbers from `document_pages` and skips directly to the first missing page.

## 8. Upload API & Error Contract
- `POST /api/notebooks/{notebook_id}/documents` (`multipart/form-data`, `X-CSRF-Token`, optional `Idempotency-Key`) -> `202 Accepted`
- `GET /api/ingestion-jobs/{job_id}` -> `200 OK` (owner-only; `404` for other users, `403` for Admin/Staff/revoked)
- `GET /api/document-versions/{version_id}/progress` -> `200 OK` (real worker progress + fallback for Day 03 seeded versions)
- `GET /api/document-versions/{version_id}/pages` -> `200 OK` (`document_version_id`, `page_count`, `pages[]` with blocks & bounding boxes)
- `GET /api/user/upload-usage` -> `200 OK` (`billing_period`, `plan_code`, `used_uploads`, `upload_limit`, `remaining_uploads`, `token_allowance_available`, `token_allowance_is_sample_data`)

| Condition | HTTP | Error Code | Upload Quota Charged? |
| --- | --- | --- | --- |
| Unauthenticated / expired session | `401` | `unauthenticated` / `session_expired` | No |
| Missing/invalid CSRF or non-owner read grant | `403` | `csrf_invalid` / `RESOURCE_ACCESS_DENIED` | No |
| Notebook belongs to another user | `404` | `RESOURCE_NOT_FOUND` | No |
| Reused `Idempotency-Key` with different payload | `409` | `IDEMPOTENCY_CONFLICT` | No |
| File exceeds `LEXORA_UPLOAD_MAX_BYTES` (default 25 MB dev) | `413` | `FILE_TOO_LARGE` | No |
| Non-PDF MIME/extension/signature | `415` | `UNSUPPORTED_FILE_TYPE` | No |
| Corrupted, empty, password-protected, or >max pages PDF | `422` | `INVALID_PDF` / `PASSWORD_PROTECTED_PDF` / `TOO_MANY_PAGES` | No |
| Free monthly quota exhausted (3/3) | `429` | `UPLOAD_QUOTA_EXCEEDED` | No |

## 9. Configurable Development Limits (`lexora_web/config.py`)
All limits are environment-configurable (values below are P0 development defaults, not hard business commitments):
- `LEXORA_UPLOAD_MAX_BYTES` = `26214400` (25 MiB)
- `LEXORA_UPLOAD_MAX_PAGES` = `200`
- `LEXORA_FREE_UPLOAD_LIMIT` = `3`
- `LEXORA_JOB_LEASE_SECONDS` = `60`
- `LEXORA_JOB_MAX_ATTEMPTS` = `3`
- `LEXORA_EXTRACTION_TIMEOUT_SECONDS` = `60`

## 10. Frontend Upload, Progress, Reader & Dark Mode Updates (`apps/web/`)
- `apps/web/src/lib/api.ts`: Fixed `apiFetch` to preserve `FormData` multipart boundaries (no forced `application/json`), added `uploadNotebookPdf`, `fetchIngestionJob`, `fetchVersionPages`, `fetchUploadUsage`.
- `apps/web/src/components/workspaces/user/UploadPdfDialog.tsx`: Real drag-and-drop & file picker dialog, notebook selector, Free quota indicator (`PDF lỗi không trừ lượt`), client-side pre-validation + focusable `role="alert"` Vietnamese error summary, stable `Idempotency-Key` preserved across retries, indeterminate upload bar, and honest abort message (never falsely claims server job cancellation).
- `apps/web/src/components/workspaces/user/UserWorkspace.tsx`, `DocumentList.tsx`, `DocumentInfoPanel.tsx`: Controlled single-loop progress polling (1.5s active tab / 5s hidden tab, stops automatically on terminal states, cancels on unmount/logout), live page progress (`Đã xử lý X/Y trang`), and quota refresh.
- `apps/web/src/components/workspaces/user/reader/ReaderWorkspace.tsx`, `AssistantPanel.tsx`: Keeps `latest_ready_version` usable if a newer version fails, polls active processing versions, and adds the **Khối chữ (`Extracted`)** tab rendering real extracted page blocks and statuses (`extracted` / `needs_ocr` / `empty`).
- **Warm Charcoal & Muted Sage Dark Mode** (`tokens.css`, `globals.css`, `workspaces.css`, `NotebookFolder.tsx`, `HeroInkCanvas.tsx`): Replaced glaring `#5EEAD4` / `#2DD4BF` / `#E5F38C` dark accents with eye-friendly warm charcoal (`#161717` / `#212323`) and muted sage (`#2B7A6B` / `#7CC0B1`).

## 11. Real vs Sample / Development-Only Breakdown
| Component | Status | Notes |
| --- | --- | --- |
| Streaming upload, staging, SHA-256, atomic publish | **Real** | Disk-backed private storage with chunked streaming and `os.replace`. |
| Multi-layer PDF validation & Desktop `songngu.pdf.pages` extraction | **Real** | Reuses Desktop PyMuPDF extraction engine; persists blocks & bounding boxes. |
| SQLite WAL persistent queue, lease fencing, page checkpoints, crash recovery | **Real** | Verified with standalone subprocess stop/restart (`python -m lexora_web.ingestion.worker`). |
| Monthly upload usage accounting & Free 3-PDF atomic enforcement | **Real** | Persisted in `upload_usage` with DB unique constraints. |
| Cross-account authorization (`404`/`403`) & denial audit logging | **Real** | Enforced on upload, job, progress, content, and pages endpoints. |
| Scanned PDF detection (`needs_ocr`) | **Real detection / OCR deferred** | Accurately flags image-only pages as `needs_ocr` without fabricating text; full OCR pipeline is post-Day 04. |
| Token allowance check (`TokenAllowanceAdapter`) | **Dev Sample Adapter** | `DevSampleTokenAllowanceAdapter` returns `token_allowance_is_sample_data=True`; ready for Day 05 Token Ledger swap. |
| CI `web-frontend` job in `.github/workflows/quality.yml` | **Local-verified** | Added `lint`, `typecheck`, `build`; verified locally, not yet executed on GitHub Actions remote. |

## 12. Local Run Instructions (3 Terminals)
```powershell
# Terminal 1 — FastAPI backend (port 8000)
.\.runtime\Scripts\python.exe -m uvicorn lexora_web.app:app --host 127.0.0.1 --port 8000

# Terminal 2 — Standalone Persistent Ingestion Worker
.\.runtime\Scripts\python.exe -m lexora_web.ingestion.worker --poll-interval 0.5

# Terminal 3 — Next.js frontend (port 3000)
Set-Location apps\web
npm.cmd run dev
```
