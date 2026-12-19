"""A fixed server-side allowlist. No client-supplied environment names or URLs."""
from __future__ import annotations

import os
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any

import psycopg

KEY_ALIASES = MappingProxyType({
    'luna-primary': 'LEXORA_SERVER_LUNA_API_KEY',
    'luna-secondary': 'LEXORA_SERVER_LUNA_API_KEY_NEXT',
})


@dataclass(frozen=True)
class KeyReference:
    alias: str
    environment_name: str
    enabled: bool
    configured: bool


def resolve_key_reference(db: Any, settings: Any, *, conn: psycopg.Connection | None = None) -> KeyReference:
    """Resolve policy afresh before new dispatch; reconciliation needs no credential.

    Only configuration presence is inspected here. The Gateway alone retrieves
    the value of the fixed environment name after checking enabled/configured.
    """
    if conn is None:
        with db.connect() as tx:
            return resolve_key_reference(db, settings, conn=tx)
    row = conn.execute("SELECT active_alias,enabled FROM provider_key_controls WHERE provider='luna'").fetchone()
    alias = row['active_alias'] if row else 'luna-primary'
    enabled = bool(row['enabled']) if row else True
    environment_name = KEY_ALIASES[alias]
    return KeyReference(alias, environment_name, enabled, bool(os.environ.get(environment_name, '').strip()))


def key_summary(db: Any, settings: Any) -> dict[str, Any]:
    ref = resolve_key_reference(db, settings)
    return {
        'provider_mode': getattr(settings, 'ai_provider_mode', 'mock'),
        'keys': [{
            'provider': 'luna', 'environment': settings.env, 'alias': alias,
            'configured': bool(os.environ.get(name, '').strip()),
            'active': alias == ref.alias, 'enabled': ref.enabled if alias == ref.alias else False,
            'last_checked_at': None,
            'status': ('disabled' if alias == ref.alias and not ref.enabled else
                       'configured' if os.environ.get(name, '').strip() else 'missing'),
            'check_method': 'server_configuration_presence_only',
        } for alias, name in KEY_ALIASES.items()],
        'automatic_rotation_supported': False,
        'instructions': ('Cấu hình LEXORA_SERVER_LUNA_API_KEY (luna-primary) hoặc '
                         'LEXORA_SERVER_LUNA_API_KEY_NEXT (luna-secondary) ở máy chủ. '
                         'Khởi động lại worker sau khi thay biến môi trường. Chọn alias và xác nhận tại đây. '
                         'Không kiểm tra kết nối có phí và chưa hỗ trợ xoay khóa tự động.'),
    }
