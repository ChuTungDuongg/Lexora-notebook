"""Independent Day 06 acceptance: real PDF extraction/PostgreSQL/HTTP; explicit mock transport.

No paid provider is called. Controlled usage and output are fixture measurements,
and the job remains labelled simulated throughout these tests.
"""
from __future__ import annotations

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime
from threading import Barrier
from types import SimpleNamespace

import pymupdf
import pytest
from fastapi.testclient import TestClient

from lexora_web.admin_ops.service import AdminOpsService
from lexora_web.ai.repository import TokenLedgerRepository
from lexora_web.ai.service import AiGatewayService
from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.ingestion.worker import IngestionWorker
from lexora_web.translation.provider import BatchResult, LunaBatchProvider
from lexora_web.translation.worker import TranslationWorker


def make_pdf(marker='A', pages=3):
    with pymupdf.open() as pdf:
        for number in range(pages):
            page = pdf.new_page()
            page.insert_text((72, 72), 'Do not exceed 20 mg.')
            page.insert_text((72, 120), f'{marker} page {number + 1}. Recall is 90%.')
        return pdf.tobytes()


def login(client):
    response = client.post('/api/auth/dev-idp/login', json={'email': 'minh.nguyen@lexora.local'})
    assert response.status_code == 200
    response = client.get(response.json()['redirect_url'], follow_redirects=False)
    for _ in range(6):
        assert response.status_code == 302
        if response.headers['location'] == '/app':
            break
        response = client.get(response.headers['location'], follow_redirects=False)
    response = client.get('/api/auth/me')
    assert response.status_code == 200
    return response.json()['csrf_token']


