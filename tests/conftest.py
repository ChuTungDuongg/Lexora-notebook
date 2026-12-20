"""Isolate Web repository tests in disposable PostgreSQL schemas, including subprocess workers."""

import os
import uuid

import pytest


@pytest.fixture(autouse=True)
def web_database(request):
    name = request.path.stem
    if name not in WEB_TESTS:
        yield
        return
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    from backend.database import LexoraDatabase
    from backend.migrations import REVISIONS, migrate

    base = os.environ.get("LEXORA_TEST_DATABASE_URL") or os.environ.get("LEXORA_DATABASE_URL", "")
    if not base or not conninfo_to_dict(base).get("dbname", "").endswith("_test"):
        pytest.fail("Set LEXORA_TEST_DATABASE_URL for a disposable *_test database")
    schema = "test_" + uuid.uuid4().hex
    url = make_conninfo(base, options=f"-csearch_path={schema}")
    pools = []
    init = LexoraDatabase.__init__

    def track_pool(db, *args, **kwargs):
        init(db, *args, **kwargs)
        pools.append(db)

    patch = request.getfixturevalue("monkeypatch")
    patch.setattr(LexoraDatabase, "__init__", track_pool)
    patch.setenv("LEXORA_DATABASE_URL", url)
    patch.setenv("LEXORA_ENV", "test")
    patch.setenv("LEXORA_AI_PROVIDER_MODE", "mock")
    patch.setenv("LEXORA_AI_ONLINE_BUDGET_TOKENS", "0")
    patch.setenv("LEXORA_VISION_ENABLED", "0")
    patch.setenv("LEXORA_PRIVATE_STORAGE_DIR", str(request.getfixturevalue("tmp_path") / "private"))
    with psycopg.connect(base, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            target = 1 if request.node.originalname in UPGRADE_TESTS else len(REVISIONS)
            upgrades = {"test_upgrade_retrieval": 2, "test_upgrade_day08": 4, "test_upgrade_chat": 5}
            migrate(url, target=upgrades.get(request.node.originalname, target))
            yield url
        finally:
            for db in pools:
                db.close()
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


UPGRADE_TESTS = {
    "test_day02_database_upgrade",
    "test_migration_and_postgres_settings",
    "test_migration_preserves_day04",
}
WEB_TESTS = {
    "test_releases_unit",
    "test_web_auth_rbac",
    "test_releases_u02",
    "test_day03_library_backend",
    "test_day03_library_qa",
    "test_day04_ingestion_backend",
    "test_day04_ingestion_qa",
    "test_day05_ledger_unit",
    "test_day05_acceptance_qa",
    "test_day06_translation",
    "test_day06_translation_acceptance",
    "test_day06_recovery",
    "test_day06_review",
    "test_day06_admin_ops",
    "test_day07_infra",
    "test_day07_reader",
    "test_day07_http",
    "test_day07_postgres",
    "test_day08_retrieval",
    "test_day08_vision",
    "test_day09_qa",
    "test_chat",
    "test_chat_lesson",
}
