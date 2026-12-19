from pathlib import Path

import pytest

from installer.distribution import runtime_manifest


APPROVED = {
    "songngu/build_metadata.py", "songngu/desktop_updates.py",
    "songngu/__init__.py",
    "songngu/books/__init__.py",
    "songngu/pdf/__init__.py",
    "songngu/translation/__init__.py",
    "songngu/config.py",
    "songngu/runtime.py",
    "songngu/books/catalog.py",
    "songngu/books/storage.py",
    "songngu/translation/terminology.py",
    "songngu/translation/contracts.py",
    "songngu/translation/providers.py",
    "songngu/translation/workflow.py",
    "songngu/server.py", "songngu/books/backup.py", "songngu/pdf/pages.py", "songngu/desktop.py", "songngu/desktop_session.py", "songngu/pdf/layout.py",
    "songngu/pdf/source_fonts.py", "songngu/pdf/comparison_marks.py", "fonts/OFL.txt",
    "fonts/MontserratRegular.ttf", "fonts/MontserratBold.ttf", "fonts/MontserratBlack.ttf",
    "fonts/MontserratItalic.ttf", "fonts/MontserratBoldItalic.ttf",
    "fonts/RobotoCondensed-OFL.txt", "fonts/RobotoCondensedRegular.ttf", "fonts/RobotoCondensedBold.ttf",
    "songngu/pdf/chart_labels.py", "README.md",
    "songngu/translation/translator.py", "songngu/translation/openai_luna.py", "songngu/translation/key_vault.py", "songngu/translation/medical_pipeline.py",
    "songngu/translation/medical_quality.py", "sample.pdf", "SongNgu.ico",
    "models/config.json", "models/LICENSE.txt", "models/README.md",
    "models/model.bin", "models/sentencepiece.bpe.model", "models/shared_vocabulary.json",
    "requirements.txt", "frontend/desktop/index.html", "frontend/desktop/style.css", "frontend/desktop/app.js",
    "frontend/desktop/icons.svg", "frontend/desktop/mark.svg", "frontend/desktop/LUCIDE-LICENSE.txt",
    "tessdata/eng.traineddata", "tessdata/LICENSE",
}


@pytest.fixture
def source(tmp_path):
    root = tmp_path / "SongNgu"
    for name in APPROVED:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"fixture")
    return root


def test_manifest_contains_only_approved_runtime_files(source):
    for name in (
        ".env", "openai.key", ".openai.dpapi", "library/.openai.dpapi", "library/private/memory.json",
        "key.bin", "settings.json", "cache.sqlite",
        "tmp/book.pdf", "output/translated.pdf", "models/data.bin",
        ".venv/Scripts/python.exe", ".runtime/Scripts/python.exe",
        "logs/server.log", "data/keys.dpapi", "frontend/desktop/key.js", "frontend/desktop/.env",
        "frontend/desktop/nested/secrets.json", "tessdata/user.pdf", "songngu/desktop.py.bak",
        "songngu/local_settings.py", "scripts/fetch_model.py", "installer/distribution.py",
    ):
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"private fixture")
    manifest = runtime_manifest(source)
    assert {path.as_posix() for path in manifest} == APPROVED
    assert len(manifest) == len(APPROVED)
    assert all((source / path).read_bytes() == b"fixture" for path in manifest)


def test_missing_file_and_directory_are_rejected(source):
    target = source / "frontend" / "desktop" / "app.js"
    target.unlink()
    with pytest.raises(ValueError, match="frontend/desktop/app.js"):
        runtime_manifest(source)
    target.mkdir()
    with pytest.raises(ValueError, match="frontend/desktop/app.js"):
        runtime_manifest(source)


def test_hard_link_to_private_file_is_rejected(source, tmp_path):
    private = tmp_path / "secret"
    private.write_bytes(b"private fixture")
    target = source / "models/config.json"
    target.unlink()
    target.hardlink_to(private)
    with pytest.raises(ValueError, match="models/config.json"):
        runtime_manifest(source)


@pytest.mark.parametrize("outside", [True, False])
def test_symlinks_cannot_substitute_other_files(source, tmp_path, outside, monkeypatch):
    private = (tmp_path if outside else source) / "private.pdf"
    private.write_bytes(b"private fixture")
    target = source / "sample.pdf"
    target.unlink()
    try:
        target.symlink_to(private)
    except OSError as exc:
        if getattr(exc, "winerror", None) != 1314:
            raise
        # Windows without symlink privileges. Simulate resolution of a link.
        target.touch()
        original = Path.resolve

        def resolve(path, strict=False):
            return original(private if path == target else path, strict=strict)

        monkeypatch.setattr(Path, "resolve", resolve)
    with pytest.raises(ValueError, match="sample.pdf"):
        runtime_manifest(source)
