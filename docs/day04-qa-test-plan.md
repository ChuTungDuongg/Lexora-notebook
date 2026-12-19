# Lexora Day 04 independent QA plan

Owner: Agent 2, BA / Reliability QA / Automation. Technical Lead: Neon Antigravity.
Scope: this plan, `tests/test_day04_ingestion_qa.py`, `tests/test_day04_e2e.py` only.
No production edits, existing-test weakening, subagents, or git push.

## Contract and acceptance criteria

`POST /api/notebooks/{notebook_id}/documents` accepts multipart `file`, optional
`title`, `Idempotency-Key`, and `X-CSRF-Token`. Assert 202 / `reused:false` for
first acceptance and 200 / `reused:true` for replay. Errors: empty 400,
unsupported content 415 (including plain text renamed `.pdf`), conflict 409,
oversized 413, damaged/password/page-limit 422, Free quota 429.
GET job, version progress, extracted pages and upload usage must use persisted
state, enforce authorization, and never expose physical paths/storage keys.
No expectation accepts multiple error codes to hide a contract mismatch.

Current integration wire mappings: upload IDs are `document_id`, `version_id`,
`job_id` (resource envelopes are also explicitly recognized); usage counter is
`used_uploads`. Pages contain nested `blocks`, `page_number`, `block_index` and
`extraction_status`. Existing library progress returns a flat resource with a numeric `progress`.
The integration must preserve those existing semantics or the Architect must
approve a mapping update. Missing routes/modules/schema are failures, not skips.

Default admission limits observed in validation: 25 MiB, 200 pages. Test one byte
over the byte limit with PDF bytes plus padding, and a synthetic 201-page PDF.
Free allowance is three accepted distinct uploads per billing period. Duplicate
replays are resolved before quota checks, including after allowance exhaustion.
An owner/notebook/content match with unchanged extraction configuration reuses
the accepted document/version/job even when a new operation ID is supplied.

## Fixtures and execution

All backend tests create disposable `tmp_path` DB/private storage; authenticate
A `minh.nguyen@lexora.local`, B `lan.vo@lexora.local`, Staff
`linh.tran@lexora.local`, Admin `an.pham@lexora.local` through the real dev IdP.
Every HTTP actor has a distinct TestClient/cookie jar. Concurrent cases use
separate app instances and clients against one SQLite file, with a barrier and
ThreadPoolExecutor. Never share a mutable login cookie jar between threads.

PyMuPDF creates 1/3/5-page text PDFs, a raster-image-only PDF with zero text,
AES-256 encrypted PDF (`user_pw="secret"`, `owner_pw="owner"`), owner-restricted
PDF with an empty user password, empty bytes, non-PDF text and broken PDF bytes.
No private documents or external fixtures are used. Fixture integrity is tested.

Run backend acceptance:

```powershell
.runtime/Scripts/python.exe -m pytest tests/test_day04_ingestion_qa.py -q
```

Worker continuation runs real NEW subprocesses with:

```text
python -m lexora_web.ingestion.worker --db <isolated-db> --storage-dir <isolated-storage> --once --max-pages-per-run 1
python -m lexora_web.ingestion.worker --db <isolated-db> --storage-dir <isolated-storage> --once --max-pages-per-run 2
python -m lexora_web.ingestion.worker --db <isolated-db> --storage-dir <isolated-storage> --once
```

The first two commands are separate parameterized scenarios, each starting with
a fresh 5-page job. Check persisted page checkpoints BEFORE restart; compare
original committed pages/blocks AFTER restart, inspect skip/extract worker
summaries, verify ordered unique page/block identities and synthetic source text.
An additional idle run must leave completion unchanged. This tests graceful
process interruption; abrupt kill/power loss remains a separate manual scenario.

Live E2E requires a fresh disposable seeded frontend/backend/private storage and
a real worker, with A having an unused Free allowance. Set
`LEXORA_DAY04_PHASE=3`, `LEXORA_DAY04_E2E_ISOLATED=1`, optionally
`LEXORA_E2E_BASE_URL` and `LEXORA_E2E_BROWSER_CHANNEL`. Neither gate is implicit;
phase missing skips, isolation missing after phase opt-in fails. Run serially:

```powershell
.runtime/Scripts/python.exe -m pytest tests/test_day04_e2e.py -q
```

