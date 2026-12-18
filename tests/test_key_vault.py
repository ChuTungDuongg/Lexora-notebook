import os
from pathlib import Path
import secrets

import pytest

from songngu.translation.key_vault import VaultError, clear_key, load_key, save_key


pytestmark = pytest.mark.skipif(os.name != "nt", reason="Windows DPAPI")


def test_round_trip_replace_and_clear(tmp_path):
    path = tmp_path / "subdir" / "key.bin"
    assert load_key(path) == ""
    for _ in range(2):
        value = secrets.token_urlsafe(48)
        save_key(path, value)
        assert value.encode() not in path.read_bytes()
        assert load_key(path) == value
        assert list(path.parent.iterdir()) == [path]
    clear_key(path)
    clear_key(path)
    assert not path.exists()
    assert load_key(path) == ""


def test_corruption_is_not_silently_ignored(tmp_path):
    path = tmp_path / "key.bin"
    value = secrets.token_urlsafe(48)
    path.write_bytes(value.encode())
    with pytest.raises(VaultError) as error:
        load_key(path)
    assert value not in str(error.value)
    assert str(path) not in str(error.value)


def test_failed_replace_keeps_previous_key(tmp_path, monkeypatch):
    path = tmp_path / "key.bin"
    previous, new = secrets.token_urlsafe(48), secrets.token_urlsafe(48)
    save_key(path, previous)

    def fail_replace(source, target):
        assert Path(source).parent == tmp_path
        assert target == path
        assert new.encode() not in Path(source).read_bytes()
        raise PermissionError(new)

    monkeypatch.setattr(os, "replace", fail_replace)
    with pytest.raises(VaultError) as error:
        save_key(path, new)
    assert new not in str(error.value)
    assert load_key(path) == previous
    assert list(tmp_path.iterdir()) == [path]


def test_unusable_path_errors_are_safe(tmp_path):
    for fn in (load_key, clear_key):
        with pytest.raises(VaultError) as error:
            fn(tmp_path)
        assert str(tmp_path) not in str(error.value)
