# ADR 005 — Keep the existing HTTP and on-disk contracts

**Status** Accepted.

Preserve API routes and reader behavior, existing file names and JSON keys, digest-derived IDs, backup format, DPAPI file placement and installer AppId. Test source, frozen and installer paths with disposable data. Handle import/delete conflicts and export allocation failures at their current request boundaries.

A storage migration is unnecessary for this work. Individual file replacement is atomic on the library volume. A crash that interrupts several related writes can still require a later consistency repair.
