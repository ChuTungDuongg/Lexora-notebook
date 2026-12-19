"""Ledger state-machine, migration, concurrency and accounting regression tests."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier
from datetime import datetime, timezone
import psycopg
import uuid

import pytest
from pydantic import ValidationError

from lexora_web.ai.adapter import TokenLedgerAllowanceAdapter
from lexora_web.ai.policy import build_quota_summary_vi, next_billing_period_reset_ts, plan_spec
from lexora_web.ai.repository import LedgerError, TokenLedgerRepository
from lexora_web.ai.schemas import (AiOperationResponse, CreateAiOperationRequest, LedgerReconcileResponse,
                                   QuotaSummaryResponse, UsageHistoryResponse)
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase

NOW = int(datetime(2026, 12, 19, tzinfo=timezone.utc).timestamp())
NEXT = int(datetime(2027, 1, 1, tzinfo=timezone.utc).timestamp())
PERIOD = '2026-12'


@pytest.fixture
def ledger(tmp_path):
    settings = replace(WebSettings.from_env(), env='test', )
    db = LexoraDatabase(settings.database_url)
    db.seed_dev_fixtures()
    return TokenLedgerRepository(db, settings), db.get_user_by_id('usr_minh')


def reserve(repo, user, **kwargs):
    args = dict(idempotency_key=uuid.uuid4().hex, operation_type='qa', request_fingerprint='fp',
                model_id='lexora_ai', document_id='doc', document_version_id='ver', scope='document',
                estimated_tokens=100, now=NOW)
    args.update(kwargs)
    return repo.reserve_operation(user, **args)


def settle(repo, user, op, tokens, **kwargs):
    attempt = repo.mark_dispatched(user.id, op['id'], now=NOW)
    return repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'],
                                            event_id=uuid.uuid4().hex, reported_tokens=tokens, now=NOW, **kwargs)


def invariant(repo, user, period=PERIOD):
    result = repo.verify_ledger_invariants(user.id, period)
    LedgerReconcileResponse.model_validate(result)
    assert result['valid']
    return result['buckets']


@pytest.mark.parametrize('upgrade', [False, True])
def test_migration_preserves_day04(tmp_path, upgrade):
    from lexora_web.migrations import migrate
    path = WebSettings.from_env().database_url
    if upgrade:
        with psycopg.connect(path) as conn:
            conn.execute("INSERT INTO users VALUES('legacy','i','s','e','name','user','active','free',1,1,1)")
            conn.execute("INSERT INTO upload_usage VALUES('u','legacy','2026-12','op','v','committed',1)")
    migrate(path)
    migrate(path)
    db = LexoraDatabase(path)
    LexoraDatabase(path)
    with db.transaction() as conn:
        assert conn.info.transaction_status == psycopg.pq.TransactionStatus.INTRANS
        names = {r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()")}
        assert {'ai_operations', 'ai_attempts', 'ai_usage_events', 'token_buckets', 'token_ledger_entries',
                'free_translation_subsidies', 'user_plan_states', 'subsidy_budget_caps'} <= names
        if upgrade:
            assert conn.execute('SELECT owner_id FROM upload_usage').fetchone()[0] == 'legacy'


@pytest.mark.parametrize('plan,limits', [
    ('free', (200_000, 0, 0)), ('plus', (800_000, 0, 0)),
    ('pro', (2_000_000, 100_000, 0)), ('ultra', (10_000_000, 400_000, 100_000)),
])
def test_plan_buckets(ledger, plan, limits):
    repo, user = ledger
    repo.set_plan_state(user.id, plan)
    summary = repo.get_quota_summary(user, NOW)
    QuotaSummaryResponse.model_validate(summary)
    assert tuple(summary['buckets'][b]['granted_tokens'] for b in ('total', 'pro', 'ultra')) == limits
    assert summary['can_use_ai'] and summary['can_upload_new_pdf']
    assert summary['is_sample_data'] is False
    invariant(repo, user)


@pytest.mark.parametrize('actual,charge,refund', [(0, 0, 100), (40, 40, 60), (100, 100, 0), (150, 150, 0)])
def test_settlement_and_idempotency(ledger, actual, charge, refund):
    repo, user = ledger
    op, _ = reserve(repo, user)
    attempt = repo.mark_dispatched(user.id, op['id'])
    args = dict(event_id='final', reported_tokens=actual, now=NOW)
    result = repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'], **args)
    assert (result['plan_charged_tokens'], result['released_tokens']) == (charge, refund)
    assert repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'], **args) == result
    args['event_id'] = 'late'
    args['reported_tokens'] = 999
    assert repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'], **args) == result
    assert invariant(repo, user)['total']['settled_tokens'] == charge
    AiOperationResponse.model_validate(result)


def test_release_and_dispatch_claim(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user)
    released = repo.release_operation(user.id, op['id'])
    assert released['released_tokens'] == 100
    assert repo.release_operation(user.id, op['id']) == released
    with pytest.raises(LedgerError, match='được nhận'):
        repo.mark_dispatched(user.id, op['id'])
    op, _ = reserve(repo, user)
    repo.mark_dispatched(user.id, op['id'])
    with pytest.raises(LedgerError) as exc:
        repo.mark_dispatched(user.id, op['id'])
    assert exc.value.code == 'DISPATCH_ALREADY_CLAIMED'
    repo.release_operation(user.id, op['id'], allow_from_dispatched_zero_usage=True)
    assert invariant(repo, user)['total']['held_tokens'] == 0


@pytest.mark.parametrize('plan,model,bucket', [
    ('pro', 'Lexora AI Pro', 'pro'), ('ultra', 'Lexora AI Ultra', 'ultra'),
])
def test_sub_bucket_charges_total_once(ledger, plan, model, bucket):
    repo, user = ledger
    repo.set_plan_state(user.id, plan)
    op, _ = reserve(repo, user, model_id=model)
    settle(repo, user, op, 70)
    buckets = invariant(repo, user)
    assert buckets['total']['settled_tokens'] == buckets[bucket]['settled_tokens'] == 70
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, model_id=model, estimated_tokens=plan_spec(plan).__getattribute__(bucket))
    assert exc.value.code == 'MODEL_QUOTA_EXCEEDED'


@pytest.mark.parametrize('model,code', [('lexora_ai_pro', 'MODEL_NOT_IN_PLAN'),
                                       ('lexora_ai_ultra', 'MODEL_NOT_IN_PLAN'),
                                       ('vinai_offline', 'OFFLINE_MODEL_LOCAL_ONLY')])
def test_model_permissions(ledger, model, code):
    repo, user = ledger
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, model_id=model)
    assert exc.value.code == code


def test_free_subsidy_c11_and_c19(ledger):
    repo, user = ledger
    repo.set_subsidy_cap(PERIOD, 39_999)
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, operation_type='translate', estimated_tokens=240_000)
    assert exc.value.code == 'SUBSIDY_CAP_REACHED'
    assert repo.list_operations(user.id)['total'] == 0
    repo.set_subsidy_cap(PERIOD, 40_000)
    op, _ = reserve(repo, user, operation_type='translate', estimated_tokens=240_000)
    result = settle(repo, user, op, 240_000)
    assert result['plan_charged_tokens'] == 200_000 and result['subsidized_tokens'] == 40_000
    summary = repo.get_quota_summary(user, NOW)
    assert summary['status_summary_vi'] == (
        'Đã dùng 200.000/200.000 token. Lexora đã hỗ trợ 40.000 token. Còn 0 token trong kỳ này.')
    assert not summary['can_use_ai'] and not summary['can_upload_new_pdf']
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, operation_type='translate', document_id='other')
    assert exc.value.code == 'TOKEN_QUOTA_EXCEEDED'
    assert invariant(repo, user)['total']['subsidized_tokens'] == 40_000


def test_first_translation_single_use_and_serialization(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user, operation_type='translate', estimated_tokens=10)
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, operation_type='translate', document_id='other', estimated_tokens=199_990)
    assert exc.value.code == 'FREE_SUBSIDY_BUSY'
    repo.release_operation(user.id, op['id'])
    second, _ = reserve(repo, user, operation_type='translate', estimated_tokens=10)
    assert second['subsidy_eligible'] == 0
    repo.release_operation(user.id, second['id'])
    # A new version of the same document cannot receive another subsidy next month.
    op, _ = reserve(repo, user, operation_type='translate', document_version_id='new-ver', now=NEXT)
    assert op['subsidy_eligible'] == 0
    invariant(repo, user)


def test_admitted_subsidy_completes_after_underestimate(ledger):
    repo, user = ledger
    repo.set_subsidy_cap(PERIOD, 0)
    op, _ = reserve(repo, user, operation_type='translate', estimated_tokens=10)
    result = settle(repo, user, op, 240_000)
    assert result['subsidized_tokens'] == 40_000
    invariant(repo, user)


def test_normal_overrun_never_creates_debt(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user, estimated_tokens=200_000)
    result = settle(repo, user, op, 240_000)
    assert result['actual_tokens'] == result['plan_charged_tokens'] == 200_000
    assert result['subsidized_tokens'] == 0
    invariant(repo, user)


def test_cumulative_events_unknown_and_cancel_partial(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user)
    attempt = repo.mark_dispatched(user.id, op['id'])
    repo.mark_unknown(user.id, op['id'], attempt['id'], 'DISCONNECT', 'lost',
                      partial_event_id='partial', partial_tokens=10)
    assert invariant(repo, user)['total']['held_tokens'] == 100
    with pytest.raises(LedgerError):
        repo.release_operation(user.id, op['id'], allow_from_dispatched_zero_usage=True)
    for i, tokens in enumerate([20, 15, 30]):
        repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'], event_id=f'c{i}',
                                          reported_tokens=tokens, is_cumulative=True, is_final=False)
    result = repo.cancel_operation(user.id, op['id'])
    assert result['actual_tokens'] == 40 and result['released_tokens'] == 60
    assert result['termination_reason'] == 'cancelled_partial'
    assert repo.cancel_operation(user.id, op['id']) == result
    invariant(repo, user)


def test_cancel_zero_usage_keeps_hold(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user)
    repo.mark_dispatched(user.id, op['id'])
    result = repo.cancel_operation(user.id, op['id'], NOW)
    assert result['status'] == 'unknown' and result['cancel_requested_at'] == NOW
    assert invariant(repo, user)['total']['held_tokens'] == 100
    op, _ = reserve(repo, user)
    assert repo.cancel_operation(user.id, op['id'])['status'] == 'released'
    invariant(repo, user)


def test_period_rollover_replay_and_fingerprint(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user, idempotency_key='key', estimated_tokens=200_000)
    attempt = repo.mark_dispatched(user.id, op['id'])
    replay, reused = reserve(repo, user, idempotency_key='key', now=NEXT)
    assert reused and replay['id'] == op['id']
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user, idempotency_key='key', request_fingerprint='different')
    assert exc.value.code == 'IDEMPOTENCY_CONFLICT'
    repo.get_quota_summary(user, NEXT)
    repo.record_usage_event_and_settle(user.id, op['id'], attempt['id'], event_id='late',
                                      reported_tokens=10, now=NEXT)
    assert invariant(repo, user)['total']['settled_tokens'] == 10
    assert invariant(repo, user, '2027-01')['total']['settled_tokens'] == 0
    assert next_billing_period_reset_ts(PERIOD) == NEXT


def test_upgrade_retains_all_counters(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user, operation_type='translate', estimated_tokens=240_000)
    settle(repo, user, op, 240_000)
    repo.set_plan_state(user.id, 'pro')
    op, _ = reserve(repo, user, estimated_tokens=100)
    row = repo.get_quota_summary(user, NOW)['buckets']['total']
    assert (row['granted_tokens'], row['settled_tokens'], row['held_tokens'], row['subsidized_tokens']) == (
        2_000_000, 200_000, 100, 40_000)
    repo.set_plan_state(user.id, 'free')
    assert repo.get_quota_summary(user, NOW)['buckets']['total'] == row
    invariant(repo, user)


@pytest.mark.parametrize('status,expires', [('suspended', None), ('expired', None), ('active', NOW)])
def test_inactive_plan_and_adapter(ledger, status, expires):
    repo, user = ledger
    repo.set_plan_state(user.id, 'free', status, expires)
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user)
    assert exc.value.code == 'PLAN_INACTIVE'
    adapter = TokenLedgerAllowanceAdapter(repo.db, repo.settings)
    assert adapter.has_available_tokens(user.id, user.plan_code, now=NOW) == (False, False)
    assert repo.get_quota_summary(user, NOW)['can_read_existing_pdfs'] is True


def test_adapter_and_upload_admission_share_transaction(ledger):
    repo, user = ledger
    adapter = TokenLedgerAllowanceAdapter(repo.db, repo.settings)
    with repo.db.transaction() as conn:
        assert adapter.has_available_tokens(user.id, 'free', conn=conn, now=NOW) == (True, False)
        repo.check_free_upload_and_subsidy_admission_in_tx(conn, user, PERIOD, NOW)
        conn.execute("INSERT INTO upload_usage VALUES('u',%s,'2026-12','o','v','committed',1)", (user.id,))
        assert repo.get_quota_summary(user, NOW, conn=conn)['upload_usage']['used_uploads'] == 1
    repo.set_bucket_grant_for_test(user.id, PERIOD, 'total', 10)
    other_repo = TokenLedgerRepository(LexoraDatabase(repo.db.database_url), repo.settings)
    assert other_repo.get_quota_summary(user, NOW)['available_tokens'] == 10
    op, _ = reserve(repo, user, estimated_tokens=10)
    with repo.db.transaction() as conn:
        assert adapter.has_available_tokens(user.id, 'free', conn=conn, now=NOW) == (False, False)
        with pytest.raises(LedgerError):
            repo.check_free_upload_and_subsidy_admission_in_tx(conn, user, PERIOD, NOW)
    invariant(repo, user)


def test_concurrent_reservation_and_single_dispatch(ledger):
    repo, user = ledger
    barrier = Barrier(2, timeout=10)
    def run(_):
        other = TokenLedgerRepository(LexoraDatabase(repo.db.database_url), repo.settings)
        barrier.wait()
        return reserve(other, user, idempotency_key='same')
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, range(2)))
    assert sorted(reused for _, reused in results) == [False, True]
    op = results[0][0]
    def dispatch(_):
        other = TokenLedgerRepository(LexoraDatabase(repo.db.database_url), repo.settings)
        try:
            return other.mark_dispatched(user.id, op['id'])['status']
        except LedgerError as exc:
            return exc.code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(dispatch, range(2))) == ['DISPATCH_ALREADY_CLAIMED', 'dispatched']
    assert invariant(repo, user)['total']['held_tokens'] == 100


def test_concurrency_cap_owner_isolation_and_history(ledger):
    repo, user = ledger
    repo.settings = replace(repo.settings, ai_max_concurrent_ops=1)
    op, _ = reserve(repo, user)
    with pytest.raises(LedgerError) as exc:
        reserve(repo, user)
    assert exc.value.code == 'CONCURRENCY_LIMIT_REACHED'
    assert repo.get_operation('other-user', op['id']) is None
    history = repo.list_operations(user.id, billing_period=PERIOD)
    UsageHistoryResponse.model_validate(history)
    assert history['total'] == 1 and history['operations'][0]['id'] == op['id']
    assert repo.list_operations(user.id, billing_period='2027-01')['total'] == 0


@pytest.mark.parametrize('field', ['used_tokens', 'subsidized_tokens', 'plan_code', 'owner_id', 'actual_tokens'])
def test_client_cannot_supply_accounting_fields(field):
    with pytest.raises(ValidationError):
        CreateAiOperationRequest.model_validate(dict(operation_type='qa', document_version_id='v', **{field: 1}))


def test_vietnamese_no_subsidy_and_transaction_guard(ledger):
    repo, user = ledger
    assert build_quota_summary_vi(200_000, 1_000, 0, 199_000) == (
        'Đã dùng 1.000/200.000 token. Còn 199.000 token trong kỳ này.')
    with psycopg.connect(repo.settings.database_url, autocommit=True) as conn:
        with pytest.raises(RuntimeError):
            repo.ensure_user_buckets_in_tx(conn, user, PERIOD, NOW)


def test_concurrent_distinct_keys_cannot_overspend(ledger):
    repo, user = ledger
    def run(_):
        other = TokenLedgerRepository(LexoraDatabase(repo.db.database_url), repo.settings)
        try:
            return reserve(other, user, estimated_tokens=150_000)[0]['status']
        except LedgerError as exc:
            return exc.code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(run, range(2))) == ['TOKEN_QUOTA_EXCEEDED', 'held']
    assert invariant(repo, user)['total']['held_tokens'] == 150_000


def test_cap_reservations_are_global_and_rollback_is_complete(ledger):
    repo, user = ledger
    repo.set_subsidy_cap(PERIOD, 50_000)
    op, _ = reserve(repo, user, operation_type='translate', estimated_tokens=240_000)
    other = repo.db.get_user_by_id('usr_linh')
    repo.set_plan_state(other.id, 'free')
    with pytest.raises(LedgerError) as exc:
        reserve(repo, other, operation_type='translate', estimated_tokens=220_000)
    assert exc.value.code == 'SUBSIDY_CAP_REACHED'
    assert repo.list_operations(other.id)['total'] == 0
    repo.release_operation(user.id, op['id'])
    other_op, _ = reserve(repo, other, operation_type='translate', estimated_tokens=220_000)
    assert other_op['subsidy_eligible'] == 1
    invariant(repo, user)
    invariant(repo, other)


def test_reconciliation_detects_corruption(ledger):
    repo, user = ledger
    op, _ = reserve(repo, user)
    settle(repo, user, op, 70)
    with repo.db.transaction() as conn:
        conn.execute("UPDATE token_buckets SET settled_tokens=71 WHERE user_id=%s AND bucket='total'", (user.id,))
    with pytest.raises(AssertionError):
        repo.verify_ledger_invariants(user.id, PERIOD)


def test_settings_env(monkeypatch):
    monkeypatch.setenv('LEXORA_FREE_SUBSIDY_BUDGET_CAP', '0')
    monkeypatch.setenv('LEXORA_AI_MAX_CONCURRENT_OPS', '3')
    monkeypatch.setenv('LEXORA_AI_DEFAULT_QA_HOLD', '42')
    monkeypatch.setenv('LEXORA_AI_DEFAULT_TRANSLATE_HOLD', '900')
    settings = WebSettings.from_env()
    assert (settings.free_subsidy_budget_cap, settings.ai_max_concurrent_ops,
            settings.ai_default_qa_hold, settings.ai_default_translate_hold) == (0, 3, 42, 900)


def test_router_auth_csrf_and_gateway_delegation(ledger, monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    from lexora_web.app import create_web_app
    from lexora_web.ai.router import ai_router
    from lexora_web.security import SESSION_COOKIE_NAME
    repo, user = ledger
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR', str(tmp_path / 'storage'))
    app = create_web_app(replace(repo.settings, cookie_secure=False), seed_dev_data=True)
    app.include_router(ai_router)
    calls = []
    class Gateway:
        def create_and_dispatch(self, caller, **kwargs):
            calls.append((caller, kwargs))
            return {'id': 'delegated'}, False
    app.state.ai_gateway = Gateway()
    with TestClient(app) as client:
        assert client.get('/api/user/quota').status_code == 401
        sid = uuid.uuid4().hex
        app.state.db.create_session(sid, user, 'csrf', 3600)
        client.cookies.set(SESSION_COOKIE_NAME, sid)
        body = dict(operation_type='qa', document_version_id='v', prompt='question')
        assert client.post('/api/ai/operations', json=body,
                           headers={'Idempotency-Key': 'k'}).status_code == 403
        headers = {'Idempotency-Key': 'k', 'X-CSRF-Token': 'csrf'}
        assert client.post('/api/ai/operations', json={**body, 'owner_id': 'bad'}, headers=headers).status_code == 422
        result = client.post('/api/ai/operations', json=body, headers=headers)
        assert result.status_code == 200 and result.json() == {'id': 'delegated', 'reused': False}
        assert calls[0][0].id == user.id and calls[0][1]['prompt'] == 'question'
        assert client.get('/api/ai/operations/missing').status_code == 404
        quota = client.get('/api/user/quota')
        assert quota.status_code == 200 and quota.json()['is_sample_data'] is False
        staff = app.state.db.get_user_by_id('usr_linh')
        app.state.db.create_session('staffsid', staff, 'csrf', 3600)
        client.cookies.set(SESSION_COOKIE_NAME, 'staffsid')
        assert client.get('/api/ai/operations/missing').status_code == 403
    with repo.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='ai.authorize' AND decision='deny'").fetchone()[0] >= 2

@pytest.mark.parametrize("kind", ["subsidy", "pro"])
def test_competing_budget_reservations(ledger, kind):
    repo, first = ledger
    second = repo.db.get_user_by_id("usr_linh") if kind == "subsidy" else first
    if kind == "subsidy":
        repo.set_subsidy_cap(PERIOD, 50_000)
        repo.set_plan_state(second.id, "free")
        options = {"operation_type": "translate", "estimated_tokens": 240_000}
    else:
        repo.set_plan_state(first.id, "pro")
        options = {"model_id": "lexora_ai_pro", "estimated_tokens": 80_000}
    barrier = Barrier(2, timeout=10)

    def compete(owner):
        other = TokenLedgerRepository(LexoraDatabase(repo.db.database_url), repo.settings)
        barrier.wait()
        try:
            return reserve(other, owner, **options)[0]["status"]
        except LedgerError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(compete, (first, second)))
    assert results == ["SUBSIDY_CAP_REACHED" if kind == "subsidy" else "MODEL_QUOTA_EXCEEDED", "held"]
    with repo.db.connect() as conn:
        assert conn.execute("SELECT count(*) FROM ai_operations").fetchone()[0] == 1
        if kind == "subsidy":
            assert conn.execute("SELECT sum(reserved_cap_tokens) FROM free_translation_subsidies").fetchone()[0] == 40000
        else:
            for bucket in ("total", "pro"):
                assert invariant(repo, first)[bucket]["held_tokens"] == 80000
