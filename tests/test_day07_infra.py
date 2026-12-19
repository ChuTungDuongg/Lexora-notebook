"""M2 regression: bounded history SQL, worker health, non-destructive crash recovery."""
import os
import subprocess
import sys
import time
from contextlib import contextmanager

import pytest
import test_day04_ingestion_backend as fixtures

from lexora_web.ai.repository import TokenLedgerRepository
from lexora_web.database import LexoraDatabase
from lexora_web.ingestion.recovery import reconcile_private_storage
from lexora_web.library.publication_lock import publication_lock
from lexora_web.library.storage import LocalPrivateStorage
from lexora_web.worker_health import WorkerHeartbeat, health

app = fixtures.app
client = fixtures.client


@pytest.mark.parametrize('limit,offset,period', [(50, 0, None), (50, 2, None), (200, 0, None), (1, 0, '1900-01')])
def test_history_sql_is_bounded_and_contract_unchanged(app, client, limit, offset, period):
    repo = TokenLedgerRepository(app.state.db, app.state.settings)
    user = app.state.db.get_user_by_id('usr_minh')
    for i in range(55):
        op, _ = repo.reserve_operation(user, idempotency_key=str(i), operation_type='qa',
            request_fingerprint=str(i), model_id='lexora_ai', document_id='fixture',
            document_version_id='fixture', scope='document', estimated_tokens=2)
        if i % 2:
            attempt = repo.mark_dispatched(user.id, op['id'])
            repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'],
                event_id=f'event-{i}', reported_tokens=1, is_final=True)
        else:
            repo.release_operation(user.id, op['id'])
    original = app.state.db.connect
    statements = []

    @contextmanager
    def traced():
        with original() as conn:
            class Traced:
                def execute(self, query, *args):
                    statements.append(query)
                    return conn.execute(query, *args)
            yield Traced()

    app.state.db.connect = traced
    result = repo.list_operations(user.id, limit=limit, offset=offset, billing_period=period)
    app.state.db.connect = original
    selects = [s for s in statements if s.lstrip().upper().startswith('SELECT')]
    assert len(selects) == (3 if result['operations'] else 2)
    with original() as conn:
        where, args = ('owner_id=%s', [user.id]) if period is None else ('owner_id=%s AND billing_period=%s', [user.id, period])
        ids = conn.execute(f'SELECT id FROM ai_operations WHERE {where} ORDER BY created_at DESC,id LIMIT %s OFFSET %s', [*args, limit, offset]).fetchall()
        expected = [repo._operation(conn, user.id, row[0]) for row in ids]
    assert result == dict(operations=expected, total=55 if period is None else 0,
                          limit=limit, offset=offset, is_sample_data=False)
    assert repo.list_operations('usr_lan')['operations'] == []
    # Entire authenticated HTTP request: two identity SELECTs + bounded history queries.
    fixtures.login(client)
    statements.clear()
    app.state.db.connect = traced
    try:
        response = client.get('/api/user/usage', params={
            'limit': limit, 'offset': offset, **({'billing_period': period} if period else {})})
    finally:
        app.state.db.connect = original
    assert response.status_code == 200
    assert len([s for s in statements if s.lstrip().upper().startswith('SELECT')]) <= 5
    assert [op['id'] for op in response.json()['operations']] == [op['id'] for op in expected]


@pytest.mark.parametrize('kind', ['ingestion', 'translation'])
def test_heartbeat_missing_fresh_stale_multiple_instances(app, client, kind):
    db = app.state.db
    with db.connect() as conn:
        assert health(conn, kind, 100) == {'status': 'unknown', 'last_seen_at': None}
    beat = WorkerHeartbeat(db, 'worker-a', kind)
    beat.beat(now=100, force=True)
    with db.connect() as conn:
        assert health(conn, kind, 115)['status'] == 'alive'
        assert health(conn, kind, 116)['status'] == 'stale'
    WorkerHeartbeat(db, 'worker-b', kind).beat(now=116, force=True)
    with db.connect() as conn:
        report = health(conn, kind, 116)
        assert report['status'] == 'alive'
        assert {r['status'] for r in report['instances']} == {'alive', 'stale'}
    headers = fixtures.login(client, 'usr_an_admin')
    response = client.get('/api/admin/monitoring', headers=headers)
    assert response.status_code == 200
    assert response.json()[kind]['heartbeat']['status'] == 'stale'


def test_heartbeat_pulses_during_work_and_stops_thread(app):
    beat = WorkerHeartbeat(app.state.db, 'independent', 'translation', interval=1)
    with beat.running():
        first = beat.last_write
        deadline = time.monotonic() + 4
        while beat.last_write == first and time.monotonic() < deadline:
            time.sleep(.05)
        assert beat.last_write > first
    import threading
    assert not any(t.name == 'heartbeat-translation' for t in threading.enumerate())


