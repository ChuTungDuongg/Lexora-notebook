# ADR 003 — Adapt existing engines to ordered block translation

**Status** Accepted.

Define a synchronous block provider on the single model executor. The cloud adapter uses the existing structured pipeline, and the offline adapter lazily loads VinAI. Make shared terminology available without importing the offline inference module. Keep the cloud context, model, provider retries and engine kind stored with every book.

A single universal model client would obscure differences in payloads and credential lifecycle. General retries would risk duplicate paid calls. The ordered block contract supports synthetic test providers and a future adapter without either change.