@pytest.fixture
def w(tmp_path, monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR', str(tmp_path / 'private'))
    settings = replace(WebSettings.from_env(), env='test', auth_mode='dev_idp', cookie_secure=False,
                        session_secret='acceptance-only', ai_provider_mode='mock')
    app = create_web_app(settings, seed_dev_data=True)
    with TestClient(app) as client:
        yield SimpleNamespace(app=app, db=app.state.db, settings=settings, client=client, csrf=login(client),
                              repo=TokenLedgerRepository(app.state.db, settings))


def upload(w, data=None, *, key=None, auto=False, confirmed=True, **fields):
    return w.client.post('/api/notebooks/nb_minh_science/documents',
        headers={'X-CSRF-Token': w.csrf, 'Idempotency-Key': key or uuid.uuid4().hex},
        data={'title': 'Day06 acceptance', 'auto_translate': str(auto).lower(),
              'translation_confirmed': str(confirmed).lower(), **fields},
        files={'file': ('acceptance.pdf', data or make_pdf(), 'application/pdf')})


def ingest(w):
    return IngestionWorker(w.db, w.app.state.library.storage).process_one_job()


def create(w, version_id, *, key=None, **options):
    return w.client.post(f'/api/document-versions/{version_id}/translation',
        headers={'X-CSRF-Token': w.csrf, 'Idempotency-Key': key or uuid.uuid4().hex},
        json={'confirmed': True, **options})


def read(w, version):
    response = w.client.get(f'/api/document-versions/{version}/translation')
    assert response.status_code == 200, response.text
    return response.json()


def sql(w, statement, args=()):
    with w.db.connect() as conn:
        return [dict(row) for row in conn.execute(statement, args)]


class FixtureProvider:
    def __init__(self, *, missing=False, unknown=False):
        self.calls = []
        self.missing, self.unknown = missing, unknown

    def translate(self, job, batch, blocks):
        self.calls.append((batch['id'], [block['id'] for block in blocks]))
        if self.unknown:
            return BatchResult('unknown_disconnect', reported_tokens=5, is_simulated=True,
                               error_code='FIXTURE_ACK_LOST')
        output = {block['id']: '[Fixture mô phỏng] ' + block['text'] for block in blocks}
        if self.missing:
            output.pop(next(iter(output)))
        return BatchResult('completed', output, input_tokens=10, output_tokens=27,
                           reported_tokens=37, is_simulated=True)


def worker(w, provider):
    # New database/repository objects prove work does not rely on request RAM callbacks.
    db = LexoraDatabase(w.settings.database_url)
    return TranslationWorker(db, w.settings, AiGatewayService(db, w.settings), provider=provider)


def test_auto_intent_survives_closed_client_and_batch_restart_without_duplicate_charges(w):
    response = upload(w, auto=True)
    assert response.status_code == 202, response.text
    version = response.json()['version_id']
    intent = sql(w, 'SELECT * FROM translation_jobs WHERE document_version_id=%s', (version,))[0]
    assert intent['status'] == 'waiting_ingestion'
    assert sql(w, 'SELECT COUNT(*) n FROM ai_operations')[0]['n'] == 1
    assert sql(w, 'SELECT COUNT(*) n FROM ai_attempts')[0]['n'] == 0
    # Simulate the upload tab closing before extraction by removing its cookie/session client.
    w.client.cookies.clear()
    assert ingest(w)['outcome'] == 'completed'
    provider = FixtureProvider()
    checkpoint = worker(w, provider).process_one_job(max_batches=1)
    assert checkpoint['completed_batches'] == 1 and checkpoint['status'] == 'queued'
    assert len(provider.calls) == 1
    final = worker(w, provider).process_one_job()
    assert final['status'] == 'completed' and final['completed_batches'] == final['total_batches'] == 3
    assert len(provider.calls) == 3 and len({batch for batch, _ in provider.calls}) == 3
    w.csrf = login(w.client)
    saved = read(w, version)
    assert {block['page_number'] for block in saved['blocks']} == {1, 2, 3}
    assert all(block['bbox'] and block['is_simulated'] for block in saved['blocks'])
    assert saved['job']['operation_id'] == intent['operation_id']
    before = sql(w, 'SELECT * FROM token_buckets')
    for _ in range(3):
        assert read(w, version) == saved
    assert worker(w, provider).process_one_job() is None
    assert sql(w, 'SELECT * FROM token_buckets') == before
    op = sql(w, 'SELECT * FROM ai_operations')[0]
    assert op['actual_tokens'] == op['plan_charged_tokens'] == 111
    assert sql(w, "SELECT COUNT(*) n FROM token_ledger_entries WHERE bucket='total' AND entry_type='settle_plan'")[0]['n'] == 1


def test_upload_only_zero_ai_mode_conflict_and_new_key_reuses_original(w):
    data, key = make_pdf(), 'upload-mode-safety'
    first = upload(w, data, key=key)
    assert first.status_code == 202
    assert ingest(w)['outcome'] == 'completed'
    assert sql(w, 'SELECT COUNT(*) n FROM ai_operations')[0]['n'] == 0
    changed = upload(w, data, key=key, auto=True)
    assert changed.status_code == 409 and changed.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
    again = upload(w, data, key='intentional-translate', auto=True)
    assert again.status_code == 200 and again.json()['reused'] is True
    assert again.json()['version_id'] == first.json()['version_id']
    assert sql(w, 'SELECT COUNT(*) n FROM upload_usage')[0]['n'] == 1
    assert sql(w, 'SELECT COUNT(*) n FROM translation_jobs')[0]['n'] == 1
    same = upload(w, data, key='intentional-translate', auto=True)
    assert same.status_code == 200
    assert sql(w, 'SELECT COUNT(*) n FROM ai_operations')[0]['n'] == 1


def test_configuration_conflict_consent_and_disallowed_model_preserve_original(w):
    response = upload(w)
    assert response.status_code == 202
    ingest(w)
    version = response.json()['version_id']
    consent = create(w, version, confirmed=False)
    assert consent.status_code == 422 and consent.json()['detail']['code'] == 'TRANSLATION_CONSENT_REQUIRED'
    forbidden = create(w, version, model='lexora_ai_pro')
    assert forbidden.status_code == 403 and forbidden.json()['detail']['code'] == 'MODEL_NOT_ALLOWED'
    accepted = create(w, version, key='scope-stable', scope='page', page_number=1)
    assert accepted.status_code == 202
    conflict = create(w, version, key='scope-stable', scope='page', page_number=2)
    assert conflict.status_code == 409 and conflict.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
    assert w.client.get(f'/api/document-versions/{version}/content').status_code == 200


def test_reused_scope_new_key_is_still_bound_to_its_accepted_configuration(w):
    response = upload(w)
    version = response.json()['version_id']
    ingest(w)
    first = create(w, version, key='primary-job-key')
    assert first.status_code == 202
    alias = create(w, version, key='second-tab-key')
    assert alias.status_code == 202 and alias.json()['id'] == first.json()['id']
    assert alias.json()['reused'] is True
    changed = create(w, version, key='second-tab-key', scope='page', page_number=2)
    assert changed.status_code == 409 and changed.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
    assert sql(w, 'SELECT COUNT(*) n FROM translation_jobs')[0]['n'] == 1


def test_last_balance_admission_serialized_across_two_tabs(w):
    world = w
    world.repo.set_plan_state('usr_minh', 'plus')
    versions = []
    for marker in ('X', 'Y'):
        response = upload(w, make_pdf(marker))
        assert response.status_code == 202
        versions.append(response.json()['version_id'])
        assert ingest(w)['outcome'] == 'completed'
    estimate = w.client.get(f'/api/document-versions/{versions[0]}/translation-estimate').json()['estimated_tokens']
    period = datetime.now(UTC).strftime('%Y-%m')
    world.repo.set_bucket_grant_for_test('usr_minh', period, 'total', estimate)
    with TestClient(create_web_app(w.settings)) as second:
        second_csrf = login(second)
        barrier = Barrier(2, timeout=10)
        def action(index):
            barrier.wait()
            client, csrf = (w.client, w.csrf) if index == 0 else (second, second_csrf)
            return client.post(f'/api/document-versions/{versions[index]}/translation',
                headers={'X-CSRF-Token': csrf, 'Idempotency-Key': f'last-balance-{index}'}, json={'confirmed': True})
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(action, range(2)))
    assert sorted(result.status_code for result in results) == [202, 429], [r.text for r in results]
    assert sql(w, 'SELECT COUNT(*) n FROM ai_operations')[0]['n'] == 1
    bucket = sql(w, "SELECT * FROM token_buckets WHERE bucket='total'")[0]
    assert bucket['held_tokens'] == estimate and bucket['settled_tokens'] == 0
    assert bucket['granted_tokens'] - bucket['held_tokens'] == 0


