"""Backend contract tests: admission, durable quotas, tenant isolation and fenced recovery."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
import hashlib
import os
from pathlib import Path
import psycopg
import time
from threading import Barrier
import uuid

import pymupdf
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.library.storage import LocalPrivateStorage, FileTooLargeError
from lexora_web.ingestion.accounting import UploadAccountingService, UploadQuotaError, current_billing_period
from lexora_web.ingestion.repository import IngestionRepository
from lexora_web.ingestion.service import IngestionService
from lexora_web.ingestion.validation import validate_staged_pdf, PdfValidationError, normalize_filename
from lexora_web.security import SESSION_COOKIE_NAME

NB = 'nb_minh_science'
TABLES = ('documents','document_versions','ingestion_jobs','document_pages','document_blocks','upload_operations','notebook_content_dedup','upload_usage')


def pdf_bytes(count=1, text='Backend contract', password=False):
    with pymupdf.open() as doc:
        for i in range(count):
            page = doc.new_page()
            if text:
                page.insert_text((72,72),f'{text} page {i+1}')
        options = dict(encryption=pymupdf.PDF_ENCRYPT_AES_256,user_pw='secret',owner_pw='owner') if password else {}
        return doc.tobytes(**options)


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR',str(tmp_path/'private'))
    settings = replace(WebSettings.from_env(),env='test',cookie_secure=False)
    return create_web_app(settings, seed_dev_data=True)


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        yield client


def login(client, uid='usr_minh'):
    db = client.app.state.db
    sid,csrf = uuid.uuid4().hex,uuid.uuid4().hex
    db.create_session(sid,db.get_user_by_id(uid),csrf,3600)
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE_NAME,sid)
    return {'X-CSRF-Token':csrf}


def upload(client, data, *, key=None, title='Contract', filename='Tài liệu.pdf', headers=None, notebook=NB):
    return client.post(f'/api/notebooks/{notebook}/documents',files={'file':(filename,data,'application/pdf')},
                       data={'title':title},headers={**(headers or {}),'Idempotency-Key':key or uuid.uuid4().hex})


def direct(app, data, key=None, title='Contract'):
    return app.state.ingestion.upload(app.state.db.get_user_by_id('usr_minh'),NB,iter([data]),'Tài liệu.pdf',key or uuid.uuid4().hex,title)


def counts(db):
    with db.connect() as conn:
        return {table:conn.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] for table in TABLES}


@pytest.mark.parametrize('upgrade',[False,True])
def test_migration_and_postgres_settings(tmp_path,upgrade):
    from lexora_web.migrations import migrate
    path = WebSettings.from_env().database_url
    if upgrade:
        with psycopg.connect(path) as conn:
            conn.execute("INSERT INTO users VALUES('old','i','s','e','Legacy','user','active','free',7,1,1)")
            conn.execute("INSERT INTO notebooks(id,owner_id,title,created_at,updated_at) VALUES('old_nb','old','Old',1,1)")
    migrate(path)
    migrate(path)
    db = LexoraDatabase(path)
    LexoraDatabase(path)
    with db.connect() as conn:
        assert conn.execute('SHOW wal_level').fetchone()[0] in ('replica','logical')
        assert conn.execute('SHOW session_replication_role').fetchone()[0] == 'origin'
        assert conn.execute('SHOW lock_timeout').fetchone()[0] == '5s'
        names = {r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()")}
        assert set(TABLES) <= names
        assert len(conn.execute("SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND indexname LIKE 'idx_%'").fetchall()) >= 12
    with db.transaction() as conn:
        assert conn.info.transaction_status == psycopg.pq.TransactionStatus.INTRANS
    if upgrade:
        assert db.get_user_by_id('old').permission_version == 7
        with db.connect() as conn:
            assert conn.execute("SELECT title FROM notebooks WHERE id='old_nb'").fetchone()[0]=='Old'


def test_settings_env(monkeypatch):
    for field,value in [('UPLOAD_MAX_BYTES',100),('UPLOAD_MAX_PAGES',5),('FREE_UPLOAD_LIMIT',4),('JOB_LEASE_SECONDS',15),('JOB_MAX_ATTEMPTS',2),('EXTRACTION_TIMEOUT_SECONDS',10)]:
        monkeypatch.setenv('LEXORA_'+field,str(value))
    settings = WebSettings.from_env()
    assert (settings.upload_max_bytes,settings.upload_max_pages,settings.free_upload_limit,settings.job_lease_seconds,settings.job_max_attempts,settings.extraction_timeout_seconds)==(100,5,4,15,2,10)


def test_streaming_size_abort_and_cleanup(tmp_path):
    store = LocalPrivateStorage(tmp_path/'objects')
    consumed = []
    def chunks():
        for i in range(100):
            consumed.append(i)
            yield b'1234'
    with pytest.raises(FileTooLargeError):
        store.stage_stream(chunks(),7)
    assert consumed == [0,1]
    assert list((store.root/'.staging').glob('*')) == []
    staged = store.stage_stream(iter([b'ab',b'cd']),4)
    assert staged.size==4 and staged.content_hash==hashlib.sha256(b'abcd').hexdigest()
    assert store.staging_path(staged.staging_key).read_bytes()==b'abcd'


def test_storage_publish_immutable_and_reconcile(tmp_path):
    store = LocalPrivateStorage(tmp_path/'objects')
    key='owners/u/docs/d/v1/source.pdf'
    staged=store.stage_stream(iter([b'PDF']),10)
    store.publish(staged.staging_key,key)
    assert store.exists(key) and store.size(key)==3
    same=store.stage_stream(iter([b'PDF']),10)
    store.publish(same.staging_key,key)
    assert not store.staging_path(same.staging_key).exists()
    other=store.stage_stream(iter([b'BAD']),10)
    with pytest.raises(ValueError):
        store.publish(other.staging_key,key)
    assert b''.join(store.read_range(key,0,2))==b'PDF'
    assert not store.staging_path(other.staging_key).exists()
    other=store.stage_stream(iter([b'old']),10)
    os.utime(store.staging_path(other.staging_key),(1,1))
    fresh=store.stage_stream(iter([b'fresh']),10)
    assert store.reconcile_orphaned_staging(3600)==1
    assert store.staging_path(fresh.staging_key).exists()
    store.cleanup_staging(fresh.staging_key)
    store.cleanup_staging(fresh.staging_key)
    store.delete(key)
    store.delete(key)
    assert not store.exists(key)


@pytest.mark.parametrize('key',['../x','.staging/../x','.staging/x.tmp','/tmp/a','C:/x','.staging/'+'a'*32+'.tmp/extra'])
def test_staging_path_rejects_traversal(tmp_path,key):
    with pytest.raises(ValueError):
        LocalPrivateStorage(tmp_path).staging_path(key)


def test_staging_rejects_symlink(tmp_path):
    store=LocalPrivateStorage(tmp_path/'private')
    target=tmp_path/'other'; target.mkdir()
    try:
        (store.root/'.staging').symlink_to(target,target_is_directory=True)
    except OSError:
        pytest.skip('Host does not permit symlink creation')
    with pytest.raises(ValueError):
        store.stage_stream(iter([b'x']),1)
    assert not list(target.iterdir())


@pytest.mark.parametrize('data,filename,status,code',[
    (b'','empty.pdf',400,'EMPTY_FILE'),
    (b'plain text','notes.txt',415,'UNSUPPORTED_FILE_TYPE'),
    (b'plain text','fake.pdf',415,'UNSUPPORTED_FILE_TYPE'),
    (b'\x89PNG\r\n','fake.pdf',415,'UNSUPPORTED_FILE_TYPE'),
    (b'%PDF-1.7\nmissing trailer','bad.pdf',422,'CORRUPTED_PDF'),
    (b'%PDFbroken','bad.pdf',422,'CORRUPTED_PDF'),
])
def test_invalid_validation(tmp_path,data,filename,status,code):
    path=tmp_path/'staged.tmp'; path.write_bytes(data)
    with pytest.raises(PdfValidationError) as exc:
        validate_staged_pdf(path,filename)
    assert (exc.value.status_code,exc.value.code)==(status,code)
    path.unlink()  # Parser handles must already be closed on Windows.


def test_pdf_password_limits_text_and_toc(tmp_path):
    path=tmp_path/'staged.tmp'
    path.write_bytes(pdf_bytes(password=True))
    with pytest.raises(PdfValidationError,match='mật khẩu'):
        validate_staged_pdf(path,'secret.pdf')
    path.write_bytes(pdf_bytes(2))
    with pytest.raises(PdfValidationError) as exc:
        validate_staged_pdf(path,'large.pdf',max_pages=1)
    assert exc.value.code=='PAGE_LIMIT_EXCEEDED'
    with pytest.raises(PdfValidationError) as exc:
        validate_staged_pdf(path,'large.pdf',max_bytes=1)
    assert exc.value.code=='FILE_TOO_LARGE'
    valid=validate_staged_pdf(path,'Tài liệu.pdf')
    assert valid.page_count==2 and valid.has_text_layer and valid.toc==[]
    assert valid.file_size==path.stat().st_size
    path.write_bytes(pdf_bytes(text=''))
    assert not validate_staged_pdf(path,'scan.pdf').has_text_layer
    assert normalize_filename('Tài/ liệu\\ tiếng Việt\x00.pdf')=='Tài liệu tiếng Việt.pdf'


def test_zero_pages_mapping(tmp_path,monkeypatch):
    path=tmp_path/'stage.tmp'; path.write_bytes(b'%PDF-1.7')
    monkeypatch.setattr('lexora_web.ingestion.validation.pages.inspect',lambda _:dict(pages=0,toc=[]))
    with pytest.raises(PdfValidationError) as exc:
        validate_staged_pdf(path,'zero.pdf')
    assert exc.value.code=='INVALID_PDF'


def test_upload_contract_idempotency_dedup_and_conflict(client):
    headers=login(client); data=pdf_bytes(); key='same-operation'
    response=upload(client,data,key=key,headers=headers)
    assert response.status_code==202,response.text
    accepted=response.json()
    assert accepted['progress']==0 and accepted['status']=='queued' and not accepted['reused']
    assert accepted['original_filename']=='Tài liệu.pdf'
    before=counts(client.app.state.db)
    replay=upload(client,data,key=key,headers=headers)
    assert replay.status_code==200 and replay.json()['operation_id']==accepted['operation_id']
    assert counts(client.app.state.db)==before
    duplicate=upload(client,data,key='new-operation',title='Different title',headers=headers)
    assert duplicate.status_code==200 and duplicate.json()['document_id']==accepted['document_id']
    assert duplicate.json()['operation_id']!=accepted['operation_id']
    before['upload_operations']+=1
    assert counts(client.app.state.db)==before
    conflict=upload(client,pdf_bytes(text='Other'),key=key,headers=headers)
    assert conflict.status_code==409 and conflict.json()['detail']['code']=='IDEMPOTENCY_CONFLICT'
    assert counts(client.app.state.db)==before
    usage=client.get('/api/user/upload-usage').json()
    assert usage['used_uploads']==1 and usage['remaining_uploads']==2
    assert usage['token_allowance_is_sample_data'] is False
    for url in (f"/api/ingestion-jobs/{accepted['job_id']}",f"/api/document-versions/{accepted['version_id']}/progress",f"/api/documents/{accepted['document_id']}"):
        body=client.get(url)
        assert body.status_code==200
        assert 'storage_key' not in body.text and str(client.app.state.settings.private_storage_dir.parent) not in body.text
    with client.app.state.db.connect() as conn:
        actions={r[0] for r in conn.execute("SELECT action FROM audit_logs")}
    assert {'ingestion.upload.accepted','ingestion.upload.reused','ingestion.usage.committed'}<=actions


@pytest.mark.parametrize('data',[b'',b'not PDF',b'%PDF-1.7\ncorrupt'])
def test_validation_rejection_has_zero_side_effects(client,data):
    headers=login(client); before=counts(client.app.state.db)
    store=client.app.state.library.storage
    objects=set(p for p in store.root.rglob('*') if p.is_file())
    response=upload(client,data,headers=headers)
    assert response.status_code in (400,415,422)
    assert counts(client.app.state.db)==before
    assert set(p for p in store.root.rglob('*') if p.is_file())==objects
    with client.app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE action='ingestion.upload.rejected'").fetchone()[0]==1


def test_upload_size_and_page_settings(client):
    headers=login(client)
    service=client.app.state.ingestion
    service.settings=replace(service.settings,upload_max_bytes=10)
    response=upload(client,pdf_bytes(),headers=headers)
    assert response.status_code==413
    service.settings=replace(service.settings,upload_max_bytes=1000000,upload_max_pages=1)
    response=upload(client,pdf_bytes(2),headers=headers)
    assert response.status_code==422 and response.json()['detail']['code']=='PAGE_LIMIT_EXCEEDED'
    assert not list((service.storage.root/'.staging').glob('*.tmp'))


def test_free_limit_replay_and_delete_never_refunds(client):
    headers=login(client); first=None; data=pdf_bytes()
    for i in range(3):
        response=upload(client,data if i==0 else pdf_bytes(text=str(i)),key=str(i),headers=headers)
        assert response.status_code==202,response.text
        first=first or response.json()
    assert upload(client,pdf_bytes(),headers=headers).status_code==429
    assert upload(client,data,key='0',headers=headers).status_code==200
    assert upload(client,data,key='dedup-full-quota',headers=headers).status_code==200
    with client.app.state.db.connect() as conn:
        conn.execute('DELETE FROM documents WHERE id=%s',(first['document_id'],))
    assert client.get('/api/user/upload-usage').json()['used_uploads']==3
    assert upload(client,pdf_bytes(),headers=headers).status_code==429


def test_token_gate_and_accounting_retry(app):
    class EmptyTokens:
        def has_available_tokens(self,*args):
            return False,False
    accounting=app.state.ingestion.accounting
    accounting.token_adapter=EmptyTokens()
    with pytest.raises(HTTPException) as exc:
        direct(app,pdf_bytes())
    assert exc.value.detail['code']=='TOKEN_QUOTA_EXCEEDED'
    user=app.state.db.get_user_by_id('usr_lan')  # Paid plans bypass the Free gate.
    with app.state.db.transaction() as conn:
        accounting.check_and_record_upload_in_tx(conn,user,'op','v',0)
        accounting.check_and_record_upload_in_tx(conn,user,'op','v',0)
    assert accounting.get_usage_summary(user,0)['used_uploads']==1
    assert accounting.get_usage_summary(user,0)['upload_limit'] is None
    assert current_billing_period(0)=='1970-01'


@pytest.mark.parametrize('same_key',[False,True])
def test_concurrent_upload_admission_separate_connections(app,same_key):
    data=pdf_bytes(); barrier=Barrier(2)
    def run(index):
        db=LexoraDatabase(app.state.settings.database_url)
        service=IngestionService(db,app.state.library.storage,app.state.settings)
        barrier.wait(timeout=10)
        return service.upload(db.get_user_by_id('usr_minh'),NB,iter([data]),'a.pdf','same' if same_key else str(index),'Same')
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(run,range(2)))
    assert sorted(r['reused'] for r in results)==[False,True]
    assert len({r['document_id'] for r in results})==1
    assert counts(app.state.db)['upload_usage']==1
    assert counts(app.state.db)['upload_operations']==(1 if same_key else 2)


def test_concurrent_last_quota_slot(app):
    direct(app,pdf_bytes(text='one')); direct(app,pdf_bytes(text='two'))
    blobs=[pdf_bytes(text='three'),pdf_bytes(text='four')]; barrier=Barrier(2)
    def run(index):
        db=LexoraDatabase(app.state.settings.database_url)
        service=IngestionService(db,app.state.library.storage,app.state.settings)
        barrier.wait(timeout=10)
        try:
            service.upload(db.get_user_by_id('usr_minh'),NB,iter([blobs[index]]),'a.pdf',str(index),'Contract')
            return 202
        except HTTPException as exc:
            return exc.status_code
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(run,range(2)))==[202,429]
    assert counts(app.state.db)['upload_usage']==3
    assert counts(app.state.db)['ingestion_jobs']==3


def test_publish_rollback_cleans_unreferenced_object(app,monkeypatch):
    before=counts(app.state.db)
    objects={p for p in app.state.library.storage.root.rglob('*') if p.is_file()}
    def fail(*args):
        raise psycopg.OperationalError('forced failure after publish')
    monkeypatch.setattr(app.state.ingestion.repo,'record_operation_in_tx',fail)
    with pytest.raises(psycopg.OperationalError):
        direct(app,pdf_bytes())
    assert counts(app.state.db)==before
    assert {p for p in app.state.library.storage.root.rglob('*') if p.is_file()}==objects


def test_commit_failure_cleans_published_object(app,monkeypatch):
    db=app.state.db; original=db.transaction
    @contextmanager
    def fail_commit():
        with original() as conn:
            yield conn
            # The exception before the outer context commits exercises its rollback.
            raise psycopg.OperationalError('commit failed')
    # Only admission fails; cleanup must still be able to acquire a transaction.
    calls=0
    @contextmanager
    def fail_once():
        nonlocal calls
        calls+=1
        with (fail_commit() if calls==1 else original()) as conn:
            yield conn
    monkeypatch.setattr(db,'transaction',fail_once)
    before=counts(db)
    objects={p for p in app.state.library.storage.root.rglob('*') if p.is_file()}
    with pytest.raises(psycopg.OperationalError):
        direct(app,pdf_bytes())
    assert counts(db)==before
    assert {p for p in app.state.library.storage.root.rglob('*') if p.is_file()}==objects


def checkpoint(repo,job,number=1,now=101):
    return repo.commit_page_checkpoint(job['id'],job['lease_token'],job['owner_id'],job['document_version_id'],
        dict(page_number=number,width=600,height=800,rotation=0,extraction_status='extracted'),
        [dict(block_index=0,text='Hello',bbox=[1,2,3,4],normalized_bbox=[.1,.2,.3,.4])],job['total_pages'],now)


def test_checkpoint_progress_finalization_and_tenant_scope(app):
    accepted=direct(app,pdf_bytes(2)); repo=app.state.ingestion.repo
    job=repo.claim_next_job('worker',60,100)
    assert job['storage_key'] and job['attempts']==1
    assert not repo.finalize_job_completed(job['id'],job['lease_token'],accepted['version_id'],101)
    assert checkpoint(repo,job,1)
    assert checkpoint(repo,job,1)  # Repeating checkpoint does not duplicate blocks.
    assert repo.completed_page_numbers(accepted['version_id'])=={1}
    assert checkpoint(repo,job,2)
    progress=app.state.library.repo.progress(app.state.library.repo.get('document_version',accepted['version_id']))
    assert progress['progress']==99 and progress['pages_processed']==2
    assert len(repo.list_pages_with_blocks('usr_minh',accepted['version_id']))==2
    assert repo.list_pages_with_blocks('usr_lan',accepted['version_id'])==[]
    assert repo.finalize_job_completed(job['id'],job['lease_token'],accepted['version_id'],102)
    assert not checkpoint(repo,job,1,103)
    version=app.state.library.repo.get('document_version',accepted['version_id'])
    assert version['status']=='ready' and app.state.library.repo.progress(version)['progress']==100
    assert repo.get_job_for_version(version['id'])['status']=='completed'
    assert counts(app.state.db)['document_blocks']==2


@pytest.mark.parametrize('mutation',['renew','checkpoint','finalize','fail'])
@pytest.mark.parametrize('reclaimed',[False,True])
def test_all_worker_mutations_fence_expired_leases(app,mutation,reclaimed):
    accepted=direct(app,pdf_bytes()); repo=app.state.ingestion.repo
    job=repo.claim_next_job('old',5,100)
    if reclaimed:
        newer=IngestionRepository(LexoraDatabase(app.state.settings.database_url)).claim_next_job('new',60,105)
        assert newer['was_recovered'] and newer['lease_token']!=job['lease_token']
    before=repo.get_job(job['id'])
    if mutation=='renew':
        result=repo.renew_lease(job['id'],job['lease_token'],60,105)
    elif mutation=='checkpoint':
        result=checkpoint(repo,job,now=105)
    elif mutation=='finalize':
        result=repo.finalize_job_completed(job['id'],job['lease_token'],accepted['version_id'],105)
    else:
        result=repo.fail_or_retry_job(job['id'],job['lease_token'],accepted['version_id'],error_code='X',error_message='x',retryable=False,now=105)
    assert not result
    assert repo.get_job(job['id'])==before
    assert repo.completed_page_numbers(accepted['version_id'])==set()


def test_concurrent_claim_only_one_worker(app):
    direct(app,pdf_bytes()); barrier=Barrier(2)
    def run(index):
        repo=IngestionRepository(LexoraDatabase(app.state.settings.database_url))
        barrier.wait(timeout=10)
        return repo.claim_next_job(str(index),60,100)
    with ThreadPoolExecutor(2) as pool:
        assert sum(r is not None for r in pool.map(run,range(2)))==1


def test_retry_wait_and_attempt_exhaustion(app):
    accepted=direct(app,pdf_bytes()); repo=app.state.ingestion.repo
    for attempt in range(1,4):
        ts=100+attempt*10
        job=repo.claim_next_job('worker',60,ts)
        assert job['attempts']==attempt
        outcome=repo.fail_or_retry_job(job['id'],job['lease_token'],accepted['version_id'],error_code='TEMP',error_message='Temporary',retryable=True,retry_delay_seconds=5,now=ts+1)
        assert outcome==('retry_wait' if attempt<3 else 'failed')
        assert repo.claim_next_job('early',60,ts+2) is None
    assert repo.get_job(job['id'])['status']=='failed'
    assert app.state.library.repo.get('document',accepted['document_id'])['status']=='failed'


def test_expired_final_attempt_is_failed(app):
    direct(app,pdf_bytes()); repo=app.state.ingestion.repo
    with app.state.db.connect() as conn:
        conn.execute('UPDATE ingestion_jobs SET max_attempts=1')
    job=repo.claim_next_job('dead',1,100)
    assert repo.claim_next_job('next',60,101) is None
    assert repo.get_job(job['id'])['error_code']=='MAX_ATTEMPTS_EXCEEDED'


def test_prior_ready_revision_preserved_on_new_failure(app):
    accepted=direct(app,pdf_bytes()); repo=app.state.ingestion.repo
    with app.state.db.connect() as conn:
        conn.execute("UPDATE document_versions SET document_id='doc_minh_light_color',version_number=3 WHERE id=%s",(accepted['version_id'],))
    job=repo.claim_next_job('worker',60,100)
    assert repo.fail_or_retry_job(job['id'],job['lease_token'],accepted['version_id'],error_code='BAD',error_message='Failed',retryable=False,now=101)=='failed'
    doc=app.state.library.repo.get('document','doc_minh_light_color')
    assert doc['status']=='ready'
    detail=app.state.library.document_detail(app.state.db.get_user_by_id('usr_minh'),doc)
    assert detail['latest_ready_version']['id']=='ver_minh_light_v2'
    assert detail['document']['latest_ready_version']['id']=='ver_minh_light_v2'
    assert detail['job_id']==job['id']
    assert detail['latest_progress']['error_code']=='BAD'


def test_cross_account_and_read_only_grant_security(client):
    headers=login(client); accepted=upload(client,pdf_bytes(),headers=headers).json()
    login(client,'usr_lan')
    urls=[f"/api/ingestion-jobs/{accepted['job_id']}",f"/api/document-versions/{accepted['version_id']}/pages"]
    for url in urls:
        assert client.get(url).status_code==404
    headers=login(client,'usr_lan')
    assert upload(client,pdf_bytes(),headers=headers).status_code==404
    with client.app.state.db.connect() as conn:
        conn.execute("INSERT INTO resource_access_grants(id,resource_type,resource_id,owner_id,grantee_user_id,created_at) VALUES('read','notebook',%s,'usr_minh','usr_lan',1)",(NB,))
    for url in urls:
        assert client.get(url).status_code==200
    assert upload(client,pdf_bytes(),headers=headers).status_code==403
    client.cookies.clear()
    for url in urls+['/api/user/upload-usage']:
        assert client.get(url).status_code==401
    assert upload(client,pdf_bytes()).status_code==401
    headers=login(client)
    assert upload(client,pdf_bytes(),headers={}).status_code==403
    with client.app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_logs WHERE reason='RESOURCE_OWNERSHIP_MISMATCH'").fetchone()[0]>=3


def test_worker_integration_uses_desktop_checkpoints(app):
    from lexora_web.ingestion.worker import IngestionWorker
    accepted=direct(app,pdf_bytes(2))
    worker=IngestionWorker(app.state.db,app.state.library.storage)
    outcome=worker.process_one_job()
    assert outcome['outcome']=='completed'
    job=app.state.ingestion.repo.get_job(accepted['job_id'])
    assert job['status']=='completed'
    pages=app.state.ingestion.repo.list_pages_with_blocks('usr_minh',accepted['version_id'])
    assert len(pages)==2 and all(page['blocks'] for page in pages)
    assert all(page['engine_version']=='songngu-layout-v2' for page in pages)
