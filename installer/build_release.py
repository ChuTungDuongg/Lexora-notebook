"""Build the Windows x64 distribution from an explicit runtime allowlist."""
from __future__ import annotations

import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
from importlib import metadata
from pathlib import Path
import shutil
import subprocess
import sys
import zlib

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from distribution import runtime_manifest, _check_gui

BUILD = ROOT / "tmp/release"
NATIVE = BUILD / "native"
DIST = BUILD / "dist/SongNgu"
INTERNAL = DIST / "_internal"
PY = Path(sys.executable)
BASE = Path(sys.base_prefix)
ESBUILD = ROOT / "tmp/build-tools/node_modules/@esbuild/win32-x64/esbuild.exe"
ZIG = Path(sys.prefix) / "Lib/site-packages/ziglang/zig.exe"
FILES = runtime_manifest(ROOT)
MODULES = [f.stem for f in FILES if f.suffix == ".py"] + ["reader_assets"]
WEB = {"index.html": "text/html", "style.css": "text/css", "app.js": "text/javascript",
       "icons.svg": "image/svg+xml", "mark.svg": "image/svg+xml"}


def assets():
    data = "from zlib import decompress\nASSETS = {\n"
    for name, mime in WEB.items():
        path = ROOT / "web" / name
        if path.suffix in (".js", ".css"):
            content = subprocess.check_output([ESBUILD, path, "--minify", "--charset=utf8",
                                                "--legal-comments=none", "--target=es2020"])
        else:
            content = path.read_bytes()
        data += f"    {name!r}: ({mime!r}, decompress({zlib.compress(content, 9)!r})),\n"
    return (data + "}\n").encode()


def compile_module(name):
    data = assets() if name == "reader_assets" else (ROOT / (name + ".py")).read_bytes()
    src = NATIVE / (name + ".py")
    out = NATIVE / (name + ".pyd")
    if src.exists() and src.read_bytes() == data and out.exists() and out.stat().st_mtime_ns > src.stat().st_mtime_ns:
        return
    print("Compiling", name, flush=True)
    src.write_bytes(data)
    subprocess.run([PY, "-m", "cython", "-3", "-X", "annotation_typing=False",
                    "-X", "binding=True", "-X", "emit_code_comments=False", src.name],
                   cwd=NATIVE, check=True)
    subprocess.run([ZIG, "cc", "-target", "x86_64-windows-gnu", "-O1", "-g0", "-s", "-shared",
                    "-I" + str(BASE / "Include"), name + ".c", BASE / "libs/python312.lib",
                    "-o", out.name], cwd=NATIVE, check=True)


def native():
    NATIVE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(compile_module, MODULES))


def freeze():
    # Discover imports from the keep-list only. The project modules are
    # independent native extensions and never enter the PyInstaller archive.
    imports = {"PIL.Image", "PIL.ImageStat", "uvicorn.loops.asyncio",
               "uvicorn.protocols.http.h11_impl", "uvicorn.lifespan.on", "fontTools.subset"}
    for f in FILES:
        if f.suffix != ".py":
            continue
        for node in ast.walk(ast.parse((ROOT / f).read_text(encoding="utf8"))):
            if isinstance(node, ast.Import):
                imports.update(n.name for n in node.names)
            if isinstance(node, ast.ImportFrom):
                imports.add(node.module)
    stage = BUILD / "loader"
    stage.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "installer/launcher.py", stage / "launcher.py")
    cmd = [PY, "-m", "PyInstaller", "--noconfirm", "--windowed", "--onedir", "--noupx",
           "--name", "SongNgu", "--icon", ROOT / "SongNgu.ico", "--log-level", "WARN",
           "--distpath", BUILD / "dist", "--workpath", BUILD / "work", "--specpath", stage]
    for name in sorted(imports - set(MODULES) - {"__future__"}):
        cmd.extend(["--hidden-import", name])
    for name in MODULES + ["pytest", "playwright", "Cython", "ziglang", "tkinter",
                           "pymupdf.layout", "pymupdf4llm", "onnxruntime", "ctranslate2.converters"]:
        cmd.extend(["--exclude-module", name])
    for name in ("ctranslate2", "sentencepiece", "pymupdf"):
        cmd.extend(["--collect-binaries", name])
    for name in ("uvicorn", "fontTools.ttLib.tables"):
        cmd.extend(["--collect-submodules", name])
    subprocess.run(cmd + ["launcher.py"], cwd=stage, check=True)


def copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def licenses():
    copy(BASE / "LICENSE.txt", INTERNAL / "licenses/CPython/LICENSE.txt")
    copy(ROOT / "LICENSE", INTERNAL / "LICENSE")
    copy(ROOT / "installer/THIRD-PARTY.md", INTERNAL / "THIRD-PARTY.md")
    packages = ("annotated-doc annotated-types anyio click colorama ctranslate2 fastapi "
                "fonttools h11 idna networkx numpy packaging pillow psutil pydantic pydantic-core "
                "pymupdf pyyaml sentencepiece starlette tabulate typing-extensions typing-inspection "
                "uvicorn pyinstaller").split()
    for package in packages:
        dist = metadata.distribution(package)
        for file in dist.files or ():
            if ".dist-info" not in str(file) or ".." in file.parts:
                continue
            if "licenses" in file.parts or file.name.upper().startswith(("LICENSE", "COPYING", "NOTICE")):
                copy(dist.locate_file(file), INTERNAL / "licenses" / package / Path(*file.parts[1:]))


def stage():
    _check_gui(DIST / "SongNgu.exe")
    # PyInstaller's generic PyMuPDF hook also collects development headers
    # and optional ONNX models. Neither is used by this CPU-only reader.
    for relative in ("pymupdf/mupdf-devel", "pymupdf/layout", "ctranslate2/cudnn64_9.dll"):
        item = INTERNAL / relative
        if item.exists():
            if item.resolve() != item or not item.resolve().is_relative_to(ROOT / "tmp/release/dist"):
                raise RuntimeError("Unsafe build directory")
            if item.is_dir():
                shutil.rmtree(item)
            else:
                item.unlink()
    for name in MODULES:
        copy(NATIVE / (name + ".pyd"), INTERNAL / (name + ".pyd"))
    for f in FILES:
        if f.suffix == ".py" or f.name in WEB or f in [Path("README.md"), Path("requirements.txt")]:
            continue
        copy(ROOT / f, INTERNAL / f)
    licenses()
    for file in DIST.rglob("*"):
        if (file.suffix.lower() in {".py", ".pyc", ".pyx", ".c", ".js", ".dpapi", ".env", ".map",
                                   ".pem", ".lnk", ".log", ".spec", ".pdb", ".key", ".part"}
                or file.name in {"library", "book.json", "instance.txt", "terms.json", "memory.json"}
                or file.suffix == ".pdf" and file.name != "sample.pdf"):
            raise ValueError(f"Unexpected release content: {file.relative_to(DIST)}")
    print("Release staged:", DIST)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("steps", nargs="*", default=["native", "freeze", "stage"])
    for step in parser.parse_args().steps:
        {"native": native, "freeze": freeze, "stage": stage}[step]()