def test_page_and_selection_scopes_preserve_duplicate_text_ids_and_bbox(w):
    response = upload(w)
    ingest(w)
    version = response.json()['version_id']
    source = sql(w, 'SELECT id,page_number,text,normalized_bbox_json FROM document_blocks WHERE document_version_id=%s '
                 'ORDER BY page_number,block_index', (version,))
    repeats = [block for block in source if block['text'].strip() == 'Do not exceed 20 mg.']
    assert len(repeats) == 3 and len({block['id'] for block in repeats}) == 3
    provider = FixtureProvider()
    first = create(w, version, scope='page', page_number=2)
    assert first.status_code == 202
    worker(w, provider).process_one_job()
    assert all(block['page_number'] == 2 for block in read(w, version)['blocks'])
    first_id = repeats[0]['id']
    second = create(w, version, scope='selection', block_ids=[first_id])
    assert second.status_code == 202
    worker(w, provider).process_one_job()
    merged = read(w, version)
    assert {block['page_number'] for block in merged['blocks']} == {1, 2}
    block = next(block for block in merged['blocks'] if block['block_id'] == first_id)
    assert block['bbox'] == json.loads(repeats[0]['normalized_bbox_json'])
    assert provider.calls[-1][1] == [item['source_sentence_id'] for item in block['sentences']]
    assert all(item['block_id'] == first_id for item in block['sentences'])
    assert len(provider.calls) == 2
    invalid = create(w, version, scope='selection', block_ids=['other-version-block'])
    assert invalid.status_code == 403 and invalid.json()['detail']['code'] == 'BLOCK_ACCESS_DENIED'


