# ADR 001 — Keep flat runtime modules with explicit boundaries

**Status** Accepted.

The Windows compiler loads flat native extensions from a strict allowlist. Extract the book catalog, workflow, shared terminology, adapters and settings as focused flat modules. Keep the FastAPI composition root and frozen reader entry points. Verify every new runtime file through the distribution manifest.

A package reorganization would require changes to the Cython compiler, import discovery and PyInstaller staging. A microservice split would introduce deployment and lifecycle overhead for a single loopback application.