The upload journey uses 30 synthetic pages, requires real observed partial
checkpoints and 100% completion, closes the dialog, refreshes, opens Reader and
requires a visible canvas with nonzero dimensions. For deterministic partial
progress, start the real worker with `--once --max-pages-per-run 1` after browser
acceptance, allow polling to observe the checkpoint, then start another real
worker to finish. Do not mock progress or intercept API responses. A worker
finishing before any partial observation is an unmet test prerequisite, not a
silent success. Never run this suite against a shared live dataset.

## Requirement traceability matrix

`A` = automated backend test in `test_day04_ingestion_qa.py`; `E` = live test in
`test_day04_e2e.py`; `M` = explicit manual integration scenario, not automated or
claimed passed. Names below omit `test_`. All scenarios remain unverified until
executed on the integrated implementation; lint/compilation are not acceptance.

| ID | Scenario and expected result | Evidence / procedure |
|---|---|---|
| VAL-01 | Valid one-page PDF accepted, one page queued | A `valid_pdf[1]` |
| VAL-02 | Valid multi-page PDFs accepted with exact page count | A `valid_pdf[3/5]` |
| VAL-03 | Empty bytes → 400; no object/version/usage | A `invalid_upload_no_quota_or_objects` |
| VAL-04 | Text `.txt` → 415; no charge | A `invalid_upload_no_quota_or_objects` |
| VAL-05 | Text renamed `.pdf` → 415 | A `invalid_upload_no_quota_or_objects` |
| VAL-06 | Corrupt PDF → 422, no objects/charge | A `invalid_upload_no_quota_or_objects`; E `corrupted_pdf_vietnamese_alert_usage_unchanged` |
| VAL-07 | Password PDF → 422, no charge | A `password_rejected_and_readonly_allowed` |
| VAL-08 | Above 25 MiB → 413, no charge/staging residue | A `admission_limits[oversized]` |
| VAL-09 | Above 200 pages → 422, no charge/residue | A `admission_limits[page-limit]` |
| VAL-10 | Raster-only PDF accepted; needs_ocr and zero text blocks | A `scanned_pdf_requires_ocr_without_invented_text` |
| VAL-11 | Vietnamese Unicode filename survives upload | A `unicode_same_filename_different_pdf_immutable_storage`; M compare original_filename NFC in API and UI |
| VAL-12 | Different content, same filename → different immutable versions | A `unicode_same_filename_different_pdf_immutable_storage` |
| IDEM-01 | Same operation twice → identical IDs, replay 200 | A `idempotency_lost_response_processing_completed_restart` |
| IDEM-02 | Same content/config, fresh operation → reused IDs | A `same_file_same_config_new_operation` |
| IDEM-03 | Lost response followed by retry → one upload | A `idempotency_lost_response_processing_completed_restart` |
| IDEM-04 | Concurrent same operation → one 202, remaining 200 | A `concurrent_duplicates_consume_one[True]` |
| IDEM-05 | Same operation, changed file → 409, no new charge | A `idempotency_conflicts_and_owner_scope` |
| IDEM-06 | Same operation, changed notebook → 409 | A `idempotency_conflicts_and_owner_scope` |
| IDEM-07 | Two owners use same key independently | A `idempotency_conflicts_and_owner_scope` |
| IDEM-08 | New API instance preserves replay result and PDF | A `idempotency_lost_response_processing_completed_restart` |
| IDEM-09 | Retry after partial extraction → same IDs | A `idempotency_lost_response_processing_completed_restart` |
| IDEM-10 | Retry completed upload → same IDs and charge | A `idempotency_lost_response_processing_completed_restart` |
| JOB-01 | Eligible queued job claimed once | A `competing_repository_claims_expiry_and_fencing` |
| JOB-02 | Two competing claimers → exactly one winner | A `competing_repository_claims_expiry_and_fencing` |
| JOB-03 | Valid lease blocks second claimant | A `competing_repository_claims_expiry_and_fencing` |
| JOB-04 | Real process stops after page 1 with durable checkpoint | A `real_worker_resume_zero_duplicate_pages_blocks[1]` |
| JOB-05 | Real process stops after page 2 with durable checkpoint | A `real_worker_resume_zero_duplicate_pages_blocks[2]` |
| JOB-06 | New worker subprocess completes interrupted job | A `real_worker_resume_zero_duplicate_pages_blocks` |
| JOB-07 | Restart skips committed page checkpoints | A `real_worker_resume_zero_duplicate_pages_blocks` |
| JOB-08 | Exactly pages 1..5; no repeated page identity | A `real_worker_resume_zero_duplicate_pages_blocks` |
| JOB-09 | Unique page/block index; original checkpoint unchanged | A `real_worker_resume_zero_duplicate_pages_blocks` |
| JOB-10 | Expired lease permits new fenced claimant | A `competing_repository_claims_expiry_and_fencing` |
| JOB-11 | Stale token cannot renew/requeue/commit/finalize | A `competing_repository_claims_expiry_and_fencing` |
| JOB-12 | Transient error retries, then terminal within finite budget | A `retry_bounded_and_permanent_terminal[True]`, `real_worker_error_classification[False]` |
| JOB-13 | Permanent corruption fails once, never reclaimed | A `retry_bounded_and_permanent_terminal[False]`, `real_worker_error_classification[True]` |
| JOB-14 | Completed job not processed again; one finalization audit | A `real_worker_resume_zero_duplicate_pages_blocks` |
| JOB-15 | API restart preserves job/checkpoints | A `idempotency_lost_response_processing_completed_restart`; E upload reload journey |
| STO-01 | Original bytes persisted privately and served exactly | A `unicode_same_filename_different_pdf_immutable_storage` |
| STO-02 | Stored SHA-256 equals independent hashlib digest | A `unicode_same_filename_different_pdf_immutable_storage` |
| STO-03 | Second same-name upload never overwrites first version | A `unicode_same_filename_different_pdf_immutable_storage` |
| STO-04 | Storage write failure never yields READY or charge | A `storage_failure_never_ready_or_charged` |
| STO-05 | DB transaction failure removes staged/promoted objects | A `database_failure_cleans_original_and_staging` |
| STO-06 | Validation rejects leave no new physical files | A `invalid_upload_no_quota_or_objects`, `admission_limits` |
| STO-07 | New API process/instance can still serve original | A `idempotency_lost_response_processing_completed_restart` (new app); M full API process restart |
| STO-08 | Responses expose no physical path/storage key | A `safe` assertions on uploads/jobs/errors/denials; M inspect all successful progress/pages payloads |
| QUO-01 | Valid distinct upload +1 | A `valid_pdf` |
| QUO-02 | Corruption +0 | A `invalid_upload_no_quota_or_objects` |
| QUO-03 | Oversized +0 | A `admission_limits[oversized]` |
| QUO-04 | Other rejected admission +0 | A `invalid_upload_no_quota_or_objects`, password/limits |
| QUO-05 | Replay +0 | A `same_file_same_config_new_operation` |
| QUO-06 | Worker restart +0 | A `real_worker_resume_zero_duplicate_pages_blocks` |
| QUO-07 | Concurrent duplicate upload +1 total | A `concurrent_duplicates_consume_one` |
| QUO-08 | Usage belongs to owner | A `idempotency_conflicts_and_owner_scope`; E upload isolation |
| QUO-09 | Deleting accepted document does not refund ledger | A `delete_does_not_refund_usage` (DB lifecycle; public delete unspecified) |
| QUO-10 | Read-only-permission PDF accepted +1 | A `password_rejected_and_readonly_allowed` |
| QUO-11 | Free third distinct upload accepted | A `free_third_fourth_and_replay_when_full` |
| QUO-12 | Free fourth distinct upload → 429 | A `free_third_fourth_and_replay_when_full` |
| QUO-13 | Last-slot contenders → one 202, two 429 | A `concurrent_last_slot` |
| QUO-14 | Old operation after quota full → 200 reused, no charge | A `free_third_fourth_and_replay_when_full` |
| SEC-01 | A uploads to A notebook | A `valid_pdf` |
| SEC-02 | B uploads to B notebook | A `idempotency_conflicts_and_owner_scope` |
| SEC-03 | B upload to private A notebook → 404 | A `private_job_pdf_pages_isolation` |
| SEC-04 | B reads private A job → 404 | A `private_job_pdf_pages_isolation`; E upload isolation |
| SEC-05 | B reads private A progress → 404 | A `private_job_pdf_pages_isolation`; E upload isolation |
| SEC-06 | B reads private A original PDF → 404 | A `private_job_pdf_pages_isolation`; E upload isolation |
| SEC-07 | B reads private A extracted pages → 404 | A `private_job_pdf_pages_isolation`; E upload isolation |
| SEC-08 | Read-only notebook grant cannot upload → 403 | A `read_grant_cannot_upload_and_revoked_session` |
| SEC-09 | Revoked session upload/job/progress/pages/PDF → 401 | A `read_grant_cannot_upload_and_revoked_session` |
| SEC-10 | Staff AND Admin private job/PDF/pages/progress → 403 | A `private_job_pdf_pages_isolation[STAFF/ADMIN]` |
| UI-01 | Thêm PDF opens accessible Upload Dialog | E `upload_real_progress_close_reload_reader_and_isolation` |
| UI-02 | File input accepts synthetic PDF | E upload journey |
| UI-03 | Drag/drop accepts PDF; prevents browser navigation | M drag synthetic file onto zone; verify filename and enabled upload; drop text and verify error |
| UI-04 | FE validation blocks empty/type/size errors | E theme test verifies no-file disabled; M choose text, empty and >25 MiB files; no POST, clear VI/EN error |
| UI-05 | Tải lên submits multipart with CSRF and stable operation ID | E upload journey; M inspect request headers/form in network trace |
| UI-06 | Real partial progress becomes persisted 100% | E upload journey; controlled worker required |
| UI-07 | Close dialog while processing; job continues | E upload journey; M hold worker at page 1 before close |
| UI-08 | Refresh processing/completed view preserves progress | E upload journey; M refresh at held checkpoint and compare count |
| UI-09 | READY document opens Reader with actual canvas | E upload journey |
| UI-10 | Corrupted PDF shows Vietnamese alert, no quota charge | E `corrupted_pdf_vietnamese_alert_usage_unchanged` |
| UI-11 | Retry lost upload response cannot duplicate doc/charge | A idempotency; M interrupt response after server accepts; click retry, compare IDs/counter |
| UI-12 | Logout while polling stops requests/removes private data | M hold job at checkpoint; logout; inspect polling stops, API 401, back/reload reveals no A content |
| UI-13 | Switch to B: zero A title/job/progress/pages leak | E separate-context isolation; M logout A while polling then login B in SAME context, back/reload and inspect DOM/network |
| UI-14 | Dark appearance readable and contained | E `upload_dialog_theme_mobile_keyboard[dark]` system preference; M inspect actual dark theme, focus/error contrast |
| UI-15 | Light appearance readable and contained | E `upload_dialog_theme_mobile_keyboard[light]` system preference; M inspect actual light theme |
| UI-16 | VI/EN labels and errors follow chosen language | M switch language in dialog and Reader, validate labels/errors/progress with unchanged IDs |
| UI-17 | Mobile 375/390 and desktop 1440: no horizontal overflow | E `upload_dialog_theme_mobile_keyboard` |
| UI-18 | Keyboard opens/selects/submits; focus trapped/restored | E theme test Tab/Escape containment; M complete keyboard-only upload, cycle focus, verify restored trigger focus |

