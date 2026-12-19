"""Independent admin API tests using real PostgreSQL and role/session dependencies."""
from __future__ import annotations

import json
import time
import uuid
from contextlib import ExitStack
from dataclasses import replace
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from lexora_web.admin_ops.service import resolve_key_reference
from lexora_web.ai.repository import TokenLedgerRepository
from lexora_web.app import create_web_app
from lexora_web.config import WebSettings

PATHS = ('finops', 'monitoring', 'mlops', 'provider-keys')


def login(client, email):
    response = client.post('/api/auth/dev-idp/login', json={'email': email})
    assert response.status_code == 200, response.text
    response = client.get(response.json()['redirect_url'], follow_redirects=False)
    for _ in range(6):
        assert response.status_code == 302, response.text
        location = response.headers['location']
        if location in ('/app', '/admin', '/staff'):
            break
        response = client.get(location, follow_redirects=False)
    result = client.get('/api/auth/me')
    assert result.status_code == 200
    return result.json()['csrf_token']


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR', str(tmp_path / 'private'))
    monkeypatch.delenv('LEXORA_SERVER_LUNA_API_KEY', raising=False)
    monkeypatch.delenv('LEXORA_SERVER_LUNA_API_KEY_NEXT', raising=False)
    settings = replace(WebSettings.from_env(), env='test', auth_mode='dev_idp', cookie_secure=False,
                        session_secret='ops-test-only')
    app = create_web_app(settings, seed_dev_data=True)
    with ExitStack() as stack:
        clients = {role: stack.enter_context(TestClient(app)) for role in ('guest', 'user', 'staff', 'admin')}
        csrf = {role: login(clients[role], email + '@lexora.local') for role, email in (
            ('user', 'minh.nguyen'), ('staff', 'linh.tran'), ('admin', 'an.pham'))}
        yield SimpleNamespace(app=app, db=app.state.db, settings=settings, clients=clients, csrf=csrf,
                              repo=TokenLedgerRepository(app.state.db, settings))


@pytest.mark.parametrize('path', PATHS)
@pytest.mark.parametrize('role,status', [('guest', 401), ('user', 403), ('staff', 403), ('admin', 200)])
def test_admin_ops_role_matrix(world, path, role, status):
    response = world.clients[role].get('/api/admin/' + path)
    assert response.status_code == status, response.text
    if role == 'admin':
        assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('path,payload', [
    ('provider-keys/configure', {'alias': 'luna-primary', 'enabled': False, 'confirmed': True}),
    ('mlops/evaluations', {'fixture_id': 'translation-contract-v1', 'confirmed': True}),
])
def test_mutations_require_csrf_confirmation_and_admin(world, path, payload):
    admin = world.clients['admin']
    assert admin.post('/api/admin/' + path, json=payload).status_code == 403
    assert admin.post('/api/admin/' + path, json={**payload, 'confirmed': False},
                      headers={'X-CSRF-Token': world.csrf['admin']}).status_code == 422
    for role in ('user', 'staff'):
        assert world.clients[role].post('/api/admin/' + path, json=payload,
            headers={'X-CSRF-Token': world.csrf[role]}).status_code == 403
    assert world.clients['guest'].post('/api/admin/' + path, json=payload).status_code == 401
    with world.db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM mlops_evaluation_runs').fetchone()[0] == 0
        assert conn.execute('SELECT COUNT(*) FROM provider_key_controls').fetchone()[0] == 0


def test_keys_alias_switch_disable_and_sentinel_never_serialized(world, monkeypatch, caplog):
    sentinel = 'SENTINEL-FAKE-SERVER-CREDENTIAL-MUST-STAY-PRIVATE'
    monkeypatch.setenv('LEXORA_SERVER_LUNA_API_KEY', sentinel)
    monkeypatch.setenv('LEXORA_SERVER_LUNA_API_KEY_NEXT', sentinel + '-NEXT')
    def forbid_network(*args, **kwargs):
        pytest.fail('Key management must never call a paid or network check')
    monkeypatch.setattr('http.client.HTTPSConnection', forbid_network)
    client = world.clients['admin']
    body = client.get('/api/admin/provider-keys').json()
    assert [key['alias'] for key in body['keys']] == ['luna-primary', 'luna-secondary']
    assert all(key['configured'] and key['last_checked_at'] is None for key in body['keys'])
    assert body['automatic_rotation_supported'] is False
    headers = {'X-CSRF-Token': world.csrf['admin']}
    response = client.post('/api/admin/provider-keys/configure', headers=headers,
                           json={'alias': 'luna-secondary', 'enabled': True, 'confirmed': True})
    assert response.status_code == 200, response.text
    ref = resolve_key_reference(world.db, world.settings)
    assert ref.alias == 'luna-secondary' and ref.enabled and ref.configured
    assert ref.environment_name == 'LEXORA_SERVER_LUNA_API_KEY_NEXT'
    disabled = client.post('/api/admin/provider-keys/configure', headers=headers,
                          json={'alias': 'luna-secondary', 'enabled': False, 'confirmed': True})
    assert disabled.status_code == 200
    assert resolve_key_reference(world.db, world.settings).enabled is False
    with world.db.connect() as conn:
        logs = [dict(row) for row in conn.execute("SELECT * FROM audit_logs WHERE action='admin.provider_key.configure'")]
    assert len(logs) == 2 and all(row['decision'] == 'allow' for row in logs)
    for serialized in (json.dumps(body), response.text, disabled.text, json.dumps(logs), caplog.text):
        assert sentinel not in serialized
    with world.db.connect() as conn:
        for table, in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()"):
            from psycopg import sql
            query = sql.SQL("SELECT row_to_json(t)::text FROM {} t").format(sql.Identifier(table))
            assert all(sentinel not in row[0] for row in conn.execute(query))