def test_missing_id_result_never_published_and_original_still_readable(w):
    response = upload(w, auto=True)
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider(missing=True)
    failed = worker(w, provider).process_one_job()
    assert failed['status'] == 'failed' and failed['error_code'] == 'TRANSLATION_BLOCK_IDS_INVALID'
    assert read(w, version)['blocks'] == []
    assert w.client.get(f'/api/document-versions/{version}/content').status_code == 200
    op = sql(w, 'SELECT * FROM ai_operations')[0]
    assert op['plan_charged_tokens'] == 37 and op['status'] == 'settled'
    assert len(provider.calls) == 1


def test_unknown_blocks_resend_and_late_usage_reconciles_once(w):
    response = upload(w, auto=True)
    version = response.json()['version_id']
    ingest(w)
    lost = FixtureProvider(unknown=True)
    unknown = worker(w, lost).process_one_job()
    assert unknown['status'] == 'unknown' and unknown['completed_batches'] == 0
    assert worker(w, lost).process_one_job() is None and len(lost.calls) == 1
    assert sql(w, 'SELECT * FROM ai_operations')[0]['status'] == 'unknown'
    ids = lost.calls[0][1]
    acknowledged = {key: '[Fixture mô phỏng đối soát] ' + key for key in ids}
    reconciler = worker(w, FixtureProvider())
    reconciler.reconcile_batch(unknown['id'], 1, event_id='trusted-late-usage',
                               input_tokens=10, output_tokens=27, translations=acknowledged)
    before = sql(w, 'SELECT * FROM ai_usage_events')
    reconciler.reconcile_batch(unknown['id'], 1, event_id='trusted-late-usage',
                               input_tokens=10, output_tokens=27, translations=acknowledged)
    assert sql(w, 'SELECT * FROM ai_usage_events') == before
    provider = FixtureProvider()
    final = worker(w, provider).process_one_job()
    assert final['status'] == 'completed' and final['completed_batches'] == 3
    assert len(provider.calls) == 2
    op = sql(w, 'SELECT * FROM ai_operations')[0]
    assert op['actual_tokens'] == op['plan_charged_tokens'] == 111
    assert sum(row['delta_tokens'] for row in sql(w, 'SELECT * FROM ai_usage_events')) == 111
    assert len(read(w, version)['blocks']) == 6


def test_pause_resume_cancel_preserves_checkpoints_and_settles_once(w):
    response = upload(w, auto=True)
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider()
    checkpoint = worker(w, provider).process_one_job(max_batches=1)
    headers = {'X-CSRF-Token': w.csrf}
    paused = w.client.post(f"/api/translation-jobs/{checkpoint['id']}/pause", headers=headers)
    assert paused.status_code == 200 and paused.json()['status'] == 'paused'
    assert worker(w, provider).process_one_job() is None
    resumed = w.client.post(f"/api/translation-jobs/{checkpoint['id']}/resume", headers=headers)
    assert resumed.status_code == 200
    worker(w, provider).process_one_job(max_batches=1)
    cancelled = w.client.post(f"/api/translation-jobs/{checkpoint['id']}/cancel", headers=headers)
    assert cancelled.status_code == 200
    worker(w, provider).process_one_job()
    saved = read(w, version)
    assert saved['job']['status'] == 'cancelled' and saved['job']['completed_batches'] == 2
    assert len(provider.calls) == 2
    op = sql(w, 'SELECT * FROM ai_operations')[0]
    assert op['plan_charged_tokens'] == 74 and op['status'] == 'settled'


