# Architecture overview

SongNgu Notebook is a Windows desktop application with a loopback FastAPI reader. The native release still compiles and loads flat Python modules from an explicit allowlist. The JavaScript reader uses the existing HTTP and storage contracts.

```mermaid
flowchart LR
    Browser --> Server[server.py]
    Desktop --> Server
    Server --> Runtime[app_runtime.py]
    Runtime --> Library[book_library.py]
    Runtime --> Workflow[translation_workflow.py]
    Workflow --> Contract[translation_contracts.py]
    Runtime --> Adapter[translation_providers.py]
    Adapter --> VinAI[translator.py]
    Adapter --> Cloud[medical_pipeline.py / openai_luna.py]
    Workflow --> PDF[PDF port / pages.py]
    Runtime --> Vault[key_vault.py]
    Server --> Backup[book_backup.py]
    Library --> Store[storage_json.py]
    Backup --> Store
    Backup --> PDF
```

| Module | Responsibility |
| --- | --- |
| `server.py` | Create the FastAPI app, validate HTTP requests, serve static assets, translate library errors into HTTP responses and manage response-owned files. |
| `app_config.py` | Resolve the per-user library, import size limit, key location and bundled assets. |
| `app_runtime.py` | Own one library, credential session, executor pair, active-job leases and scheduler for each ASGI lifespan. |
| `book_library.py` | Load and publish books, apply persisted queue transitions and expose book metadata. |
| `translation_workflow.py` | Apply manual corrections and memory, gather context, translate missing blocks and outline labels, assess the layout, and publish the page. |
| `translation_contracts.py`, `translation_providers.py` | Specify provider behavior and adapt offline and cloud translation to it. |
| `pages.py`, `layout.py` | Read, assess, render and export PDFs with existing MuPDF, fonts and OCR logic. |
| `terminology.py`, `medical_quality.py` | Share the existing terminology tables and quality checks across engines. |
| `storage_json.py`, `book_backup.py` | Read and replace the existing JSON files, and validate and serialize portable archives. |

## Runtime and processing

`server.create_app(settings, offline=…, cloud_factory=…)` wires ports and providers. The exported `server.app` remains the desktop entry point. Starting the application creates an isolated runtime, loads a saved DPAPI key when present, loads books, and starts one worker. Shutdown invalidates the cloud session and joins both executors. The scheduler prefers the active book and its focused or queued page. It runs MuPDF work and model work on separate single-thread executors. The model executor reports stage changes back to the event loop.

Document state is derived from existing page and metadata files. A refresh removes selected pages from the completed set, retains previous versions while queued and carries forward manual corrections by default. A forced refresh snapshots old corrections before replacement. A device-scoped key or network error suspends unfinished cloud jobs. Cloud jobs keep their cloud identity through retries and restore.

HTTP routes still coordinate transport-specific work such as streaming upload, download ownership, and request-level overlap checks. Selected-book restore validates in staging before publishing. During deletion the runtime reserves the book ID so a concurrent import cannot publish into that directory.
