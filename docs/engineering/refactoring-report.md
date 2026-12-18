# Refactoring report

## Starting point and objective

The checkout began on Windows x64 at `44c885f21cb80499cca6fa214f92a72d91a624dc0ab48d4a337154e9dce7e2d8`.
The branch is `refactor/architecture-solid-design-patterns`. The requested Unix-style location was unavailable on this host, so the checkout was cloned to `C:\Users\ADMIN\SongNgu-Notebook`. The aim was to make the local bilingual PDF reader easier to change and test while preserving its user workflows.

## Problems and changes

- The API previously owned global worker and credential state. `create_app` now composes an independent runtime and injects the provider dependencies. Desktop startup uses the existing loopback and authenticated session path.
- `Book` and `BookLibrary` own document state and publication. `PageWorkflow` coordinates correction preservation, context, translation and layout. The single worker and two serial executors preserve the model and MuPDF execution constraints.
- Both engines use an ordered block translation contract. The adapters retain VinAI and OpenAI's existing behavior, and shared terminology is available independently of either SDK.
- The book ID is reserved through removal, preventing a concurrent import into a directory being deleted. A failed PDF export allocation releases its reservation. Both behaviors have HTTP regression tests.
- Application modules now live under `songngu/`, with separate packages for books, PDF and translation. Development and build commands live in `scripts/` and `installer/`.
- Ruff and Mypy enforce the reviewed module boundaries through scoped checks. Pytest, Coverage.py, pre-commit, Node and dependency auditing are wired into GitHub Actions.

The refactor implements Strategy, Adapter and Facade and retains the existing progress observer callback. It uses explicit book transitions and callable creation. The ten pattern decisions, alternatives and tests are documented in [design patterns](design-patterns.md). See [SOLID examples](solid-principles.md), [architecture decisions](adr/) and [module boundaries](architecture-overview.md).

## Verification

| Check | Result |
| --- | --- |
| Original suite | **239 passed** from an independent unchanged checkout. The first pre-edit invocation was blocked while Python dependencies downloaded. |
| Full refactored suite | **244 passed**, with one existing Starlette HTTPX transport deprecation warning. |
| Focused workflow suite | **26 passed** across independent apps, provider behavior, recompile, export recovery, deletion concurrency and backups. |
| Coverage | **85%** with branch measurement enabled. |
| Edge browser | Both the reader smoke test and ZIP backup UI test passed. |
| Static and dependency quality | Scoped Ruff and Mypy, all five pre-commit hooks, JavaScript syntax, dependency consistency and the installed-runtime advisory scan passed. |
| Native packaging | Cython, Zig and PyInstaller completed. The frozen GUI executable passed loopback/session, offline translation, scanned-page OCR, EN/VI preview and export tests. PyInstaller emitted a missing optional `tzdata` hidden-import warning. |
| Installer | Inno Setup built the 1.2.0 installer. The harness compared 247 file hashes, verified a 1.2.0 reinstall and ZIP restore, and removed the isolated installation. It rejected missing, pre-1.2 and newer version stamps. The distribution ZIP passed its content and installer SHA-256 checks. |

The test profile used the pinned model and bundled OCR data. Cloud tests used synthetic responses. The complete command list and quality scope are in [code quality](code-quality.md) and [testing strategy](testing-strategy.md).

## Compatibility and remaining work

Tests cover the library and page file formats, backup restore, offline/cloud selection, OCR, layout, corrections, memory, bookmarks, highlights and PDF export. The reader assets and model requests retain their existing content. The release still uses the explicit file manifest and the existing Windows wizard and library location.

The Windows installer supports updates from version 1.2.0. It rejects an occupied install directory with a missing version stamp, a version below 1.2.0 or a version above the incoming installer. The per-user library path and book formats remain compatible with 1.2.0.

The library can still experience a partial multi-file update if the process exits between JSON replacements. Validate additional failure paths before changing the storage transaction model. Priorities for subsequent work are wider static coverage for PDF/rendering and browser modules and recovery checks around multi-file updates. Production readiness beyond the verified paths remains open.