UI numbering resolves the supplied 17 grouped descriptions into 18 IDs by
assigning dark and light independent rows. SEC-10 includes both privileged roles.

## Faults, evidence, and release gate

Storage failure uses an injected `OSError` on the adapter publish boundary and verifies that it fired; DB
failure uses a SQLite BEFORE INSERT trigger to abort the actual upload transaction.
These injections operate only on the isolated test DB/adapter. If ingestion uses
an additional promotion primitive, extend the fault scenario to that primitive;
do not accept an injection that never fires as coverage. Lease tests use explicit
logical `now` values, no wall-clock sleeps. Retry tests assert eventual terminal
state within 20 claims and no later reclaim. Real worker classification tests
inject an extractor OSError or permanent ExtractionError and verify actual
persisted status, attempts, bounded retry delay, zero pages, and unchanged usage.

Retain pytest node IDs, assertion payloads, worker stdout/stderr, checkpoint rows,
quota before/after, and sanitized browser network evidence per failure. Compare
DB page/block unique counts and completion audit counts where the RTM requires
manual evidence. A full abrupt-kill recovery check must kill the worker after a
persisted checkpoint, wait for lease expiry, start a new process and verify the
same uniqueness/source-text invariants; graceful max-pages tests alone do not
prove crash recovery.