def test_keys_missing_and_unallowed_alias_fail_without_echo_or_state(world):
    client = world.clients['admin']
    headers = {'X-CSRF-Token': world.csrf['admin']}
    missing = client.post('/api/admin/provider-keys/configure', headers=headers,
        json={'alias': 'luna-secondary', 'enabled': True, 'confirmed': True})
    assert missing.status_code == 409 and missing.json()['detail']['code'] == 'KEY_NOT_CONFIGURED'
    hostile = client.post('/api/admin/provider-keys/configure', headers=headers,
        json={'alias': 'https://hostile.example/arbitrary-env-name', 'enabled': True, 'confirmed': True})
    assert hostile.status_code == 400 and 'hostile.example' not in hostile.text
    with world.db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM provider_key_controls').fetchone()[0] == 0
        logs = [dict(row) for row in conn.execute("SELECT * FROM audit_logs WHERE action='admin.provider_key.configure'")]
    assert len(logs) == 2 and all(row['decision'] == 'deny' for row in logs)
    assert 'hostile.example' not in json.dumps(logs)


def reserve(world, *, hold=100, model='lexora_ai', now=None):
    user = world.db.get_user_by_id('usr_minh')
    return world.repo.reserve_operation(user, idempotency_key=uuid.uuid4().hex, operation_type='qa',
        request_fingerprint='ops-fixture', model_id=model, document_id='synthetic-document',
        document_version_id='synthetic-version', scope='document', estimated_tokens=hold,
        now=int(time.time()) if now is None else now)[0]


def test_finops_matches_total_ledger_and_deduplicated_cumulative_events(world):
    world.repo.set_plan_state('usr_minh', 'pro')
    op = reserve(world, model='lexora_ai_pro')
    attempt = world.repo.mark_dispatched('usr_minh', op['id'])
    world.repo.record_usage_event_and_settle('usr_minh', op['id'], attempt['id'], event_id='partial',
        reported_tokens=10, is_cumulative=True, is_final=False)
    world.repo.record_usage_event_and_settle('usr_minh', op['id'], attempt['id'], event_id='final',
        reported_tokens=40, is_cumulative=True, is_final=True)
    # Duplicate delivery must have no effect on either source accounting or the report.
    world.repo.record_usage_event_and_settle('usr_minh', op['id'], attempt['id'], event_id='final',
        reported_tokens=40, is_cumulative=True, is_final=True)
    reserve(world, hold=50)
    released = reserve(world, hold=30)
    world.repo.release_operation('usr_minh', released['id'])
    response = world.clients['admin'].get('/api/admin/finops')
    assert response.status_code == 200, response.text
    report = response.json()
    summary = report['summary']
    assert (summary['held_tokens'], summary['settled_tokens'], summary['released_tokens'],
            summary['reserved_tokens'], summary['provider_tokens'], summary['call_count']) == (50, 40, 90, 180, 40, 1)
    assert summary['mock_provider_tokens'] == 40 and summary['real_provider_tokens'] == 0
    assert report['pricing'] == {'status': 'unavailable', 'message': 'Chưa có dữ liệu giá', 'estimated_cost': None}
    with world.db.connect() as conn:
        row = conn.execute("SELECT SUM(delta_held),SUM(delta_settled),SUM(delta_subsidy) "
                           "FROM token_ledger_entries WHERE bucket='total'").fetchone()
    assert (summary['held_tokens'], summary['user_charged_tokens'], summary['subsidized_tokens']) == tuple(row)
    assert sum(group['provider_tokens'] for group in report['breakdown']) == 40
    assert 'synthetic-document' not in response.text and 'result_text' not in response.text


