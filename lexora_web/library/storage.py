"""Private local objects and bounded HTTP single-range reads."""
from pathlib import Path, PurePosixPath
import os
import re
from typing import Iterator, Protocol

class InvalidRange(ValueError):
    pass

class PrivateStorageAdapter(Protocol):
    def write(self, key: str, data: bytes) -> None: ...
    def size(self, key: str) -> int: ...
    def read_range(self, key: str, start: int, end: int) -> Iterator[bytes]: ...


def byte_range(value: str | None, size: int) -> tuple[int, int, bool]:
    if value is None:
        return 0, size - 1, False
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", value.strip())
    if not match or not any(match.groups()) or size == 0:
        raise InvalidRange("Invalid byte range")
    left, right = match.groups()
    if not left:
        length = int(right)
        if length == 0:
            raise InvalidRange("Invalid byte range")
        return max(0, size-length), size-1, True
    start, end = int(left), min(int(right), size-1) if right else size-1
    if start >= size or start > end:
        raise InvalidRange("Invalid byte range")
    return start, end, True

class LocalPrivateStorage:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)

    @classmethod
    def from_settings(cls, settings):
        return cls(Path(os.environ.get("LEXORA_PRIVATE_STORAGE_DIR") or settings.db_path.parent / "private_storage"))

    def _path(self, key: str) -> Path:
        # Reject Windows drives, ADS, backslashes, encoded separators and dot segments
        # on every platform. Symlinks/junctions must never cross the private root.
        if not key or not re.fullmatch(r"[A-Za-z0-9_./-]+", key):
            raise ValueError("Invalid private object key")
        parts = key.split("/")
        if PurePosixPath(key).is_absolute() or any(p in ("", ".", "..") for p in parts):
            raise ValueError("Invalid private object key")
        candidate = self.root.joinpath(*parts)
        if not candidate.resolve().is_relative_to(self.root):
            raise ValueError("Invalid private object key")
        # Also reject in-root links to avoid aliasing another owner's object.
        for parent in [candidate, *candidate.parents]:
            if parent == self.root:
                break
            if parent.is_symlink() or (hasattr(parent, "is_junction") and parent.is_junction()):
                raise ValueError("Invalid private object key")
        return candidate

    def write(self, key: str, data: bytes) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self._path(key).open("wb") as stream:
            stream.write(data)
        target.chmod(0o600)

    def size(self, key: str) -> int:
        return self._path(key).stat().st_size

    def read_range(self, key: str, start: int, end: int) -> Iterator[bytes]:
        with self._path(key).open("rb") as stream:
            stream.seek(start)
            remaining = end-start+1
            while remaining > 0:
                chunk = stream.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk
