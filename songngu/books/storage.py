"""Read and replace the UTF-8 JSON files used by the desktop library."""

import json
from pathlib import Path
from typing import TypeVar, cast, overload

T = TypeVar("T")


@overload
def get_json(path: Path) -> object: ...


@overload
# Keep TypeVar syntax for the native Cython compiler.
def get_json(path: Path, default: T) -> T: ...  # noqa: UP047


def get_json(path: Path, default: object = None) -> object:
    if not path.is_file():
        return default
    return cast(object, json.loads(path.read_text(encoding="utf-8")))


def write_json(path: Path, value: object) -> None:
    temporary = path.with_suffix(".part")
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(path)