@pytest.mark.parametrize('kind', ['ingestion', 'translation'])
def test_worker_cli_reports_idle_heartbeat(app, kind):
    env = dict(os.environ, LEXORA_DATABASE_URL=str(app.state.settings.database_url), LEXORA_AI_PROVIDER_MODE='mock')
    result = subprocess.run([sys.executable, '-m', f'lexora_web.{kind}.worker', '--once'], env=env, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr
    with app.state.db.connect() as conn:
        assert health(conn, kind, int(time.time()))['status'] == 'alive'


@pytest.mark.parametrize('boundary,exit_code', [('after_publish', 73), ('inside_publish', 74)])
def test_crash_publish_inventory_retains_every_byte(tmp_path, boundary, exit_code):
    dbpath, root = os.environ['LEXORA_DATABASE_URL'], tmp_path/'private'
    env = dict(os.environ, LEXORA_ENV='test', LEXORA_AI_PROVIDER_MODE='mock',
               LEXORA_DATABASE_URL=str(dbpath), LEXORA_PRIVATE_STORAGE_DIR=str(root))
    code = '''
import os,sys
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/'tests'))
from fastapi.testclient import TestClient
from lexora_web.app import create_web_app
from lexora_web.library.storage import LocalPrivateStorage
from test_day04_ingestion_backend import login,pdf_bytes
original=LocalPrivateStorage.publish
if sys.argv[1]=='after_publish':
 def crash(self,*args):
  original(self,*args);os._exit(73)
 LocalPrivateStorage.publish=crash
else:
 def crash(*args):os._exit(74)
 os.replace=crash
with TestClient(create_web_app(seed_dev_data=True)) as c:
 c.post('/api/notebooks/nb_minh_science/documents',headers={**login(c),'Idempotency-Key':'crash'},files={'file':('crash.pdf',pdf_bytes(1),'application/pdf')})
'''
    result = subprocess.run([sys.executable, '-c', code, boundary], env=env, capture_output=True, timeout=30)
    assert result.returncode == exit_code, result.stderr
    db, storage = LexoraDatabase(dbpath), LocalPrivateStorage(root)
    originals = {p.relative_to(root): p.read_bytes() for p in root.rglob('*') if p.is_file()}
    for key in originals:
        os.utime(root/key, (1, 1))
    restarted = subprocess.run([sys.executable, '-m', 'lexora_web.ingestion.worker', '--once'],
                               env=env, capture_output=True, timeout=30)
    assert restarted.returncode == 0, restarted.stderr
    with db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM storage_reconciliation WHERE kind=%s',
                            ('orphan_pdf' if boundary == 'after_publish' else 'stale_staging',)).fetchone()[0] == 1
    counts = reconcile_private_storage(db, storage, now=int(time.time())+3602)
    assert counts['orphan_pdf' if boundary == 'after_publish' else 'stale_staging'] == 1
    assert reconcile_private_storage(db, storage, now=int(time.time())+3602) == counts
    for key, content in originals.items():
        assert (root/key).read_bytes() == content
    with db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM document_versions').fetchone()[0] == 3
    # Crash releases the OS lock even when Python finally never runs.
    with publication_lock(root/'.publication.guard', timeout=.1):
        pass


def test_inventory_legacy_lock_fresh_files_and_db_references(app):
    storage, db = app.state.library.storage, app.state.db
    key = 'owners/usr_minh/docs/orphan/v1/source.pdf'
    stage = storage.stage_stream(iter([b'orphan']), 10)
    storage.publish(stage.staging_key, key)
    lock = storage._path(key+'.publish-lock')
    lock.write_bytes(b'legacy')
    old = storage.stage_stream(iter([b'staged']), 10)
    for path in (storage._path(key), lock, storage.staging_path(old.staging_key)):
        os.utime(path, (1, 1))
    assert reconcile_private_storage(db, storage) == dict(orphan_pdf=1, stale_staging=1, retired_publish_lock=1)
    # Retired marker cannot block a new publisher or affect immutable bytes.
    stage = storage.stage_stream(iter([b'orphan']), 10)
    storage.publish(stage.staging_key, key)
    assert storage._path(key).read_bytes() == b'orphan'
    # A recovered DB reference removes the inventory item, never the original PDF.
    with db.connect() as conn:
        conn.execute('UPDATE document_versions SET storage_key=%s WHERE id=(SELECT id FROM document_versions LIMIT 1)', (key,))
    assert reconcile_private_storage(db, storage)['orphan_pdf'] == 0
    assert storage._path(key).read_bytes() == b'orphan'


def test_live_publication_lock_excludes_and_crash_releases(tmp_path):
    storage = LocalPrivateStorage(tmp_path/'storage')
    guard, ready = storage.root/'.publication.guard', tmp_path/'ready'
    code = '''
import sys,time
from pathlib import Path
from lexora_web.library.publication_lock import publication_lock
with publication_lock(Path(sys.argv[1])):
 Path(sys.argv[2]).touch()
 time.sleep(30)
'''
    proc = subprocess.Popen([sys.executable, '-c', code, str(guard), str(ready)])
    try:
        deadline = time.monotonic()+10
        while not ready.exists() and time.monotonic() < deadline:
            time.sleep(.05)
        assert ready.exists()
        with pytest.raises(TimeoutError), publication_lock(guard, timeout=.05):
            pass
    finally:
        proc.kill()
        proc.wait(timeout=10)
    with publication_lock(guard, timeout=.1):
        pass


def test_reconciliation_grace_period_preserves_fresh_objects(app):
    storage, db = app.state.library.storage, app.state.db
    key = 'owners/usr_minh/docs/fresh/v1/source.pdf'
    stage = storage.stage_stream(iter([b'fresh']), 10)
    storage.publish(stage.staging_key, key)
    assert reconcile_private_storage(db, storage)['orphan_pdf'] == 0
    assert storage._path(key).read_bytes() == b'fresh'
