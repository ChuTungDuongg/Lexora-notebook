# Code quality

## Local verification

Run in PowerShell from the source root with Python 3.12 x64 and Node.js.

```powershell
uv venv --python 3.12 .runtime
$py = '.runtime\Scripts\python.exe'
uv pip install --python $py -r requirements-dev.txt
& $py scripts/fetch_model.py
& $py -m pre_commit run --all-files
& $py -m mypy
node --check frontend/desktop/app.js
& $py -m coverage run -m pytest
& $py -m coverage report
& $py -m coverage xml
uv pip check --python $py
& $py -m pip_audit --path .runtime/Lib/site-packages
```

Run `& $py -m pre_commit install` to enable the commit hooks locally. The Windows GitHub Actions workflow checks formatting, lint, types, JavaScript syntax, dependency consistency, unit and integration tests, and known package advisories. It uploads XML coverage. The checkout uses the pull request's branch, initializes Git with SHA-256 when applicable, and verifies the checked-out revision before running checks. The workflow fetches and verifies the pinned offline model. It passes no OpenAI key.

## Configuration and migration

- Ruff checks critical errors across all tracked Python files. The stricter lint profile and formatter cover the application/API refactor and its new tests. Extend this file scope in small changes as older modules are edited. Use a 110-character line length.
- Mypy checks seven typed foundation modules. It follows signatures from older imports with diagnostics scoped to configured files. Extend the file list as legacy dynamic values receive types.
- Coverage tracks lines and branches without a threshold. A percentage gate needs a stable history and a separate decision about platform-only paths.
- Pre-commit detects private-key blocks and unresolved merge markers. The private-key hook does not scan every credential format.
- The existing Cython build uses regular `TypeVar` syntax in `storage_json.py`. Its one Ruff exception keeps that file compatible with the compiler. No project-wide rule ignores legacy formatting.

## Verification results

| Check | Observed result |
| --- | --- |
| Original suite on `44c885f` | 239 passed on Python 3.12.16 for Windows x64. |
| Refactored suite | 244 passed. The 26-test focused regression and integration run also passed. |
| Coverage | 85% combined line and branch coverage in the configured report. The new book catalog measured 94%, the page workflow 91% and the runtime 84%. |
| Ruff, Mypy, Node | Critical repo rules passed. The 10 scoped files passed lint and format, Mypy passed on seven source files, and Node parsed the reader script. |
| Pre-commit | All five hooks passed, including private-key detection. |
| Runtime dependencies | `uv pip check` accepted 38 packages. `pip-audit` reported no known vulnerabilities in those installed packages at verification time. |
| Release sources | All 53 allowlisted source artifacts passed validation. Cython and Zig compiled the package modules, and the staged executable passed the frozen-reader smoke test. |

The original and revised test suites both emit Starlette's deprecation warning for the existing HTTPX test transport. The PDF layout and reader JavaScript have less static coverage than the extracted application code. The frozen executable and installer are verified separately by the commands in [the installer guide](../../installer/README.md). See the [refactoring report](refactoring-report.md) for local packaging results.
