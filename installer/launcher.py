"""Entry point for the GUI-only frozen build."""
import ctypes
import os
from pathlib import Path
import sys


if __name__ == "__main__":
    test = os.environ.get("SONGNGU_HEADLESS_TEST") == "1"
    try:
        from songngu import desktop
        if test:
            desktop.open_reader = lambda port, secret: None
        desktop.main()
    except (Exception, SystemExit) as exc:
        if test:
            import traceback
            Path(os.environ["TEMP"], "launcher-error.txt").write_text(traceback.format_exc(), encoding="utf8")
        else:
            ctypes.windll.user32.MessageBoxW(
                None, f"Không thể mở trình đọc.\n\n{type(exc).__name__} · {exc}", "Song Ngữ", 0x10
            )
        sys.exit(1)