Release requires all automated cases passing on the integrated build, all M rows
recorded, and zero unresolved P0/P1 failures. P0: cross-tenant exposure, stale
worker writes, quota overspend, original loss/overwrite. P1: duplicate accepted
document/job/charge, checkpoint regression, unrecoverable job, false READY,
unbounded retry, missing usable Reader. Cosmetic issues are P2 unless they block
keyboard/mobile completion. Compilation and Ruff are preparation checks only.

## Global tooling verification

Actual `mcp__shadcn.search_items_in_registries` call:
`registries=["@shadcn"], query="alert", limit=3`.
Returned 12 matches, showing 1–3:

```text
Found 12 items matching "alert" in registries @shadcn:

Showing items 1-3 of 12:

- alert (registry:ui) [@shadcn]
  Add command: `npx shadcn@latest add @shadcn/alert`

- alert-demo (registry:example) [@shadcn]
  Add command: `npx shadcn@latest add @shadcn/alert-demo`

- alert-dialog (registry:ui) [@shadcn]
  Add command: `npx shadcn@latest add @shadcn/alert-dialog`

More items available. Use offset: 3 to see the next page.
```

## Verification record — 2026-12-19

Preparation commands and exact output:

```text
> .venv/Scripts/python.exe -m py_compile tests/test_day04_ingestion_qa.py tests/test_day04_e2e.py
(no output; exit code 0)
> .venv/Scripts/ruff.exe check tests/test_day04_ingestion_qa.py tests/test_day04_e2e.py
All checks passed!
(exit code 0)
```