def test_access_revoked_between_batches_blocks_further_send_and_read(w):
    response = upload(w, auto=True)
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider()
    worker(w, provider).process_one_job(max_batches=1)
    with w.db.transaction() as conn:
        conn.execute("UPDATE users SET status='suspended' WHERE id='usr_minh'")
    stopped = worker(w, provider).process_one_job()
    assert stopped['status'] == 'failed' and stopped['error_code'] == 'ACCESS_REVOKED'
    assert len(provider.calls) == 1
    assert w.client.get(f'/api/document-versions/{version}/translation').status_code == 403
    op = sql(w, 'SELECT * FROM ai_operations')[0]
    assert op['plan_charged_tokens'] == 37 and op['status'] == 'settled'


def test_partial_then_full_translates_only_missing_blocks_and_preserves_corrections(w):
    response = upload(w)
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider()
    page = create(w, version, scope='page', page_number=2)
    assert page.status_code == 202
    worker(w, provider).process_one_job()
    old = read(w, version)['blocks']
    correction = 'User correction: Không vượt quá 20 mg.'
    with w.db.transaction() as conn:
        conn.execute('UPDATE translated_blocks SET target_text=%s,edited_at=123 WHERE block_id=%s',
                     (correction, old[0]['block_id']))
    full = create(w, version)
    assert full.status_code == 202, full.text
    worker(w, provider).process_one_job()
    saved = read(w, version)
    assert saved['job']['status'] == 'completed'
    assert {block['page_number'] for block in saved['blocks']} == {1, 2, 3}
    assert next(block for block in saved['blocks'] if block['block_id'] == old[0]['block_id'])['target_text'] == correction
    # One page plus only the two missing pages; no resend of the already translated page.
    assert len(provider.calls) == 3
    original_ids = {block['block_id'] for block in old}
    assert all(not original_ids.intersection(ids) for _, ids in provider.calls[1:])
    assert sum(op['plan_charged_tokens'] for op in sql(w, 'SELECT * FROM ai_operations')) == 111


def test_scan_pages_are_explicit_and_not_claimed_translated(w):
    with pymupdf.open() as pdf:
        for number in (1, 2):
            pdf.new_page().insert_text((72, 72), f'Text page {number}: do not exceed 20 mg.')
        scan = pdf.new_page()
        image = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 64, 64), False)
        image.clear_with(150)
        scan.insert_image(pymupdf.Rect(50, 50, 300, 300), pixmap=image)
        data = pdf.tobytes()
    response = upload(w, data, auto=True)
    assert response.status_code == 202, response.text
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider()
    final = worker(w, provider).process_one_job()
    assert final['status'] == 'partial' and final['completed_batches'] == final['total_batches'] == 2
    saved = read(w, version)
    assert saved['needs_ocr_pages'] == [3]
    assert {block['page_number'] for block in saved['blocks']} == {1, 2}
    assert len(provider.calls) == 2


def test_luna_missing_credential_and_budget_fail_before_dispatch(w, monkeypatch):
    response = upload(w)
    version = response.json()['version_id']
    ingest(w)
    settings = replace(w.settings, ai_provider_mode='luna', ai_luna_model_id='fixture-luna',
                       ai_luna_model_verified=True, ai_online_budget_tokens=100_000)
    monkeypatch.delenv('LEXORA_SERVER_LUNA_API_KEY', raising=False)
    app = create_web_app(settings, seed_dev_data=True)
    with TestClient(app) as client:
        csrf = login(client)
        preflight = client.get(f'/api/document-versions/{version}/translation-estimate').json()
        assert preflight['available'] is False and preflight['unavailable_reason'] == 'PROVIDER_CREDENTIAL_MISSING'
        denied = client.post(f'/api/document-versions/{version}/translation',
            headers={'X-CSRF-Token': csrf, 'Idempotency-Key': 'missing-credential'}, json={'confirmed': True})
        assert denied.status_code == 503 and denied.json()['detail']['code'] == 'PROVIDER_CREDENTIAL_MISSING'
        assert client.get(f'/api/document-versions/{version}/content').status_code == 200
    monkeypatch.setenv('LEXORA_SERVER_LUNA_API_KEY', 'FAKE-TRANSPORT-ONLY-NOT-A-CREDENTIAL')
    app = create_web_app(replace(settings, ai_online_budget_tokens=0))
    with TestClient(app) as client:
        csrf = login(client)
        denied = client.post(f'/api/document-versions/{version}/translation',
            headers={'X-CSRF-Token': csrf, 'Idempotency-Key': 'missing-budget'}, json={'confirmed': True})
        assert denied.status_code == 503 and denied.json()['detail']['code'] == 'PROVIDER_BUDGET_REQUIRED'
    assert sql(w, 'SELECT COUNT(*) n FROM ai_operations')[0]['n'] == 0
    assert sql(w, 'SELECT COUNT(*) n FROM ai_attempts')[0]['n'] == 0


