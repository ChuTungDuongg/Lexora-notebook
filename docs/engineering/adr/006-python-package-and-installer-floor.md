# ADR 006 — Package the application and require a versioned install from 1.2.0

**Status** Accepted.

Application code lives in `songngu/` and groups PDF, translation and book storage modules. Build and development helpers live in `installer/` and `scripts/`. Cython compiles modules using their qualified names and stages the extensions by package path from the explicit allowlist. Root-level import shims would leave duplicate development entry points and obscure which module the frozen application loads.

The installer requires a valid `SongNgu.version` of at least 1.2.0 for an occupied application directory. It recognizes both the flat and packaged 1.2.0 binary layouts. The pre-version executable hash fallback was removed. Reinstall checks use an isolated 1.2.0 installation and assert that the installer rejects a missing stamp, a version below 1.2.0 and a newer version.

The AppId, per-user library location and serialized book formats remain the compatibility boundary. Existing library files are outside the installation directory.
