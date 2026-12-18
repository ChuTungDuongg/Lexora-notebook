# ADR 002 — Compose dependencies per FastAPI lifespan

**Status** Accepted.

`create_app` accepts settings, an offline strategy and a cloud-client factory. Each lifespan constructs its own runtime, pools and credential state. FastAPI dependency injection gives handlers access to that runtime. The workflow takes only the PDF port and the model runner.

Module globals were convenient for a single instance but coupled tests, data paths and shutdown. A dependency injection framework or service locator would add configuration to a small object graph. The frozen OCR asset setup remains process-level because Tesseract uses a process working directory in the Windows bundle.
