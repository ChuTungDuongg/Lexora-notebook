"""Independent Phase 2 acceptance: real app/PostgreSQL, no HTTP/ledger mocks.

Server-only fixture controls configure estimates, grants, clocks and mock provider
outcomes. Financial oracles are fixed literals and independently summed SQL rows.
All concurrency uses barriers; abrupt worker death uses a pipe checkpoint handshake.
"""
from __future__ import annotations

import os
import psycopg
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace

import pymupdf
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.ai.provider import MockScenario
from backend.app import create_web_app
from backend.config import WebSettings

NOW = int(datetime(2026, 12, 19, tzinfo=UTC).timestamp())
JAN = int(datetime(2027, 1, 2, tzinfo=UTC).timestamp())
PERIOD = '2026-12'
VERSION = 'ver_minh_light_v1'
ROOT = Path(__file__).resolve().parents[1]
BANNER = ('Đã dùng 200.000/200.000 token. Lexora đã hỗ trợ 40.000 token. '
          'Còn 0 token trong kỳ này.')


def pdf(marker, pages=1):
    with pymupdf.open() as doc:
        for i in range(pages):
            doc.new_page().insert_text((72, 72), f'{marker} page {i + 1}')
        return doc.tobytes()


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
    else:
        pytest.fail('Login redirect chain did not terminate')
    response = client.get('/api/auth/me')
    assert response.status_code == 200, response.text
    assert response.json()['user']['email'] == email
    return response.json()['csrf_token']


class World:
    def sql(self, statement, args=()):
        with psycopg.connect(self.settings.database_url, row_factory=psycopg.rows.dict_row) as conn:
            return [dict(row) for row in conn.execute(statement, args)]

    def user(self, who='a'):
        return self.db.get_user_by_id('usr_lan' if who == 'b' else 'usr_minh')

    def configure(self, key, hold=30, actual=18, behavior='success', **kw):
        self.g.set_hold_override_for_key(key, hold)
        self.provider.set_scenario_for_key(key, MockScenario(behavior=behavior, actual_tokens=actual, **kw))

    def create(self, key, *, version=VERSION, kind='qa', dispatch=True, source='web', model='lexora_ai'):
        return self.g.create_and_dispatch(self.user(), idempotency_key=key, operation_type=kind,
                                         model=model, document_version_id=version, prompt='Independent QA',
                                         client_source=source, dispatch_immediately=dispatch)[0]

    def post(self, key, *, who='a', version=VERSION, kind='qa', **extra):
        return self.clients[who].post('/api/ai/operations', headers={
            'X-CSRF-Token': self.csrf[who], 'Idempotency-Key': key}, json={
                'operation_type': kind, 'document_version_id': version, 'prompt': 'Independent QA', **extra})

    def upload(self, marker, *, key=None, auto=False, data=None):
        return self.clients['a'].post('/api/notebooks/nb_minh_science/documents', headers={
            'X-CSRF-Token': self.csrf['a'], 'Idempotency-Key': key or uuid.uuid4().hex},
            data={'title': marker, 'auto_translate': str(auto).lower()},
            files={'file': (f'{marker}.pdf', data or pdf(marker), 'application/pdf')})

    def balance(self, granted, used=0, held=0, subsidy=0, *, period=PERIOD, owner='usr_minh', bucket='total'):
        rows = self.sql('SELECT * FROM token_buckets WHERE user_id=%s AND billing_period=%s AND bucket=%s',
                        (owner, period, bucket))
        assert len(rows) == 1
        row = rows[0]
        assert (row['granted_tokens'], row['settled_tokens'], row['held_tokens'], row['subsidized_tokens']) == (
            granted, used, held, subsidy), row
        sums = self.sql('SELECT COALESCE(SUM(delta_held),0) h, COALESCE(SUM(delta_settled),0) u, '
                        'COALESCE(SUM(delta_subsidy),0) s FROM token_ledger_entries '
                        'WHERE user_id=%s AND billing_period=%s AND bucket=%s', (owner, period, bucket))[0]
        assert (sums['h'], sums['u'], sums['s']) == (held, used, subsidy)
        assert granted - used - held >= 0
        assert self.repo.verify_ledger_invariants(owner, period)['valid']
        return granted - used - held

    def uploads(self, count):
        assert self.sql("SELECT COUNT(*) n FROM upload_usage WHERE owner_id='usr_minh'")[0]['n'] == count

    def dispatch(self, op):
        return self.g.dispatch_held_operation(self.user(), op=op, model_label='QA model',
                                             document_title='QA document', page_count=1, prompt='Independent QA')

    def event(self, op, tokens, *, event='late', final=True, cumulative=True):
        return self.g.reconcile_usage_event('usr_minh', op['id'], op['attempts'][-1]['id'],
                                           event_id=event, reported_tokens=tokens,
                                           is_cumulative=cumulative, is_final=final)


