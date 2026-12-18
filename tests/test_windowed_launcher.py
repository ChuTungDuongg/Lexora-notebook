"""Exercise the Windows launcher in a disposable environment, without starting the reader."""
import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from installer.distribution import prepare_windowed_launcher


pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Requires CPython for Windows")
BASE = Path(sys.base_prefix)
TEMPLATE = BASE / "Lib/venv/scripts/nt"


@pytest.fixture
def runtime(tmp_path):
    root = tmp_path / "Song Ngữ" / "runtime"
    scripts = root / "Scripts"
    scripts.mkdir(parents=True)
    (root / "pyvenv.cfg").write_text(
        f"home = {BASE}\ninclude-system-site-packages = false\n", encoding="utf-8")
    # Reproduce a venv manager placing the console stub under both names.
    for name in ("python.exe", "pythonw.exe"):
        shutil.copyfile(TEMPLATE / "python.exe", scripts / name)
    return root


def test_real_windowed_interpreter_has_no_console(runtime, tmp_path):
    console = runtime / "Scripts/python.exe"
    original = console.read_bytes()
    launcher = prepare_windowed_launcher(runtime)
    assert launcher == runtime / "Scripts/pythonw.exe"
    assert launcher.read_bytes() == (TEMPLATE / "pythonw.exe").read_bytes()
    assert console.read_bytes() == original

    # Run with default creation flags. Suppressing the window in this test would
    # hide a broken launcher. Record results to a file since pythonw has no stdout.
    probe = tmp_path / "probe.py"
    probe.write_text(
        "import ctypes, json, sys\n"
        "from pathlib import Path\n"
        "kernel = ctypes.WinDLL('kernel32')\n"
        "kernel.GetConsoleWindow.restype = ctypes.c_void_p\n"
        "Path('result.json').write_text(json.dumps([sys.prefix, sys.executable,\n"
        "    kernel.GetConsoleWindow(), kernel.GetConsoleCP()]), encoding='utf-8')\n",
        encoding="utf-8")
    subprocess.run([launcher, "-I", "-B", probe], cwd=tmp_path, check=True, timeout=15)
    prefix, executable, window, code_page = json.loads(
        (tmp_path / "result.json").read_text(encoding="utf-8"))
    assert Path(prefix) == runtime
    assert Path(executable) == launcher
    assert window is None and code_page == 0


def test_repeated_preparation_does_not_replace_working_launcher(runtime, monkeypatch):
    launcher = prepare_windowed_launcher(runtime)
    monkeypatch.setattr(shutil, "copyfile", lambda *a, **kw: pytest.fail("Launcher already prepared"))
    assert prepare_windowed_launcher(runtime) == launcher


@pytest.mark.parametrize("bad_file", ["pythonw.exe", "Lib/venv/scripts/nt/pythonw.exe"])
def test_rejects_console_or_corrupt_source_before_replacing_anything(runtime, tmp_path, bad_file):
    base = tmp_path / "base"
    (base / "Lib/venv/scripts/nt").mkdir(parents=True)
    (runtime / "pyvenv.cfg").write_text(f"home = {base}\n", encoding="utf-8")
    shutil.copyfile(BASE / "pythonw.exe", base / "pythonw.exe")
    shutil.copyfile(TEMPLATE / "pythonw.exe", base / "Lib/venv/scripts/nt/pythonw.exe")
    (base / bad_file).write_bytes(
        (BASE / "python.exe").read_bytes() if bad_file == "pythonw.exe" else b"MZ")
    before = {p: p.read_bytes() for p in (runtime / "Scripts").iterdir()}
    with pytest.raises(ValueError, match="Windows GUI"):
        prepare_windowed_launcher(runtime)
    assert {p: p.read_bytes() for p in (runtime / "Scripts").iterdir()} == before


def test_rejects_relative_python_home(runtime):
    (runtime / "pyvenv.cfg").write_text("home = ..\n", encoding="utf-8")
    with pytest.raises(ValueError):
        prepare_windowed_launcher(runtime)
