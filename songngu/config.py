"""Settings for an isolated library and its bundled runtime assets."""

import os
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAX_PDF_BYTES = 1024**3


@dataclass(frozen=True)
class Settings:
    data: Path
    max_pdf_bytes: int = MAX_PDF_BYTES

    @classmethod
    def from_environment(cls) -> "Settings":
        override = os.environ.get("SONGNGU_DATA")
        if override is not None:
            return cls(Path(override).absolute())
        home = Path(os.environ["LOCALAPPDATA"])
        return cls((home / "SongNgu" / "library").absolute())

    @property
    def key_path(self) -> Path:
        return self.data / ".openai.dpapi"


def configure_assets() -> Path:
    """Keep the relative OCR path used by the frozen Windows runtime."""
    assets = ROOT
    if getattr(sys, "frozen", False):
        # Tesseract's narrow-character paths can fail in Vietnamese install folders.
        os.chdir(ROOT)
        assets = Path(".")
    os.environ["TESSDATA_PREFIX"] = str(assets / "tessdata")
    return assets