def test_provider_model_change_after_consent_is_blocked_before_new_batch(w):
    response = upload(w, auto=True)
    version = response.json()['version_id']
    ingest(w)
    provider = FixtureProvider()
    worker(w, provider).process_one_job(max_batches=1)
    changed = replace(w.settings, ai_luna_model_id='unconsented-model')
    result = TranslationWorker(w.db, changed, AiGatewayService(w.db, changed), provider=provider).process_one_job()
    assert result['status'] == 'failed' and result['error_code'] == 'PROVIDER_CONFIGURATION_CHANGED'
    assert len(provider.calls) == 1
    assert len(read(w, version)['blocks']) == 2
    assert sql(w, 'SELECT * FROM ai_operations')[0]['plan_charged_tokens'] == 37


def test_disabling_server_key_between_batches_blocks_new_transport_but_preserves_usage(w, monkeypatch):
    response = upload(w)
    version = response.json()['version_id']
    ingest(w)
    monkeypatch.setenv('LEXORA_SERVER_LUNA_API_KEY', 'FAKE-TRANSPORT-ONLY-NOT-A-CREDENTIAL')
    settings = replace(w.settings, ai_provider_mode='luna', ai_luna_model_id='fixture-luna',
                       ai_luna_model_verified=True, ai_online_budget_tokens=100_000)
    app = create_web_app(settings, seed_dev_data=True)
    calls = []
    def transport(key, body, batch_id):
        request = json.loads(body)
        calls.append(batch_id)
        blocks = json.loads(request['input'])['blocks']
        translated = {block['id']: '[Transport fixture] ' + block['text'] for block in blocks}
        return 200, json.dumps({'status': 'completed', 'model': 'fixture-luna',
            'usage': {'input_tokens': 10, 'output_tokens': 27, 'total_tokens': 37},
            'output': [{'type': 'message', 'content': [{'type': 'output_text',
                'text': json.dumps({'translations': translated})}]}]}).encode()
    adapter = LunaBatchProvider(w.db, settings, transport=transport)
    with TestClient(app) as client:
        csrf = login(client)
        accepted = client.post(f'/api/document-versions/{version}/translation',
            headers={'X-CSRF-Token': csrf, 'Idempotency-Key': 'real-adapter-fixture'}, json={'confirmed': True, 'estimate_id': client.get(f'/api/document-versions/{version}/translation-estimate').json()['estimate_id']})
        assert accepted.status_code == 202, accepted.text
        engine = TranslationWorker(w.db, settings, app.state.ai_gateway, provider=adapter)
        first = engine.process_one_job(max_batches=1)
        assert first['completed_batches'] == 1 and len(calls) == 1
        AdminOpsService(w.db, settings).configure_key('luna-primary', False, 'usr_an_admin')
        failed = engine.process_one_job()
        assert failed['status'] == 'failed' and failed['error_code'] == 'PROVIDER_KEY_DISABLED'
        assert len(calls) == 1
        op = sql(w, 'SELECT * FROM ai_operations')[0]
        assert op['plan_charged_tokens'] == op['provider_reported_tokens'] == 37
