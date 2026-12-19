"""Windows runtime preparation and allowlist. Never copy the project tree recursively."""
import argparse
from pathlib import Path
import shutil
from stat import S_ISREG
import struct
import tempfile


_FILES = (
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
    "songngu/server.py",
    "songngu/books/backup.py",
    "songngu/pdf/pages.py",
    "songngu/desktop.py",
    "songngu/desktop_session.py",
    "songngu/build_metadata.py",
    "songngu/desktop_updates.py",
    "songngu/pdf/layout.py",
    "songngu/pdf/source_fonts.py",
    "songngu/pdf/comparison_marks.py",
    "fonts/OFL.txt",
    "fonts/MontserratRegular.ttf",
    "fonts/MontserratBold.ttf",
    "fonts/MontserratBlack.ttf",
    "fonts/MontserratItalic.ttf",
    "fonts/MontserratBoldItalic.ttf",
    "fonts/RobotoCondensed-OFL.txt",
    "fonts/RobotoCondensedRegular.ttf",
    "fonts/RobotoCondensedBold.ttf",
    "songngu/pdf/chart_labels.py",
    "songngu/translation/translator.py",
    "songngu/translation/openai_luna.py",
    "songngu/translation/key_vault.py",
    "songngu/translation/medical_pipeline.py",
    "songngu/translation/medical_quality.py",
    "sample.pdf",
    "models/config.json",
    "models/LICENSE.txt",
    "models/README.md",
    "models/model.bin",
    "models/sentencepiece.bpe.model",
    "models/shared_vocabulary.json",
    "SongNgu.ico",
    "README.md",
    "requirements.txt",
    "frontend/desktop/index.html",
    "frontend/desktop/style.css",
    "frontend/desktop/app.js",
    "frontend/desktop/icons.svg",
    "frontend/desktop/mark.svg",
    "frontend/desktop/LUCIDE-LICENSE.txt",
    "tessdata/eng.traineddata",
    "tessdata/LICENSE",
)


def runtime_manifest(root: Path) -> tuple[Path, ...]:
    """Return verified paths relative to the SongNgu source root, or fail closed."""
    try:
        root = root.resolve(strict=True)
        if not root.is_dir():
            raise ValueError("Thư mục mã nguồn không hợp lệ.")
    except (OSError, RuntimeError) as exc:
        raise ValueError("Không thể mở thư mục mã nguồn.") from exc

    manifest = []
    for name in _FILES:
        relative = Path(name)
        source = root / relative
        try:
            resolved = source.resolve(strict=True)
            if not resolved.is_relative_to(root) or resolved != source:
                raise ValueError(f"Đường dẫn không an toàn khi đóng gói {name}.")
            info = source.lstat()
        except (OSError, RuntimeError) as exc:
            raise ValueError(f"Không thể kiểm tra tệp {name}.") from exc
        # Hard links can hide credentials under an otherwise approved filename.
        if not S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f"Tệp không hợp lệ khi đóng gói {name}.")
        manifest.append(relative)
    return tuple(manifest)


def _check_gui(executable: Path):
    """Check the PE subsystem, since some environments name a console stub pythonw.exe."""
    with executable.open("rb") as stream:
        if stream.read(2) == b"MZ":
            stream.seek(60)
            offset = int.from_bytes(stream.read(4), "little")
            stream.seek(offset)
            header = stream.read(24 + 70)
            if (len(header) == 94 and header[:4] == b"PE\0\0" and
                    struct.unpack_from("<H", header, 24 + 68)[0] == 2):
                return
    raise ValueError(f"Trình khởi chạy không thuộc Windows GUI: {executable.name}")


def prepare_windowed_launcher(runtime: Path) -> Path:
    """Install CPython's own GUI venv launcher before creating the Windows shortcut."""
    runtime = runtime.resolve(strict=True)
    config = (runtime / "pyvenv.cfg").read_text(encoding="utf-8")
    home = next((line.partition("=")[2].strip() for line in config.splitlines()
                 if line.partition("=")[0].strip() == "home"), "")
    if not home or not Path(home).is_absolute() or not (runtime / "Scripts/python.exe").is_file():
        raise ValueError("Không tìm thấy môi trường Python Windows hợp lệ.")
    base = Path(home)
    target = runtime / "Scripts/pythonw.exe"
    if target.parent.resolve() != target.parent or target.is_symlink():
        raise ValueError("Không thể cập nhật trình khởi chạy qua liên kết.")
    source = base / "Lib/venv/scripts/nt/pythonw.exe"
    _check_gui(base / "pythonw.exe")
    _check_gui(source)
    if target.is_file() and target.read_bytes() == source.read_bytes():
        return target
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        staged = Path(tmp) / target.name
        shutil.copyfile(source, staged)
        _check_gui(staged)
        staged.replace(target)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Chuẩn bị trình khởi chạy Lexora cho Windows.")
    parser.add_argument("--prepare-runtime", required=True, type=Path)
    print(prepare_windowed_launcher(parser.parse_args().prepare_runtime))
