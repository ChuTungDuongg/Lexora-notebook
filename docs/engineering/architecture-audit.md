# SongNgu Notebook architecture audit

## Scope and starting point

This audit records the original flat checkout. See [ADR 006](adr/006-python-package-and-installer-floor.md) for the later package layout.

The Windows checkout began clean on `origin/main` at
`44c885f21cb80499cca6fa214f92a72d91a624dc0ab48d4a337154e9dce7e2d8`.
The audit covers the first-party Python modules, browser reader, tests, model setup and installer.
The bundled fonts, OCR language file and sample PDF are runtime inputs.

## Current architecture and dependencies

| Area | Observed implementation |
| --- | --- |
| Entry points | `desktop.py` binds loopback, enforces a per-user Windows instance and launches Edge. `server.py` starts a FastAPI lifespan and serves the reader. The frozen launcher imports the native desktop extension. |
| Presentation | `frontend/desktop/app.js` manages shelf/reader state, polls book status, and saves notes, bookmarks and highlights through the JSON API. Local-only middleware and desktop tickets protect the loopback process. |
| Library | The server owns the in-memory book index. Each book has a digest-based directory with the original PDF, `book.json`, per-page JSON, translation memory and optional pre-refresh snapshots. Reader state lives in book metadata. |
| Processing | One worker prioritizes the active book and page. Two separate single-thread executors serialize MuPDF work and model work. Restart derives completed pages from disk and honors the persisted refresh queue. |
| PDF and OCR | `pages.py` orchestrates extraction, layout assessment, rendering and export. `layout.py`, `chart_labels.py`, `comparison_marks.py` and `source_fonts.py` handle extraction and layout details, including local Tesseract fallback. |
| Translation | Offline `translator.py` owns VinAI/CTranslate2 inference and terminology. The cloud workflow in `medical_pipeline.py` runs draft, independent edit and targeted repair through `openai_luna.py`. Both use `medical_quality.py` to flag suspect output. |
| Backup | `book_backup.py` validates archive and book contents, omits credentials and machine glossary, and stages supported files. Server code publishes the staged books. |
| Distribution | `distribution.py` verifies an allowlist. Cython, Zig and PyInstaller compile and stage flat modules; esbuild embeds browser assets. Inno Setup packages that payload and preserves the per-user library on upgrade. |

```mermaid
flowchart TD
    Desktop --> Server
    Reader --> Server
    Server --> Vault[DPAPI key vault]
    Server --> Backup[Book backup]
    Server --> Pages
    Server --> VinAI[Offline translator]
    Server --> Medical[Medical translation pipeline]
    Medical --> Luna[OpenAI client]
    Medical --> VinAI
    Pages --> Layout[PDF layout and OCR]
    Pages --> Quality[Translation quality checks]
    Backup --> Pages
```

## Confirmed problems and mitigation priorities

| Priority | Finding | Consequence and response |
| --- | --- | --- |
| High | `server.py` combines route registration, disk publication, reader state, book scheduling, model setup and orchestration. Lifespan resources and credential state are module globals. | A second app in the same process can replace the first app's resources. Give each app its own state and lifecycle, with injected translation providers. |
| High | The page workflow mixes provider selection, context, memory, correction preservation and persistence. The worker reaches into web-module globals and cloud error codes. | It is hard to exercise orchestration without starting FastAPI. Extract the workflow and scheduler while retaining all stage strings, error handling and provider payloads. |
| High | PDF export reserves a book before creating its temporary file, outside the cleanup scope. | An allocation failure can leave the reservation held. Cover the failure and always release the reservation. |
| High | Removal drops the in-memory book before asynchronous deletion. A fresh import or restore of the same digest can overlap deletion. | Keep the digest reserved until deletion completes. Verify competing import and rollback behavior with isolated fixtures. |
| Medium | Books read the cloud client and active page implicitly and raise HTTP errors themselves. | Pass scheduling inputs explicitly and translate book exceptions at the API boundary. |
| Medium | `pages.py` contains JSON filesystem helpers used by the library and backup. The cloud workflow imports terminology from the offline inference module. | Move JSON persistence and shared terms to focused modules without changing their formats or values. |
| Medium | Configuration and lifecycle concerns are scattered across the server and launcher. Asset resolution changes the working directory in the frozen app because Windows OCR needs a relative language-data path. | Make settings explicit and preserve the frozen path behavior. Avoid changing the desktop host, port, ticket or DPAPI contracts. |
| Medium | Tests already exercise core HTTP, OCR, layout, provider error, DPAPI and backup behavior. Several tests inject dependencies by patching globals and there are no checked-in lint, type, coverage or CI gates. | Preserve existing assertions, inject dependencies at app creation and establish narrowly scoped quality gates with a migration path. |

## Risks and compatibility constraints

The greatest regression risks are changes in stored IDs/JSON, loss of old pages or corrections during refresh, duplicate paid requests, moving MuPDF objects between threads, and omitting a new module from the release allowlist. Keep API paths, payload keys, error messages and status codes stable except for newly handled failures and conflict races. Keep existing JSON fields and archive versions. Keep offline-default and cloud-only per-book routing, model name, prompts, context limits and retry policy. Offline translation and bundled OCR must remain available without credentials.

Backup validation, loopback restrictions, desktop ticket authentication and DPAPI are existing controls. The audit found no architectural dependency cycle. Larger layout functions, the browser's global reader state, multi-file crash atomicity, stream limits and broader static typing are improvement candidates. The layout heuristics and frontend are change-sensitive and have a weaker business case for rewriting in this refactor.

## Target

Keep the flat native-module layout for the Windows compiler. Use FastAPI as the composition root, a per-app runtime for leased operations and lifecycle, independently testable library and page-workflow modules, and focused provider protocols over the existing adapters. Preserve the public JSON, PDF, archive and installer contracts. Establish the baseline before code edits, then validate provider behavior, persisted state, packaging and browser flows.
