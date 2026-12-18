# Architecture overview

Lexora Desktop is a Windows desktop application with a loopback FastAPI reader. Lexora is the display name. The SongNgu identifiers preserve existing library paths, backups, session headers and installer upgrades. See [the migration baseline](../progress.md#u01). Application code lives under the `songngu` package. The Windows release compiles the allowlisted modules and preserves the same package hierarchy. The JavaScript reader uses the existing HTTP and storage contracts.

```text
songngu/
  books/        Catalog, JSON persistence and ZIP backup
  pdf/          Extraction, OCR, layout, rendering and export
  translation/  Workflow, glossary and provider adapters
  config.py     Settings and asset paths
  desktop.py    Windows launcher
  runtime.py    App lifecycle and workers
  server.py     FastAPI composition root and routes
installer/     Windows build, distribution and checks
scripts/       Model setup and sample generation
```

```mermaid
flowchart LR
    Browser --> Server[songngu/server.py]
    Desktop --> Server
    Server --> Runtime[songngu/runtime.py]
    Runtime --> Library[songngu/books/catalog.py]
    Runtime --> Workflow[songngu/translation/workflow.py]
    Workflow --> Contract[songngu/translation/contracts.py]
    Runtime --> Adapter[songngu/translation/providers.py]
    Adapter --> VinAI[songngu/translation/translator.py]
    Adapter --> Cloud[songngu/translation/medical_pipeline.py and openai_luna.py]
    Workflow --> PDF[songngu/pdf/pages.py]
    Runtime --> Vault[songngu/translation/key_vault.py]
    Server --> Backup[songngu/books/backup.py]
    Library --> Store[songngu/books/storage.py]
    Backup --> Store
    Backup --> PDF
```

| Module | Responsibility |
| --- | --- |
| `songngu/server.py` | Create the FastAPI app, validate HTTP requests, serve static assets, translate library errors into HTTP responses and manage response-owned files. |
| `songngu/config.py` | Resolve the per-user library, import size limit, key location and bundled assets. |
| `songngu/runtime.py` | Own one library, credential session, executor pair, active-job leases and scheduler for each ASGI lifespan. |
| `songngu/books/catalog.py` | Load and publish books, apply persisted queue transitions and expose book metadata. |
| `songngu/translation/workflow.py` | Apply manual corrections and memory, gather context, translate missing blocks and outline labels, assess the layout, and publish the page. |
| `songngu/translation/contracts.py`, `songngu/translation/providers.py` | Specify provider behavior and adapt offline and cloud translation to it. |
| `songngu/pdf/pages.py`, `songngu/pdf/layout.py` | Read, assess, render and export PDFs with existing MuPDF, fonts and OCR logic. |
| `songngu/translation/terminology.py`, `songngu/translation/medical_quality.py` | Share the existing terminology tables and quality checks across engines. |
| `songngu/books/storage.py`, `songngu/books/backup.py` | Read and replace the existing JSON files, and validate and serialize portable archives. |

## Runtime and processing

`server.create_app(settings, offline=…, cloud_factory=…)` wires ports and providers. The desktop launcher starts `songngu.server.app`. Starting the application creates an isolated runtime, loads a saved DPAPI key when present, loads books, and starts one worker. Shutdown invalidates the cloud session and joins both executors. The scheduler prefers the active book and its focused or queued page. It runs MuPDF work and model work on separate single-thread executors. The model executor reports stage changes back to the event loop.

Document state is derived from existing page and metadata files. A refresh removes selected pages from the completed set, retains previous versions while queued and carries forward manual corrections by default. A forced refresh snapshots old corrections before replacement. A device-scoped key or network error suspends unfinished cloud jobs. Cloud jobs keep their cloud identity through retries and restore.

HTTP routes still coordinate transport-specific work such as streaming upload, download ownership, and request-level overlap checks. Selected-book restore validates in staging before publishing. During deletion the runtime reserves the book ID so a concurrent import cannot publish into that directory.
