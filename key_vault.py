"""Store the API key with Windows DPAPI under the current user account."""
import ctypes as ct
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


class VaultError(Exception):
    """A message safe to display to the user."""


class _Blob(ct.Structure):
    _fields_ = [("size", ct.c_uint32), ("data", ct.c_void_p)]


_UI_FORBIDDEN = 0x1  # Do not set CRYPTPROTECT_LOCAL_MACHINE.


def _dpapi(data: bytes, *, encrypt: bool) -> bytes:
    if os.name != "nt":
        raise VaultError("Chỉ có thể lưu khóa API trên Windows.")
    crypt = ct.WinDLL("crypt32.dll")
    operation = crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    operation.argtypes = (ct.POINTER(_Blob), ct.c_void_p, ct.POINTER(_Blob),
                          ct.c_void_p, ct.c_void_p, ct.c_uint32, ct.POINTER(_Blob))
    operation.restype = ct.c_int
    free = ct.WinDLL("kernel32.dll").LocalFree
    free.argtypes = (ct.c_void_p,)
    free.restype = ct.c_void_p
    buffer = ct.create_string_buffer(data)
    source = _Blob(len(data), ct.addressof(buffer))
    result = _Blob()
    try:
        ok = operation(ct.byref(source), None, None, None, None,
                       _UI_FORBIDDEN, ct.byref(result))
        if not ok or not result.data or not result.size:
            raise OSError("DPAPI")
        return ct.string_at(result.data, result.size)
    finally:
        ct.memset(buffer, 0, len(buffer))
        if result.data:
            ct.memset(result.data, 0, result.size)
            free(result.data)


def save_key(path: Path, key: str) -> None:
    """Encrypt before writing. Keep the previous key if replacement fails."""
    if not key.strip():
        raise VaultError("Vui lòng nhập khóa API.")
    try:
        encrypted = _dpapi(key.encode("utf-8"), encrypt=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=path.parent, delete_on_close=False) as tmp:
            tmp.write(encrypted)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            os.replace(tmp.name, path)
    except (OSError, ValueError):
        raise VaultError("Không thể lưu khóa API trên máy này.") from None


def load_key(path: Path) -> str:
    try:
        encrypted = path.read_bytes()
    except FileNotFoundError:
        return ""
    except OSError:
        raise VaultError("Không thể đọc tệp khóa API.") from None
    try:
        return _dpapi(encrypted, encrypt=False).decode("utf-8")
    except (OSError, ValueError):
        raise VaultError("Không thể mở khóa API đã lưu. Vui lòng nhập lại khóa.") from None


def clear_key(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        raise VaultError("Không thể xóa khóa API đã lưu.") from None
