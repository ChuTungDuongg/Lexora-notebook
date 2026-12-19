"""Private local objects and bounded HTTP single-range reads."""
from pathlib import Path, PurePosixPath
import os
import re
import hashlib
import time
import uuid
from dataclasses import dataclass
from typing import Iterator, Protocol

class InvalidRange(ValueError):
    pass

class FileTooLargeError(ValueError):
    status_code = 413
    code = 'FILE_TOO_LARGE'
    message = 'Tài liệu vượt quá dung lượng cho phép.'


@dataclass(frozen=True)
class StagedObject:
    staging_key: str
    size: int
    content_hash: str


class PrivateStorageAdapter(Protocol):
    def stage_stream(self, chunks: Iterator[bytes], max_bytes: int) -> StagedObject: ...
    def staging_path(self, staging_key: str) -> Path: ...
    def publish(self, staging_key: str, storage_key: str) -> None: ...
    def cleanup_staging(self, staging_key: str) -> None: ...
    def exists(self, storage_key: str) -> bool: ...
    def delete(self, storage_key: str) -> None: ...
    def reconcile_orphaned_staging(self, max_age_seconds: int = 3600) -> int: ...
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
        # All segments are lexical children. Resolving a not-yet-created path on
        # Windows races mkdir in concurrent uploads; reject links explicitly below.
        if not candidate.is_relative_to(self.root):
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


    def staging_path(self, staging_key: str) -> Path:
        if not re.fullmatch(r"\.staging/[a-f0-9]{32}\.tmp", staging_key):
            raise ValueError('Invalid staging key')
        return self._path(staging_key)

    def stage_stream(self, chunks: Iterator[bytes], max_bytes: int) -> StagedObject:
        key = f'.staging/{uuid.uuid4().hex}.tmp'
        path = self.staging_path(key)
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        digest, size = hashlib.sha256(), 0
        try:
            with self.staging_path(key).open('xb') as stream:
                for chunk in chunks:
                    size += len(chunk)
                    if size > max_bytes:
                        raise FileTooLargeError(FileTooLargeError.message)
                    stream.write(chunk)
                    digest.update(chunk)
                stream.flush()
                os.fsync(stream.fileno())
            path.chmod(0o600)
            return StagedObject(key, size, digest.hexdigest())
        except BaseException:
            self.cleanup_staging(key)
            raise

    def cleanup_staging(self, staging_key: str) -> None:
        self.staging_path(staging_key).unlink(missing_ok=True)

    def publish(self, staging_key: str, storage_key: str) -> None:
        source, target = self.staging_path(staging_key), self._path(storage_key)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        # A per-object exclusive reservation serializes publishers even outside SQLite.
        lock = self._path(storage_key + '.publish-lock')
        deadline = time.monotonic() + 15
        while True:
            try:
                reservation = lock.open('x')
                reservation.close()
                break
            except FileExistsError:
                if time.monotonic() >= deadline:
                    raise TimeoutError('Private object publication is busy') from None
                time.sleep(0.01)
        try:
            target = self._path(storage_key)
            if target.exists():
                try:
                    if target.stat().st_size != source.stat().st_size:
                        raise ValueError('Immutable object size mismatch')
                    with target.open('rb') as old, source.open('rb') as new:
                        if hashlib.file_digest(old, 'sha256').digest() != hashlib.file_digest(new, 'sha256').digest():
                            raise ValueError('Immutable object content mismatch')
                finally:
                    self.cleanup_staging(staging_key)
                return
            os.replace(self.staging_path(staging_key), target)
        finally:
            lock.unlink(missing_ok=True)

    def exists(self, storage_key: str) -> bool:
        return self._path(storage_key).is_file()

    def delete(self, storage_key: str) -> None:
        self._path(storage_key).unlink(missing_ok=True)

    def reconcile_orphaned_staging(self, max_age_seconds: int = 3600) -> int:
        directory = self._path('.staging')
        if not directory.exists():
            return 0
        cutoff, removed = time.time() - max_age_seconds, 0
        for path in directory.glob('*.tmp'):
            key = '.staging/' + path.name
            try:
                checked = self.staging_path(key)
                if checked.is_file() and checked.stat().st_mtime < cutoff:
                    self.cleanup_staging(key)
                    removed += 1
            except (ValueError, FileNotFoundError):
                continue
        return removed
