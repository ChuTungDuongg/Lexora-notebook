# Testing strategy

Run the full suite from the checkout root on Windows x64 with Python 3.12. Install `requirements-dev.txt` and run `fetch_model.py` once. It verifies pinned model checksums. Use `python -m pytest` to exercise local integration and unit tests or `python -m coverage run -m pytest` for branch coverage.

| Workflow | Test evidence |
| --- | --- |
| Import, library, images and export | `test_server.py` creates PDFs in temporary libraries. It covers invalid imports, deduplication, raster output, annotations and both export modes. `test_organize.py` covers title and pin persistence. |
| OCR, fonts and layout | `test_layout.py`, `test_layout_symbols.py`, `test_source_fonts.py` and `test_chart_labels.py` use generated pages and shipped English tessdata. |
| Offline model | `test_translator.py` and `test_offline_medical.py` exercise the pinned local CTranslate2 model and glossary handling. |
| Cloud translation and errors | `test_openai_luna.py` simulates HTTPS responses. `test_medical_pipeline.py` covers model payloads, repair, offline/cloud selection, saved keys and pause/recovery. |
| Memory, correction and annotations | `test_quality.py`, `test_recompile.py`, `test_organize.py` and `test_backups.py` exercise temporary on-disk libraries and restart. |
| Backup and restore | `test_backups.py` checks selected exports, cloud copies, credentials excluded from archives, staged validation and duplicate imports. |
| Architecture regressions | `test_architecture_regressions.py` checks independent apps, removal/import overlap, export allocation recovery and the offline adapter contract. |
| Desktop | `test_desktop_session.py`, `test_key_vault.py`, `test_windowed_launcher.py` and `test_distribution.py` check session authentication, DPAPI, GUI launcher and the release allowlist. |

The Edge scripts `python tests/ui_smoke.py` and `python tests/ui_backup.py` start isolated servers and inject synthetic cloud responses. The native executable uses the installer smoke test with a synthetic Windows profile. Inno Setup's isolated wizard test can exercise install and uninstall. Pass the shipped 1.1.0 installer from the previous release to the documented harness to also verify in-place upgrade. These manual Windows checks supplement the automated quality workflow.
