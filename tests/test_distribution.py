from pathlib import Path

import pytest

from distribution import runtime_manifest


APPROVED = {
    "app_config.py",
    "app_runtime.py",
    "book_library.py",
    "storage_json.py",
    "terminology.py",
    "translation_contracts.py",
    "translation_providers.py",
    "translation_workflow.py",
    "server.py", "book_backup.py", "pages.py", "desktop.py", "desktop_session.py", "layout.py",
    "source_fonts.py", "comparison_marks.py", "fonts/OFL.txt",
    "fonts/MontserratRegular.ttf", "fonts/MontserratBold.ttf", "fonts/MontserratBlack.ttf",
    "fonts/MontserratItalic.ttf", "fonts/MontserratBoldItalic.ttf",
    "fonts/RobotoCondensed-OFL.txt", "fonts/RobotoCondensedRegular.ttf", "fonts/RobotoCondensedBold.ttf",
    "chart_labels.py", "README.md",
    "translator.py", "openai_luna.py", "key_vault.py", "medical_pipeline.py",
    "medical_quality.py", "sample.pdf", "SongNgu.ico",
    "models/config.json", "models/LICENSE.txt", "models/README.md",
    "models/model.bin", "models/sentencepiece.bpe.model", "models/shared_vocabulary.json",
    "requirements.txt", "web/index.html", "web/style.css", "web/app.js",
    "web/icons.svg", "web/mark.svg", "web/LUCIDE-LICENSE.txt",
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
        "logs/server.log", "data/keys.dpapi", "web/key.js", "web/.env",
        "web/nested/secrets.json", "tessdata/user.pdf", "desktop.py.bak",
    ):
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"private fixture")
    manifest = runtime_manifest(source)
    assert {path.as_posix() for path in manifest} == APPROVED
    assert len(manifest) == len(APPROVED)
    assert all((source / path).read_bytes() == b"fixture" for path in manifest)


def test_missing_file_and_directory_are_rejected(source):
    target = source / "web" / "app.js"
    target.unlink()
    with pytest.raises(ValueError, match="web/app.js"):
        runtime_manifest(source)
    target.mkdir()
    with pytest.raises(ValueError, match="web/app.js"):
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
