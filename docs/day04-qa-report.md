# Lexora — Day 04 QA & Reliability Acceptance Report (21/12/2026)

## 1. Acceptance Verdict
**ACCEPTED FOR DAY 04 SPRINT SCOPE (LOCAL VERIFICATION COMPLETE)** — All business requirements from `Lexora-Dev-Sprints.pdf` (Day 04: *"Nhận PDF và tiếp tục sau gián đoạn"*) and Engineering Report Section C1 (C1.01–C1.10) passed automated backend, independent QA, failure-recovery, live subprocess demonstrations, Playwright E2E, Visual QA across 7 viewports, and full repository regression.

## 2. Automated Test Suite Summary
| Suite | Command / Scope | Result | Notes |
| --- | --- | --- | --- |
| **Day 04 Backend + Independent QA** | `pytest tests/test_day04_ingestion_backend.py tests/test_day04_ingestion_qa.py -q` | **80 passed, 1 skipped, 0 failed** | 1 skip = Windows symlink creation privilege (`os.symlink` requires Admin/Dev Mode). |
| **Day 04 Playwright E2E (Live Stack + Standalone Worker)** | `pytest tests/test_day04_e2e.py -v` (`:3014` + `:8014` + `worker --poll-interval 0.2`) | **8 passed, 0 failed** | 30-page upload, real partial progress checkpoints, reload persistence, Reader canvas, corrupted PDF alert, cross-account 404, Light/Dark × 1440/390/375 keyboard. |
| **Day 02 Playwright E2E Regression** | `pytest tests/test_web_e2e_day02.py -v` (`:3014`) | **19 passed, 0 failed** | Zero regression on Landing, Auth, RBAC, Admin, Staff, mobile 320–1440, Vietnamese. |
| **Day 03 Playwright E2E Regression** | `pytest tests/test_day03_e2e.py -v` (`:3014`) | **10 passed, 1 fixture-gated** | All 10 standard journeys (dual isolation, 7 viewports, logout/back, session revocation) passed; 11th requires disposable `LEXORA_DAY03_E2E_GRANT_ID`. |
| **Full Repository Regression (Non-E2E)** | `pytest tests --ignore=...e2e... -q` | **537 passed, 2 skipped, 0 failed** | Covers Desktop (`songngu/`), Releases, Day 02 Auth/RBAC, Day 03 Library, Day 04 Ingestion/Worker/Recovery. |
| **Frontend Static Verification** | `frontend/web`: `npm run typecheck && npm run lint && npm run build` | **0 errors, 0 warnings, 9/9 routes built** | Verified against default `LEXORA_API_ORIGIN=http://127.0.0.1:8000`. |

## 3. Five Mandatory Live Demonstrations (Verified Against Live API + Standalone Worker Subprocess)
Executed against isolated FastAPI (`127.0.0.1:8014`), Next.js (`127.0.0.1:3014`), and real standalone worker CLI (`python -m backend.ingestion.worker`) with zero mocks:

| Demo | Scenario | Concrete Runtime Evidence | Result |
| --- | --- | --- | --- |
| **Demo 01** | Real PDF upload -> private storage -> worker extraction -> Reader | Uploaded `Báo cáo Nghiên cứu — Quang phổ 2026.pdf` (4 pages, 3,014 bytes) -> `op_3f0eade826524a149dc877c3354cdef2`, `doc_bcf45b89688e4b23a1424a3bd7df6d62`, `ver_a67289d957584c20996afe784c887a43`, `job_9c5414eaa3294ed88abc7cb0de4c3058`. Worker extracted 4/4 pages (2 blocks/page, status `extracted`), usage `0 -> 1`, rendered real PDF canvas + `Khối chữ` tab in Reader. | **PASS** |
| **Demo 02** | Worker process stop after 1 page -> restart -> resume without duplicates | Uploaded 3-page PDF -> `job_10a2e2419617462095578df07d67d198`, `ver_9a8ce31c0a6644c08893e2aa792e5187`. Subprocess run #1 (`--max-pages-per-run 1`) committed `pages_before_stop=[1]` and exited; subprocess run #2 resumed from page 2 -> `pages_after_restart=[1, 2, 3]`, `duplicate_pages=0`, final status `completed`. (2-page crash recovery also verified in `test_day04_ingestion_qa.py`.) | **PASS** |
| **Demo 03** | Duplicate / retry upload with same `Idempotency-Key` | Resubmitted Demo 02 upload with identical `Idempotency-Key` -> HTTP `202` with `reused=true`, `same_version_id=true`, usage stayed `2/3` (no duplicate version, job, or usage row). | **PASS** |
| **Demo 04** | Corrupted PDF upload | Uploaded invalid PDF payload -> HTTP `422 INVALID_PDF` with clear Vietnamese alert in `UploadPdfDialog`, no document/version/job created, staging cleaned, usage remained `0/3`. | **PASS** |
| **Demo 05** | Cross-account isolation (Account B accessing Account A's uploaded PDF) | Account B (`lan.vo@lexora.local`) requested Account A's document, job, progress, PDF content, and extracted pages -> `404` on all 5 routes; `5` denial audit entries persisted in `audit_logs`. | **PASS** |

## 4. Reliability, Concurrency & Security Checks Verified
- **Lease Fencing**: Stale worker with outdated `(lease_token, lease_generation)` cannot overwrite checkpoints or final status after a new worker claims the expired lease.
- **Concurrent Admission**: Two simultaneous DB connections submitting the same `Idempotency-Key` or competing for the last Free monthly upload slot (3/3) yield exactly one accepted record and zero quota over-allocation.
- **Scanned PDF Handling**: Image-only PDFs without text layers are classified honestly as `needs_ocr` (blank pages as `empty`) without invoking Desktop Tesseract or fabricating text.
- **Delete Does Not Refund Quota**: Deleting an accepted document preserves its `upload_usage` record (`used_uploads` unchanged).
- **Database Upgrade Compatibility**: Day 04 migration upgrades an existing Day 03 SQLite database in place while preserving existing notebooks, documents, versions, grants, and sessions.

## 5. Visual QA & Dark Mode Ergonomics Verification
- **Viewports Tested**: `1920`, `1440`, `1366`, `1280`, `768`, `390`, `375` — **0 horizontal overflow**, **0 page errors**, **0 console errors**.
- **Vietnamese Typography**: Verified filenames with diacritics (`Báo cáo Nghiên cứu — Quang phổ 2026.pdf`), quota banners, progress labels (`Đã xử lý X/Y trang`), and error alerts render cleanly without clipping or mojibake.
- **Dark Mode Refresh (Warm Charcoal & Muted Sage)**: Visually inspected across Landing, User Library, Upload Dialog, and PDF Reader at 1440px + automated E2E Light/Dark checks at 1440/390/375 — confirmed zero neon cyan (`#5EEAD4`) glare, comfortable off-white ink (`#E4E6E4`) on warm charcoal (`#161717` / `#212323`), crisp selected folder preview text, and preserved Light Mode emerald identity.

## 6. Known Limitations & Transparent Disclosure
1. **Windows Symlink Privilege Skips**: 2 symlink-rejection tests skip automatically on Windows when running without Administrator/Developer Mode symlink creation privileges (non-symlink traversal/ADS/drive checks all run and pass).
2. **Token Allowance Adapter**: `DevSampleTokenAllowanceAdapter` is a development stub (`token_allowance_is_sample_data=True`) providing the clean contract for Day 05 Token Ledger integration.
3. **OCR Pipeline Deferred**: Scanned PDFs are detected and marked `needs_ocr`, while full asynchronous OCR execution is deferred past Day 04.
4. **GitHub Actions CI**: `.github/workflows/quality.yml` was updated with the `web-frontend` job and verified locally (`npm ci`/`lint`/`typecheck`/`build`), not yet triggered on GitHub remote runners (local-only commit policy).