def test_finops_separates_real_measurement_from_user_charge(world):
    op = reserve(world)
    attempt = world.repo.mark_dispatched('usr_minh', op['id'])
    world.repo.record_usage_event_and_settle('usr_minh', op['id'], attempt['id'], event_id='usage', reported_tokens=40)
    with world.db.transaction() as conn:
        conn.execute('UPDATE ai_operations SET is_simulated=0,provider_reported_tokens=70,usage_overrun_tokens=30 WHERE id=%s',
                     (op['id'],))
    report = world.clients['admin'].get('/api/admin/finops').json()
    assert report['summary']['provider_tokens'] == report['summary']['real_provider_tokens'] == 70
    assert report['summary']['mock_provider_tokens'] == 0
    assert report['summary']['user_charged_tokens'] == 40 and report['summary']['usage_overrun_tokens'] == 30


def test_report_time_filters_and_pagination(world):
    now = int(time.time())
    reserve(world, now=now - 100)
    reserve(world, now=now)
    report = world.clients['admin'].get('/api/admin/finops', params={'from_ts': now - 10, 'to_ts': now}).json()
    assert report['summary']['operation_count'] == 1 and report['summary']['held_tokens'] == 100
    assert report['window']['bounds'] == 'inclusive'
    assert world.clients['admin'].get('/api/admin/finops', params={'limit': 0}).status_code == 422
    assert world.clients['admin'].get('/api/admin/finops', params={'offset': -1}).status_code == 422
    for path in ('finops', 'monitoring', 'mlops'):
        assert world.clients['admin'].get('/api/admin/' + path,
            params={'from_ts': now, 'to_ts': now - 1}).status_code == 400


def test_monitoring_counts_sanitized_drilldown_access_filters_and_sessions(world):
    op = reserve(world)
    attempt = world.repo.mark_dispatched('usr_minh', op['id'])
    world.repo.mark_unknown('usr_minh', op['id'], attempt['id'], error_code='NETWORK_UNKNOWN',
                            error_message='Không xác định usage.')
    world.db.log_audit(actor_user_id='usr_minh', actor_role='user', action='test.denial', resource='document/id-only',
                       decision='deny', reason='RESOURCE_ACCESS_DENIED', metadata={'prompt': 'MUST-NOT-LEAK'})
    params = {'actor_user_id': 'usr_minh', 'action': 'test.denial', 'decision': 'deny', 'job_id': op['id']}
    response = world.clients['admin'].get('/api/admin/monitoring', params=params)
    assert response.status_code == 200, response.text
    report = response.json()
    assert report['gateway']['counts']['unknown'] == 1
    assert report['gateway']['latency']['sample_count'] == 0
    assert report['gateway']['latency']['p50_ms'] is None
    assert len(report['jobs']) == 1 and report['jobs'][0]['id'] == op['id']
    assert report['ingestion']['heartbeat'] == {'status': 'unknown', 'last_seen_at': None}
    assert report['translation']['heartbeat']['status'] == 'unknown'
    assert report['access']['total'] == 1 and report['access']['logs'][0]['decision'] == 'deny'
    assert report['sessions']['active_count'] == 3
    assert all(secret not in response.text for secret in ('MUST-NOT-LEAK', 'csrf_token', 'session_id', 'result_text'))


def test_mlops_versioned_fixture_executes_parser_and_persists_mock_history(world):
    client = world.clients['admin']
    before = client.get('/api/admin/mlops').json()
    assert before['evaluation_runs'] == []
    fixture = before['evaluation_fixtures'][0]
    assert fixture['provider_mode'] == 'mock' and fixture['input'] and fixture['expected']
    assert before['configuration']['semantic_quality_score'] is None
    response = client.post('/api/admin/mlops/evaluations', headers={'X-CSRF-Token': world.csrf['admin']},
                           json={'fixture_id': fixture['id'], 'confirmed': True})
    assert response.status_code == 200, response.text
    run = response.json()
    assert run['status'] == 'passed' and all(run['checks'].values())
    assert run['provider_mode'] == 'mock' and run['fixture_version'] == fixture['version']
    assert run['actual'] == fixture['expected']
    after = client.get('/api/admin/mlops').json()
    assert after['total'] == 1 and after['evaluation_runs'][0] == run
    with world.db.connect() as conn:
        row = conn.execute("SELECT metadata_json FROM audit_logs WHERE action='admin.mlops.evaluate'").fetchone()
        assert conn.execute('SELECT COUNT(*) FROM ai_operations').fetchone()[0] == 0
    assert json.loads(row[0])['provider_mode'] == 'mock'


def test_overview_metrics_come_from_database(world):
    report = world.clients['admin'].get('/api/admin/overview').json()
    with world.db.connect() as conn:
        documents = conn.execute("SELECT COUNT(*) FROM documents WHERE status!='archived'").fetchone()[0]
        jobs = conn.execute("SELECT COUNT(*) FROM ingestion_jobs WHERE status IN ('queued','running','retry_wait')").fetchone()[0]
    assert report['metrics'] == {'documents': documents, 'jobs': jobs, 'is_sample_data': False}
    assert report['is_sample_data'] is False