The `.venv` pytest attempt exited 1 with:
`C:\Users\ADMIN\SongNgu-Notebook\.venv\Scripts\python.exe: No module named pytest`.
Used the existing `.runtime` environment without installing or changing dependencies.

Latest full acceptance run:

```text
> .runtime/Scripts/python.exe -m pytest tests/test_day04_ingestion_qa.py tests/test_day04_e2e.py -q --tb=short
FAILED tests/test_day04_ingestion_qa.py::test_scanned_pdf_requires_ocr_without_invented_text
FAILED tests/test_day04_ingestion_qa.py::test_concurrent_duplicates_consume_one[False]
2 failed, 32 passed, 8 skipped, 1 warning in 44.19s
```

The eight E2E nodes skipped because the Phase 3 environment gate was absent.
No live browser acceptance pass is claimed. Warning: Starlette deprecates its
httpx TestClient integration in favor of httpx2; dependencies were not modified.

Targeted diagnostic rerun:

```text
> .runtime/Scripts/python.exe -m pytest tests/test_day04_ingestion_qa.py -q --tb=short -k 'scanned or concurrent_duplicates'
FAILED tests/test_day04_ingestion_qa.py::test_scanned_pdf_requires_ocr_without_invented_text
1 failed, 2 passed, 31 deselected, 1 warning in 3.76s
```

Open defects for Neon / Developer:

1. **D04-QA-001, P1, VAL-10:** valid raster-only synthetic PDF is admitted but
   worker persists `status=failed`, `error_code=CORRUPTED_PDF`, `completed_pages=0`,
   attempts=1, with no `document_pages` row. Expected needs_ocr page and zero text
   blocks. Reproduced in full and targeted runs; fixture integrity passes.
2. **D04-QA-002, P1, IDEM-02 / QUO-07, intermittent:** three concurrent identical
   PDFs with distinct operation keys occasionally raise `ValueError("Invalid
   private object key")` from `LocalPrivateStorage._path` during `stage_stream`
   through `staging_path`, rather than one accepted result and two reused results.
   Full run failed; targeted rerun passed both same-key and fresh-key cases.
   Retain this as unresolved concurrency evidence; do not hide it with retries.

Passing evidence includes both real subprocess stop/resume parameters (1 and 2
pages), persisted unique pages/blocks and one completion audit, direct takeover
and stale-worker fencing, bounded retries and worker error classification,
quota contention and replay at full quota, DB/storage fault cleanup, and private
resource authorization for B/Staff/Admin. Production files remained outside
Agent 2's edits; parallel changes in those directories belong to other agents.