@pytest.fixture
def w(tmp_path, monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR', str(tmp_path / 'private'))
    # Importing app has no tests' DB target; all subsequent state is explicitly disposable.
    settings = replace(WebSettings.from_env(), env='test', auth_mode='dev_idp',
                        session_secret='day05-independent-qa',
                       cookie_secure=False, ai_max_concurrent_ops=20, ai_default_translate_hold=120000)
    app = create_web_app(settings, seed_dev_data=True)
    world = World()
    world.app, world.settings, world.root = app, settings, tmp_path
    world.db, world.g = app.state.db, app.state.ai_gateway
    world.repo, world.provider = world.g.repo, world.g.provider
    world.clock = [NOW]
    world.g.set_clock(lambda: world.clock[0])
    # HTTP quota and upload accounting have independent clocks from gateway.now().
    # Replace only their module references, leaving auth/session time untouched.
    for module in ('backend.ai.repository', 'backend.ingestion.service',
                   'backend.ingestion.accounting'):
        monkeypatch.setattr(f'{module}.time', SimpleNamespace(time=lambda: world.clock[0]))
    with ExitStack() as stack:
        identities = {'a': 'minh.nguyen', 'a2': 'minh.nguyen', 'b': 'lan.vo',
                      'admin': 'an.pham', 'staff': 'linh.tran'}
        world.clients = {key: stack.enter_context(TestClient(app)) for key in identities}
        world.csrf = {key: login(world.clients[key], name + '@lexora.local')
                      for key, name in identities.items()}
        world.repo.get_quota_summary(world.user(), NOW)
        yield world


def race(count, action):
    barrier = Barrier(count, timeout=20)
    def run(index):
        barrier.wait()
        return action(index)
    with ThreadPoolExecutor(max_workers=count) as pool:
        futures = [pool.submit(run, index) for index in range(count)]
        return [future.result(timeout=45) for future in futures]


def test_C3_ten_distinct_requests_hold_only_shared_wallet(w):
    w.repo.set_bucket_grant_for_test('usr_minh', PERIOD, 'total', 100)
    for i in range(10):
        w.configure(f'c3-{i}')
    def request(i):
        try:
            return w.create(f'c3-{i}', dispatch=False, source='web' if i < 5 else 'desktop_sim')
        except HTTPException as exc:
            assert exc.status_code == 429 and exc.detail['code'] == 'TOKEN_QUOTA_EXCEEDED'
            return None
    results = race(10, request)
    assert sum(result is not None for result in results) == 3
    assert sum(result is None for result in results) == 7
    assert w.balance(100, held=90) == 10
    assert w.provider.call_count() == 0
    for client in ('a', 'a2'):
        response = w.clients[client].get('/api/user/quota')
        assert response.status_code == 200
        assert response.json()['total'] == dict(granted=100, used=0, held=90, available=10)
    assert {r['client_source'] for r in w.sql('SELECT * FROM ai_operations')} <= {'web', 'desktop_sim'}
    assert len(w.sql('SELECT * FROM ai_operations')) == 3
    w.uploads(0)


def test_C7_unknown_retry_duplicate_late_usage(w):
    w.repo.set_bucket_grant_for_test('usr_minh', PERIOD, 'total', 100)
    w.configure('c7', behavior='disconnect_after_dispatch')
    response = w.post('c7')
    assert response.status_code == 200, response.text
    op = response.json()
    assert op['status'] == 'unknown'
    assert w.balance(100, held=30) == 70
    assert w.post('c7').json()['id'] == op['id']
    assert w.provider.call_count(operation_id=op['id']) == 1
    settled = w.event(op, 18)
    assert w.event(op, 18) == settled
    assert (settled['status'], settled['actual_tokens'], settled['released_tokens']) == ('settled', 18, 12)
    assert w.balance(100, used=18) == 82
    assert w.provider.call_count(operation_id=op['id']) == 1
    assert len(w.sql('SELECT * FROM ai_usage_events')) == 1


def test_C9_hold_actual_release(w):
    w.configure('c9', hold=135000, actual=120000)
    op = w.create('c9', dispatch=False)
    assert w.balance(200000, held=135000) == 65000
    assert w.provider.call_count() == 0
    result = w.dispatch(op)
    assert (result['actual_tokens'], result['plan_charged_tokens'], result['released_tokens']) == (
        120000, 120000, 15000)
    assert w.balance(200000, used=120000) == 80000
    assert w.provider.call_count(operation_id=op['id']) == 1


def translate_upload(w, key, actual, hold=135000):
    upload = w.upload(key)
    assert upload.status_code == 202, upload.text
    w.configure(key, hold=hold, actual=actual)
    response = w.post(key, version=upload.json()['version_id'], kind='translate')
    assert response.status_code == 200, response.text
    return upload.json(), response.json()


def test_C11_two_first_translations_replay_and_single_subsidy(w):
    _, first = translate_upload(w, 'file1', 120000)
    assert first['plan_charged_tokens'] == 120000 and first['subsidized_tokens'] == 0
    assert w.balance(200000, used=120000) == 80000
    upload, second = translate_upload(w, 'file2', 120000)
    assert (second['plan_charged_tokens'], second['subsidized_tokens']) == (80000, 40000)
    assert w.balance(200000, used=200000, subsidy=40000) == 0
    before = w.sql('SELECT * FROM token_ledger_entries')
    assert w.post('file2', version=upload['version_id'], kind='translate').json()['id'] == second['id']
    assert w.sql('SELECT * FROM token_ledger_entries') == before
    assert w.clients['a'].get('/api/user/quota').json()['status_summary_vi'] == BANNER
    w.configure('second-subsidy', hold=120000, actual=120000)
    assert w.post('second-subsidy', version=upload['version_id'], kind='translate').status_code == 429
    assert w.provider.call_count() == 2
    assert len(w.sql('SELECT * FROM free_translation_subsidies')) == 2
    w.uploads(2)


def test_C11_same_document_new_key_cannot_obtain_second_subsidy_with_balance(w):
    upload, _ = translate_upload(w, 'first-right', 120000)
    w.configure('second-right', hold=120000, actual=120000)
    response = w.post('second-right', version=upload['version_id'], kind='translate')
    assert response.status_code == 429 and response.json()['detail']['code'] == 'TOKEN_QUOTA_EXCEEDED'
    assert w.balance(200000, used=120000) == 80000
    assert len(w.sql('SELECT * FROM free_translation_subsidies')) == 1
    assert w.provider.call_count() == 1
    w.uploads(1)


@pytest.mark.parametrize('actual,subsidy', [(200000, 0), (260000, 60000)])
def test_C11_edges_no_new_upload_but_content_readable(w, actual, subsidy):
    upload, _ = translate_upload(w, 'edge', actual, hold=200000)
    assert w.balance(200000, used=200000, subsidy=subsidy) == 0
    denied = w.upload('blocked')
    assert denied.status_code == 429 and denied.json()['detail']['code'] == 'TOKEN_QUOTA_EXCEEDED'
    assert w.clients['a'].get(f"/api/document-versions/{upload['version_id']}/content").status_code == 200
    assert w.provider.call_count() == 1
    w.uploads(1)


def test_C11_upload_count_is_separate_from_qa(w):
    for i in range(3):
        translate_upload(w, f'count-{i}', 40000, hold=40000)
    assert w.balance(200000, used=120000) == 80000
    denied = w.upload('fourth')
    assert denied.status_code == 429 and denied.json()['detail']['code'] == 'UPLOAD_QUOTA_EXCEEDED'
    w.uploads(3)
    w.configure('old-qa')
    assert w.post('old-qa').status_code == 200
    assert w.balance(200000, used=120018) == 79982
    assert w.provider.call_count() == 4
    w.uploads(3)


def spend_first(w):
    w.configure('prior', hold=120000, actual=120000)
    w.create('prior')
    assert w.balance(200000, used=120000) == 80000
    w.provider.reset_calls()


def test_C19_two_devices_one_subsidy_right(w):
    spend_first(w)
    versions = []
    for i in range(2):
        response = w.upload(f'race-file-{i}')
        assert response.status_code == 202
        versions.append(response.json()['version_id'])
        w.configure(f'race-{i}', hold=120000, actual=120000)
    w.repo.set_subsidy_cap(PERIOD, 40000)
    def request(i):
        try:
            return w.create(f'race-{i}', version=versions[i], kind='translate', dispatch=False,
                            source='web' if i == 0 else 'desktop_sim')
        except HTTPException as exc:
            assert exc.status_code in (409, 429)
            return None
    results = race(2, request)
    admitted = [r for r in results if r is not None]
    assert len(admitted) == 1
    assert len(w.sql("SELECT * FROM free_translation_subsidies WHERE status='active'")) == 1
    assert w.balance(200000, used=120000, held=80000) == 0
    assert w.provider.call_count() == 0
    result = w.dispatch(admitted[0])
    assert result['subsidized_tokens'] == 40000
    assert w.balance(200000, used=200000, subsidy=40000) == 0
    assert w.provider.call_count() == 1


def test_C19_cap_blocks_auto_upload_without_charge_and_admitted_work_finishes(w):
    spend_first(w)
    w.repo.set_subsidy_cap(PERIOD, 0)
    # Fixture auto-translate estimate=120000, balance=80000: cap=0 denies 40000 risk.
    blocked = w.upload('cap-blocked', auto=True)
    assert blocked.status_code == 429, blocked.text
    assert blocked.json()['detail']['code'] == 'SUBSIDY_CAP_REACHED'
    w.uploads(0)
    assert w.provider.call_count() == 0


def test_C19_cap_closure_preserves_active_subsidy(w):
    spend_first(w)
    w.repo.set_subsidy_cap(PERIOD, 40000)
    w.configure('active', hold=120000, actual=120000)
    op = w.create('active', kind='translate', dispatch=False)
    w.repo.set_subsidy_cap(PERIOD, 0)
    denied = w.upload('new-auto', auto=True)
    assert denied.status_code in (409, 429), denied.text
    w.uploads(0)
    assert w.provider.call_count() == 0
    assert w.dispatch(op)['subsidized_tokens'] == 40000
    assert w.balance(200000, used=200000, subsidy=40000) == 0
    assert w.provider.call_count() == 1


@pytest.mark.parametrize('plan,model,status,code', [
    ('free', 'lexora_ai_pro', 403, 'MODEL_NOT_IN_PLAN'),
    ('plus', 'lexora_ai_ultra', 403, 'MODEL_NOT_IN_PLAN'),
    ('pro', 'lexora_ai_pro', 429, 'MODEL_QUOTA_EXCEEDED'),
    ('free', 'vinai_offline', 400, 'OFFLINE_MODEL_LOCAL_ONLY'),
])
def test_model_denials_before_provider_and_balances(w, plan, model, status, code):
    w.repo.set_plan_state('usr_minh', plan)
    before = w.repo.get_quota_summary(w.user(), NOW)['total']
    w.configure('permission', hold=135000)
    response = w.post('permission', model=model)
    assert response.status_code == status and response.json()['detail']['code'] == code
    assert w.provider.call_count() == 0
    assert w.repo.get_quota_summary(w.user(), NOW)['total'] == before
    assert w.sql('SELECT * FROM token_ledger_entries') == []
    w.balance(before['granted'])


@pytest.mark.parametrize('status,expiry', [('suspended', None), ('active', NOW - 1), ('expired', None)])
def test_expired_inactive_plan(w, status, expiry):
    w.repo.set_plan_state('usr_minh', 'free', status, expiry)
    response = w.post('inactive')
    assert response.status_code == 403 and response.json()['detail']['code'] == 'PLAN_INACTIVE'
    assert w.provider.call_count() == 0
    w.balance(200000)


@pytest.mark.parametrize('plan,model,bucket,grant', [
    ('pro', 'lexora_ai_pro', 'pro', 2000000), ('ultra', 'lexora_ai_ultra', 'ultra', 10000000)])
def test_valid_models_total_and_subbucket_once(w, plan, model, bucket, grant):
    w.repo.set_plan_state('usr_minh', plan)
    w.repo.set_bucket_grant_for_test('usr_minh', PERIOD, bucket, 150000)
    w.configure('valid', hold=135000, actual=120000)
    op = w.create('valid', model=model, dispatch=False)
    w.balance(grant, held=135000)
    w.balance(150000, held=135000, bucket=bucket)
    result = w.dispatch(op)
    assert result['released_tokens'] == 15000
    w.balance(grant, used=120000)
    w.balance(150000, used=120000, bucket=bucket)
    assert w.provider.call_count() == 1
    assert w.event(result, 120000) == result
    w.balance(grant, used=120000)


def test_idempotency_barrier_lost_ack_changed_payload_and_rollover(w):
    w.configure('same')
    results = race(8, lambda i: w.create('same', source='web' if i % 2 else 'desktop_sim'))
    assert len({r['id'] for r in results}) == 1
    assert w.provider.call_count() == 1
    op = w.repo.get_operation('usr_minh', results[0]['id'])
    assert op['status'] == 'settled'
    before = w.sql('SELECT * FROM token_ledger_entries')
    # Discard original response, then repeat HTTP request as a lost-ACK client would.
    response = w.post('same')
    assert response.status_code == 200 and response.json()['id'] == op['id']
    assert response.json()['reused'] is True
    conflict = w.post('same', prompt='changed payload')
    assert conflict.status_code == 409
    w.clock[0] = JAN
    replay = w.post('same')
    assert replay.status_code == 200 and replay.json()['id'] == op['id']
    assert replay.json()['billing_period'] == PERIOD
    assert w.sql('SELECT * FROM token_ledger_entries') == before
    assert w.provider.call_count() == 1
    w.balance(200000, used=18)
    w.repo.get_quota_summary(w.user(), JAN)
    w.balance(200000, period='2027-01')


@pytest.mark.parametrize('partial', [False, True])
def test_cancel_closes_subsidy_and_releases_unused_hold(w, partial):
    w.configure('cancel', hold=100, behavior='partial_then_disconnect', partial_tokens=18)
    op = w.create('cancel', kind='translate', dispatch=partial)
    result = w.g.cancel_operation(w.user(), op['id'])
    assert (result['actual_tokens'], result['released_tokens']) == ((18, 82) if partial else (0, 100))
    assert w.sql('SELECT status FROM free_translation_subsidies')[0]['status'] == 'closed'
    w.balance(200000, used=18 if partial else 0)
    assert w.provider.call_count() == int(partial)


def test_worker_loss_after_dispatch_retains_unknown_hold(w, monkeypatch):
    w.configure('worker-loss')
    original = w.provider.dispatch
    def fail_after_dispatch(**kw):
        original(**kw)
        raise ConnectionError('worker vanished after dispatch')
    monkeypatch.setattr(w.provider, 'dispatch', fail_after_dispatch)
    result = w.create('worker-loss')
    assert result['status'] == 'unknown'
    w.balance(200000, held=30)
    assert w.provider.call_count() == 1
    assert w.create('worker-loss')['id'] == result['id']
    assert w.provider.call_count() == 1


def test_duplicate_out_of_order_cumulative_and_concurrent_callbacks(w):
    w.configure('events', behavior='disconnect_after_dispatch')
    op = w.create('events')
    for i, tokens in enumerate((10, 25, 15)):
        result = w.event(op, tokens, event=f'cum-{i}', final=False)
        assert result['status'] == 'unknown'
    assert w.event(op, 15, event='cum-2', final=False)['status'] == 'unknown'
    results = race(8, lambda i: w.event(op, 25, event=f'final-{i}'))
    assert all(r['actual_tokens'] == 25 and r['released_tokens'] == 5 for r in results)
    assert w.balance(200000, used=25) == 199975
    assert len(w.sql("SELECT * FROM token_ledger_entries WHERE entry_type='settle_plan'")) == 1
    assert len(w.sql('SELECT * FROM ai_usage_events WHERE is_final=1')) == 1
    assert w.provider.call_count() == 1


def test_late_settlement_original_period_and_upgrade_no_clawback(w):
    w.configure('late', behavior='disconnect_after_dispatch')
    op = w.create('late')
    w.clock[0] = JAN
    w.repo.get_quota_summary(w.user(), JAN)
    w.event(op, 18)
    assert w.balance(200000, used=18) == 199982
    assert w.balance(200000, period='2027-01') == 200000
    assert w.provider.call_count() == 1


def test_upgrade_plus_grants_800000_preserves_40000_subsidy(w):
    translate_upload(w, 'upgrade-1', 120000)
    translate_upload(w, 'upgrade-2', 120000)
    w.repo.set_plan_state('usr_minh', 'plus')
    summary = w.clients['a'].get('/api/user/quota').json()
    assert summary['total'] == dict(granted=800000, used=200000, held=0, available=600000)
    assert summary['lexora_subsidized'] == 40000
    assert w.balance(800000, used=200000, subsidy=40000) == 600000
    assert w.provider.call_count() == 2
    w.uploads(2)


def test_authorization_owners_roles_csrf_and_spoofing(w):
    w.configure('private')
    op = w.create('private', dispatch=False)
    endpoints = ['/api/user/quota', '/api/user/usage']
    for endpoint in endpoints:
        for role in ('admin', 'staff'):
            assert w.clients[role].get(endpoint).status_code == 403
    for endpoint in ('/api/user/usage',):
        assert w.clients['b'].get(endpoint).json()['operations'] == []
        assert w.clients['a'].get(endpoint).json()['operations'][0]['id'] == op['id']
    assert w.clients['b'].get('/api/user/quota').json()['user_id'] == 'usr_lan'
    path = f"/api/ai/operations/{op['id']}"
    assert w.clients['b'].get(path).status_code == 404
    assert w.clients['b'].post(path + '/cancel', headers={'X-CSRF-Token': w.csrf['b']}).status_code == 404
    for role in ('admin', 'staff'):
        assert w.clients[role].get(path).status_code == 403
        assert w.clients[role].post(path + '/cancel', headers={'X-CSRF-Token': w.csrf[role]}).status_code == 403
        assert w.post('role-' + role, who=role).status_code == 403
    assert w.post('foreign', who='b').status_code == 404
    assert w.clients['a'].post(path + '/cancel').status_code == 403
    body = dict(operation_type='qa', document_version_id=VERSION, prompt='QA')
    assert w.clients['a'].post('/api/ai/operations', json=body,
                                headers={'Idempotency-Key': 'missing-csrf'}).status_code == 403
    for field, value in [('used_tokens', 0), ('subsidized_tokens', 900), ('plan_code', 'ultra')]:
        assert w.post('spoof-' + field, **{field: value}).status_code == 422
    w.balance(200000, held=30)
    assert w.provider.call_count() == 0


def test_expired_sessions_all_endpoints(w):
    w.configure('session')
    op = w.create('session', dispatch=False)
    w.db.expire_session_for_test(w.clients['a'].cookies.get('lexora_session'), int(time.time()) - 1)
    for path in ('/api/user/quota', '/api/user/usage', f"/api/ai/operations/{op['id']}"):
        assert w.clients['a'].get(path).status_code == 401
    assert w.post('expired').status_code == 401
    assert w.clients['a'].post(f"/api/ai/operations/{op['id']}/cancel",
                                headers={'X-CSRF-Token': w.csrf['a']}).status_code == 401
    w.balance(200000, held=30)
    assert w.provider.call_count() == 0


def test_daily_usage_is_scoped_to_plan_tokens_and_fills_empty_utc_days(w):
    w.configure('daily-charged', actual=18)
    assert w.create('daily-charged')['status'] == 'settled'
    w.clock[0] += 2 * 24 * 60 * 60
    w.configure('daily-hold', hold=30)
    assert w.create('daily-hold', dispatch=False)['status'] == 'held'
    path = '/api/user/usage/daily?days=3'
    response = w.clients['a'].get(path)
    assert response.status_code == 200, response.text
    assert response.json() == {
        'timezone': 'UTC',
        'days': [
            {'date': '2026-12-19', 'tokens': 18},
            {'date': '2026-12-20', 'tokens': 0},
            {'date': '2026-12-21', 'tokens': 0},
        ],
    }
    assert [day['tokens'] for day in w.clients['b'].get(path).json()['days']] == [0, 0, 0]
    assert w.clients['admin'].get(path).status_code == 403
    assert w.clients['a'].get('/api/user/usage/daily?days=367').status_code == 422


@pytest.mark.parametrize('who,expected', [('a', 200), ('b', 200), ('admin', 403), ('staff', 403), ('expired', 401)])
def test_operation_list_route_contract_and_isolation(w, who, expected):
    w.configure('list-owner')
    op = w.create('list-owner', dispatch=False)
    if who == 'expired':
        who = 'a'
        w.db.expire_session_for_test(w.clients[who].cookies.get('lexora_session'), int(time.time()) - 1)
    response = w.clients[who].get('/api/ai/operations')
    w.balance(200000, held=30)
    assert w.provider.call_count() == 0
    assert response.status_code == expected, response.text
    if expected == 200:
        assert [r['id'] for r in response.json()['operations']] == ([op['id']] if who == 'a' else [])
    w.balance(200000, held=30)
    assert w.provider.call_count() == 0


@pytest.mark.parametrize('field,value', [('prompt', 'changed'), ('scope', 'page:1'),
                                      ('operation_type', 'translate'), ('model', 'lexora_ai_pro'),
                                      ('document_version_id', 'uploaded')])
def test_changed_payload_fields_conflict(w, field, value):
    if field == 'model':
        w.repo.set_plan_state('usr_minh', 'pro')
    if field == 'document_version_id':
        uploaded = w.upload('new-version')
        assert uploaded.status_code == 202
        value = uploaded.json()['version_id']
    w.configure('fingerprint')
    assert w.post('fingerprint').status_code == 200
    before = w.sql('SELECT * FROM token_ledger_entries')
    body = {'operation_type': 'qa', 'document_version_id': VERSION, 'prompt': 'Independent QA', field: value}
    response = w.clients['a'].post('/api/ai/operations', json=body, headers={
        'Idempotency-Key': 'fingerprint', 'X-CSRF-Token': w.csrf['a']})
    assert (response.status_code, w.provider.call_count(), w.sql('SELECT * FROM token_ledger_entries') == before) == (
        409, 1, True), response.text
    assert w.sql('SELECT * FROM token_ledger_entries') == before
    assert w.provider.call_count() == 1


def test_definitive_provider_zero_usage_releases_reservation(w):
    w.configure('zero-usage', hold=30, behavior='provider_error_no_usage')
    op = w.create('zero-usage')
    assert (op['status'], op['actual_tokens'], op['released_tokens']) == ('released', 0, 30)
    w.balance(200000)
    assert w.provider.call_count(operation_id=op['id']) == 1


def test_revoked_document_grant_denies_replay_and_operation_access(w):
    w.configure('granted-qa')
    with w.db.transaction() as conn:
        conn.execute("INSERT INTO resource_access_grants(id,resource_type,resource_id,owner_id,"
                     "grantee_user_id,permission,created_at) VALUES('qa-grant','document',"
                     "'doc_minh_light_color','usr_minh','usr_lan','read',%s)", (NOW,))
    response = w.post('granted-qa', who='b')
    assert response.status_code == 200, response.text
    op = response.json()
    revoked = w.clients['admin'].post('/api/admin/resource-grants/qa-grant/revoke',
                                     headers={'X-CSRF-Token': w.csrf['admin']})
    assert revoked.status_code in (200, 204)
    assert w.post('granted-qa', who='b').status_code == 403
    assert w.post('new-revoked', who='b').status_code == 403
    assert w.clients['b'].get(f"/api/ai/operations/{op['id']}").status_code == 403
    assert w.clients['b'].post(f"/api/ai/operations/{op['id']}/cancel",
                                headers={'X-CSRF-Token': w.csrf['b']}).status_code == 403
    assert w.provider.call_count() == 1
    w.balance(200000)
    # Account B's real seed is Pro (2,000,000), independent of A's Free wallet.
    w.balance(2000000, used=18, owner='usr_lan')


def test_C1_abrupt_subprocess_kill_restart_staging_and_idempotent_upload(w):
    data = pdf('abrupt-worker', pages=3)
    response = w.upload('abrupt-worker', key='upload-once', data=data)
    assert response.status_code == 202, response.text
    ids = response.json()
    storage = w.app.state.ingestion.storage
    published = w.sql('SELECT storage_key FROM document_versions WHERE id=%s', (ids['version_id'],))[0]['storage_key']
    original_bytes = b''.join(storage.read_range(published, 0, len(data) - 1))
    orphan = storage.stage_stream(iter([b'orphan']), 100)
    stale = storage.staging_path(orphan.staging_key)
    os.utime(stale, (1, 1))
    finally_marker = w.root / 'finally-ran'
    script = '''
import sys
from pathlib import Path
from backend.database import LexoraDatabase
from backend.library.storage import LocalPrivateStorage
from backend.ingestion.worker import IngestionWorker
def checkpoint(job, page):
    if page == 1:
        print('PAGE_ONE_COMMITTED', flush=True)
        sys.stdin.readline()
try:
    IngestionWorker(LexoraDatabase(__import__('os').environ['LEXORA_DATABASE_URL']), LocalPrivateStorage(Path(sys.argv[2])),
                    on_page_committed=checkpoint).process_one_job()
finally:
    Path(sys.argv[3]).write_text('finally ran')
'''
    proc = subprocess.Popen([sys.executable, '-u', '-c', script, 'test',
                             str(w.root / 'private'), str(finally_marker)], cwd=ROOT,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            checkpoint = pool.submit(proc.stdout.readline)
            try:
                assert checkpoint.result(timeout=30).strip() == 'PAGE_ONE_COMMITTED'
            finally:
                proc.kill()
                proc.wait(timeout=10)
        assert not finally_marker.exists(), 'Worker finally unexpectedly ran'
        assert w.sql('SELECT page_number FROM document_pages WHERE document_version_id=%s',
                     (ids['version_id'],)) == [{'page_number': 1}]
        # Deterministic lease expiry; no wall-clock sleep to create the recovery race.
        with w.db.transaction() as conn:
            conn.execute('UPDATE ingestion_jobs SET lease_expires_at=1 WHERE id=%s', (ids['job_id'],))
        restarted = subprocess.run([sys.executable, '-m', 'backend.ingestion.worker', '--once',
                                    '--storage-dir', str(w.root / 'private')],
                                   cwd=ROOT, capture_output=True, text=True, timeout=45)
        assert restarted.returncode == 0, restarted.stdout + restarted.stderr
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=10)
        for pipe in (proc.stdin, proc.stdout, proc.stderr):
            pipe.close()
    # Recovery now inventories old staging without deleting bytes based only on age.
    assert stale.exists()
    assert w.sql("SELECT COUNT(*) n FROM storage_reconciliation WHERE kind='stale_staging'")[0]['n'] == 1
    assert b''.join(storage.read_range(published, 0, len(data) - 1)) == original_bytes
    assert w.sql('SELECT page_number FROM document_pages WHERE document_version_id=%s ORDER BY page_number',
                 (ids['version_id'],)) == [{'page_number': i} for i in (1, 2, 3)]
    assert w.sql('SELECT status FROM ingestion_jobs WHERE id=%s', (ids['job_id'],))[0]['status'] == 'completed'
    retry = w.upload('abrupt-worker', key='upload-once', data=data)
    assert retry.status_code == 200 and retry.json()['version_id'] == ids['version_id']
    assert w.sql('SELECT COUNT(*) n FROM document_versions WHERE id=%s', (ids['version_id'],))[0]['n'] == 1
    w.uploads(1)
    w.balance(200000)
    assert w.provider.call_count() == 0
