"""Day 03 HTTP and persistence regression tests using disposable private stores."""
from dataclasses import replace
from pathlib import Path
import hashlib
import json
import psycopg
import time
import uuid

import pytest
from fastapi.testclient import TestClient

from lexora_web.app import create_web_app
from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.library.service import seed_dev_fixtures
from lexora_web.library.storage import LocalPrivateStorage
from lexora_web.security import SESSION_COOKIE_NAME

ROOT = Path(__file__).resolve().parents[1]
V1 = '/api/document-versions/ver_minh_light_v1'
V2 = '/api/document-versions/ver_minh_light_v2'
DOC = '/api/documents/doc_minh_light_color'
NB = '/api/notebooks/nb_minh_science'
PRIVATE = [NB, NB+'/documents', DOC, DOC+'/versions', V1, V1+'/content', V1+'/progress', V1+'/citations', '/api/citations/cit_minh_light_1']

@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR',str(tmp_path/'objects'))
    settings = replace(WebSettings.from_env(),env='test',auth_mode='dev_idp',cookie_secure=False,)
    with TestClient(create_web_app(settings, seed_dev_data=True)) as browser:
        yield browser

def login(client, uid='usr_minh'):
    db = client.app.state.db
    user = db.get_user_by_id(uid)
    sid,csrf = uuid.uuid4().hex,uuid.uuid4().hex
    db.create_session(sid,user,csrf,3600)
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE_NAME,sid)
    return {'X-CSRF-Token':csrf}

def grant(client, kind='notebook', resource='nb_minh_science', expires=None, revoked=None, gid='g_test'):
    with client.app.state.db.connect() as conn:
        conn.execute("INSERT INTO resource_access_grants(id,resource_type,resource_id,owner_id,grantee_user_id,expires_at,revoked_at,created_at) VALUES(%s,%s,%s,'usr_minh','usr_lan',%s,%s,%s)",(gid,kind,resource,expires,revoked,int(time.time())))

def denied(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()['detail']['code'] == code

def test_fresh_schema_and_idempotent_fixture(client):
    db = client.app.state.db
    def snapshot():
        with db.connect() as conn:
            assert conn.execute('SHOW session_replication_role').fetchone()[0] == 'origin'
            return {table:[tuple(r) for r in conn.execute('SELECT * FROM '+table+' ORDER BY id')] for table in ('users','notebooks','documents','document_versions','document_processing_progress','citations','resource_access_grants')}
    before = snapshot()
    seed_dev_fixtures(db,client.app.state.library.storage,client.app.state.settings)
    assert snapshot() == before
    assert len(before['users']) == 5
    assert len(before['notebooks']) == 3
    assert len(before['document_versions']) == 3
    assert before['resource_access_grants'] == []
    assert db.get_user_by_id('usr_lan').display_name == 'Võ Lan (Nghiên cứu sinh)'

def test_day02_database_upgrade(tmp_path):
    from lexora_web.migrations import migrate
    path = WebSettings.from_env().database_url
    with psycopg.connect(path) as conn:
        conn.execute("INSERT INTO users VALUES('legacy','issuer','subject','old@example.test','Legacy','user','active','free',7,1,1)")
    migrate(path)
    migrate(path)
    db = LexoraDatabase(path)
    assert db.get_user_by_id('legacy').permission_version == 7
    LexoraDatabase(path)
    with db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM notebooks').fetchone()[0] == 0
        assert len(conn.execute("SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND indexname LIKE 'idx_%'").fetchall()) >= 6

def test_no_fixtures_in_staging_or_production(client):
    db = client.app.state.db
    with db.connect() as conn:
        conn.execute('DELETE FROM notebooks')
    for env in ('staging','production'):
        seed_dev_fixtures(db,client.app.state.library.storage,replace(client.app.state.settings,env=env))
    with db.connect() as conn:
        assert conn.execute('SELECT COUNT(*) FROM notebooks').fetchone()[0] == 0

@pytest.mark.parametrize('sql',[
    "UPDATE documents SET notebook_id='nb_lan_econ' WHERE id='doc_minh_light_color'",
    "UPDATE document_versions SET document_id='doc_lan_market_days' WHERE id='ver_minh_light_v1'",
    "UPDATE citations SET document_version_id='ver_lan_market_v1' WHERE id='cit_minh_light_1'",
    "UPDATE document_processing_progress SET document_version_id='ver_lan_market_v1' WHERE id='prog_minh_light_v1'",
])
def test_composite_foreign_keys(client,sql):
    with pytest.raises(psycopg.IntegrityError):
        with client.app.state.db.connect() as conn:
            conn.execute(sql)

@pytest.mark.parametrize('key',['../escape.pdf','/tmp/escape','C:/escape','owners/../../escape','owners\\escape','owners//escape','owners/./escape','owners/a:ads','%2e%2e/escape','owners/a%2fb',''])
def test_private_storage_traversal(tmp_path,key):
    storage = LocalPrivateStorage(tmp_path/'private')
    for operation in (lambda:storage.write(key,b'pdf'),lambda:storage.size(key),lambda:list(storage.read_range(key,0,2))):
        with pytest.raises(ValueError):
            operation()

def test_private_storage_symlink(tmp_path):
    storage = LocalPrivateStorage(tmp_path/'private')
    outside = tmp_path/'outside'; outside.mkdir()
    try:
        (storage.root/'link').symlink_to(outside,target_is_directory=True)
    except OSError:
        pytest.skip('Creating symlinks requires Windows developer mode or privilege')
    with pytest.raises(ValueError):
        storage.write('link/escape.pdf',b'pdf')

@pytest.mark.parametrize('path',PRIVATE)
def test_scenario_a_resource_isolation(client,path):
    login(client,'usr_lan')
    denied(client.get(path,headers={'Range':'bytes=0-10'}),404,'RESOURCE_NOT_FOUND')
    log = client.app.state.db.list_audit_logs()[0]
    assert log['reason'] == 'RESOURCE_OWNERSHIP_MISMATCH'
    assert log['metadata']['request_id']

@pytest.mark.parametrize('uid',['usr_linh','usr_an_admin'])
@pytest.mark.parametrize('path',PRIVATE)
def test_staff_admin_private_denied(client,uid,path):
    login(client,uid)
    denied(client.get(path),403,'RESOURCE_ACCESS_DENIED')
    assert client.app.state.db.list_audit_logs()[0]['reason'] == 'RESOURCE_ACCESS_DENIED'

def test_scoped_search_counts_and_same_name(client):
    with client.app.state.db.connect() as conn:
        conn.execute("UPDATE users SET display_name='Identical' WHERE id IN ('usr_minh','usr_lan')")
    for uid,notebooks,doc in [('usr_minh',2,'doc_minh_light_color'),('usr_lan',1,'doc_lan_market_days')]:
        login(client,uid)
        assert client.get('/api/notebooks').json()['total'] == notebooks
        docs = client.get('/api/documents').json()
        assert docs['total'] == 1 and docs['documents'][0]['id'] == doc
        workspace = client.get('/api/user/workspace').json()
        assert [d['id'] for d in workspace['documents']] == [doc]
        assert len(workspace['notebooks']) == notebooks
        absent = client.get('/api/documents?q='+('Market' if uid=='usr_minh' else 'Light')).json()
        assert absent['total'] == 0 and absent['documents'] == []
    response = client.get('/api/notebooks?limit=1&offset=99').json()
    assert response['notebooks'] == [] and response['total'] == 1
    assert client.get('/api/notebooks?limit=201').status_code == 422
    assert client.get('/api/documents?offset=-1').status_code == 422
    assert client.get('/api/documents?q=%25').json()['total'] == 0

def test_create_patch_csrf_and_spoofing(client):
    headers = login(client)
    body = dict(title='A notebook',description='Personal',owner_id='usr_lan',user_id='usr_lan')
    denied(client.post('/api/notebooks',json=body),403,'csrf_failed')
    csrf_audit = client.app.state.db.list_audit_logs()[0]
    assert csrf_audit['metadata']['request_id']
    assert csrf_audit['metadata']['resource_type'] == 'notebook'
    result = client.post('/api/notebooks',json=body,headers=headers)
    assert result.status_code == 201
    row = result.json(); assert row['owner_id'] == 'usr_minh'
    path = '/api/notebooks/'+row['id']
    denied(client.patch(path,json={'title':'Changed'}),403,'csrf_failed')
    assert client.patch(path,json={'title':'Changed'},headers=headers).json()['title'] == 'Changed'
    assert client.post('/api/notebooks',json={'title':'  '},headers=headers).status_code == 422
    grant(client)
    headers = login(client,'usr_lan')
    assert client.get(NB).status_code == 200
    assert client.patch(NB,json={'title':'Hacked'},headers=headers).status_code in (403,404)

def test_owner_content_real_versions_and_citations(client):
    login(client)
    original = (ROOT/'sample.pdf').read_bytes()
    for path,data in [(V1,original),(V2,original+b'\n% lexora-revision-v2\n')]:
        meta = client.get(path).json()
        assert meta['page_count'] == 3 and meta['file_size'] == len(data)
        assert meta['content_hash'] == hashlib.sha256(data).hexdigest()
        assert 'storage_key' not in meta
        response = client.get(path+'/content?download=1')
        assert response.content == data
        assert response.headers['content-type'] == 'application/pdf'
        assert response.headers['cache-control'] == 'no-store, private'
        assert response.headers['accept-ranges'] == 'bytes'
        assert response.headers['content-disposition'].startswith('attachment;')
        assert client.get(path+'/progress').json()['progress'] == 100
        cit = client.get(path+'/citations').json()['citations'][0]
        assert cit['document_id'] == 'doc_minh_light_color' and cit['bbox'] == {}
        assert client.get('/api/citations/'+cit['id']).json() == cit
    detail = client.get(DOC).json()
    assert len(detail['versions']) == 2
    assert detail['latest_version']['id'] == 'ver_minh_light_v2'
    assert detail['latest_progress']['document_version_id'] == 'ver_minh_light_v2'
    assert detail['citations'][0]['id'] == 'cit_minh_light_2'
    login(client,'usr_lan')
    assert client.get('/api/document-versions/ver_lan_market_v1/content').content == (ROOT/'docs/samples/market-days.pdf').read_bytes()

@pytest.mark.parametrize('header,start,end',[('bytes=0-9',0,9),('bytes=10-19',10,19),('bytes=-10',-10,None),('bytes=100-',100,None),('bytes=0-99999999',0,None)])
def test_authorized_range(client,header,start,end):
    login(client)
    data = (ROOT/'sample.pdf').read_bytes()
    response = client.get(V1+'/content',headers={'Range':header})
    expected = data[start:] if end is None else data[start:end+1]
    assert response.status_code == 206 and response.content == expected
    assert int(response.headers['content-length']) == len(expected)
    assert response.headers['content-range'].endswith('/'+str(len(data)))
    assert response.headers['x-frame-options'] == 'DENY'

@pytest.mark.parametrize('header',['bytes=99999999-','bytes=4-2','bytes=-0','bytes=','bytes=0-1,4-5','items=0-2'])
def test_invalid_range(client,header):
    login(client)
    response = client.get(V1+'/content',headers={'Range':header})
    assert response.status_code == 416
    assert response.headers['content-range'].startswith('bytes */')
    login(client,'usr_lan')
    denied(client.get(V1+'/content',headers={'Range':header}),404,'RESOURCE_NOT_FOUND')

@pytest.mark.parametrize('kind,resource,allowed',[
    ('notebook','nb_minh_science',PRIVATE),
    ('document','doc_minh_light_color',[DOC,DOC+'/versions',V1,V1+'/content',V1+'/progress',V1+'/citations','/api/citations/cit_minh_light_1']),
    ('document_version','ver_minh_light_v1',[V1,V1+'/content',V1+'/progress',V1+'/citations','/api/citations/cit_minh_light_1']),
])
def test_grant_inheritance_and_immediate_revocation(client,kind,resource,allowed):
    grant(client,kind,resource)
    login(client,'usr_lan')
    for path in allowed:
        assert client.get(path).status_code == 200, path
    assert client.get('/api/documents').json()['total'] == (1 if kind=='document_version' else 2)
    assert client.get('/api/notebooks').json()['total'] == (2 if kind=='notebook' else 1)
    assert len(client.get('/api/user/workspace').json()['documents']) == 1
    if kind == 'document_version':
        denied(client.get(V2),404,'RESOURCE_NOT_FOUND')
        denied(client.get(DOC),404,'RESOURCE_NOT_FOUND')
    if kind == 'document':
        assert client.get(DOC).json()['notebook'] is None
    # Keep Lan's session active while a separate admin session revokes the grant.
    sid = client.cookies[SESSION_COOKIE_NAME]
    headers = login(client,'usr_an_admin')
    listing = client.get('/api/admin/resource-grants').json()['grants']
    assert len(listing) == 1
    denied(client.post('/api/admin/resource-grants/g_test/revoke'),403,'csrf_failed')
    assert client.post('/api/admin/resource-grants/g_test/revoke',headers=headers).status_code == 200
    client.cookies.clear(); client.cookies.set(SESSION_COOKIE_NAME,sid)
    for path in allowed:
        denied(client.get(path,headers={'Range':'bytes=0-9'}),403,'ACCESS_REVOKED')
    assert client.get('/api/documents').json()['total'] == 1
    assert client.app.state.db.list_audit_logs()[0]['reason'] == 'ACCESS_REVOKED'

def test_expired_and_overlapping_grants(client):
    grant(client,expires=int(time.time())-1)
    login(client,'usr_lan')
    denied(client.get(V1+'/content'),403,'ACCESS_REVOKED')
    grant(client,'document','doc_minh_light_color',gid='g_active')
    assert client.get(V1+'/content').status_code == 200
    assert client.get('/api/documents').json()['total'] == 2
    assert client.get('/api/notebooks').json()['total'] == 1

def test_permission_version_and_admin_session_revocation(client):
    login(client)
    sid = client.cookies[SESSION_COOKIE_NAME]
    with client.app.state.db.connect() as conn:
        conn.execute("UPDATE users SET permission_version=permission_version+1 WHERE id='usr_minh'")
    denied(client.get(V1+'/content'),401,'session_revoked')
    assert client.app.state.db.get_session(sid).revoked_at
    login(client)
    sid = client.cookies[SESSION_COOKIE_NAME]
    headers = login(client,'usr_an_admin')
    denied(client.post('/api/admin/users/usr_minh/revoke-sessions'),403,'csrf_failed')
    response = client.post('/api/admin/users/usr_minh/revoke-sessions',headers=headers)
    assert response.status_code == 200 and response.json()['permission_version'] == 3
    client.cookies.clear(); client.cookies.set(SESSION_COOKIE_NAME,sid)
    denied(client.get(V1+'/content',headers={'Range':'bytes=0-4'}),401,'session_revoked')
    assert any(log['action']=='admin.user.revoke_sessions' for log in client.app.state.db.list_audit_logs())

@pytest.mark.parametrize('mode,code,reason',[('guest','unauthenticated','UNAUTHENTICATED'),('expired','session_expired','SESSION_EXPIRED'),('revoked','session_revoked','UNAUTHENTICATED')])
def test_authentication_denial_audit(client,mode,code,reason):
    if mode != 'guest':
        login(client)
        sid = client.cookies[SESSION_COOKIE_NAME]
        if mode == 'expired':
            client.app.state.db.expire_session_for_test(sid,int(time.time())-1)
        else:
            client.app.state.db.revoke_session(sid)
    for path in ['/api/notebooks','/api/documents',*PRIVATE]:
        response = client.get(path,headers={'X-Request-ID':'qa-request-123'})
        denied(response,401,code)
        assert response.headers['x-request-id'] == 'qa-request-123'
        log = client.app.state.db.list_audit_logs()[0]
        assert log['reason'] == reason
        assert log['metadata']['request_id'] == 'qa-request-123'

def test_audit_persistence_no_sensitive_leakage_and_telemetry(client):
    login(client,'usr_lan')
    denied(client.get(V1+'/content',headers={'X-Request-ID':'audit-test'}),404,'RESOURCE_NOT_FOUND')
    db = LexoraDatabase(client.app.state.db.database_url)
    logs = db.list_audit_logs()
    assert logs[0]['metadata']['request_id'] == 'audit-test'
    serialized = json.dumps(logs)
    for forbidden in ['storage_key','owners/usr_minh','private_storage','Sunlight looks white','%PDF',client.cookies[SESSION_COOKIE_NAME]]:
        assert forbidden not in serialized
    login(client,'usr_an_admin')
    overview = client.get('/api/admin/overview').json()
    assert set(('status','service_mode','metrics','plans','is_sample_data','telemetry')) <= overview.keys()
    telemetry = overview['telemetry']
    assert telemetry['total_users'] == 5
    assert telemetry['total_notebooks'] == 3 and telemetry['total_documents'] == 2 and telemetry['total_versions'] == 3
    assert telemetry['audit_denials'] >= 1 and telemetry['recent_denials']
    assert telemetry['active_staff_grants'] == 4
    assert telemetry['total_releases'] == 6
    login(client)
    for path in ['/api/admin/resource-grants','/api/admin/overview']:
        denied(client.get(path),403,'forbidden')


def test_storage_failure_response_hides_paths(client):
    login(client)
    with client.app.state.db.connect() as conn:
        conn.execute("UPDATE document_versions SET storage_key='../secret.pdf' WHERE id='ver_minh_light_v1'")
    response = client.get(V1+'/content')
    denied(response,404,'RESOURCE_NOT_FOUND')
    assert 'secret.pdf' not in response.text and 'storage_key' not in response.text


def test_seed_pdfs_are_valid(client):
    fitz = pytest.importorskip('fitz')
    for uid, vid, pages in [('usr_minh','ver_minh_light_v1',3),
                            ('usr_minh','ver_minh_light_v2',3),
                            ('usr_lan','ver_lan_market_v1',1)]:
        login(client,uid)
        data = client.get('/api/document-versions/'+vid+'/content').content
        with fitz.open(stream=data,filetype='pdf') as pdf:
            assert pdf.page_count == pages


def test_disabled_seeding_and_staging_app(tmp_path,monkeypatch):
    monkeypatch.setenv('LEXORA_PRIVATE_STORAGE_DIR',str(tmp_path/'private'))
    for env in ('test','staging'):
        settings = replace(WebSettings.from_env(),env=env,)
        app = create_web_app(settings,seed_dev_data=(env=='staging'))
        with app.state.db.connect() as conn:
            for table in ('users','notebooks','documents','document_versions'):
                assert conn.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] == 0


def test_duplicate_grants_do_not_inflate_scoped_counts(client):
    grant(client)
    grant(client,'document','doc_minh_light_color',gid='g_doc')
    login(client,'usr_lan')
    response = client.get('/api/documents?q=Light&limit=1&offset=1').json()
    assert response['total'] == 1 and response['documents'] == []
    response = client.get('/api/documents?q=Light&limit=1').json()
    assert response['total'] == 1 and len(response['documents']) == 1
    response = client.get(NB+'/documents?status=failed').json()
    assert response['total'] == 0 and response['documents'] == []
    response = client.get(NB+'/documents?status=ready').json()
    assert response['total'] == 1


def test_metadata_responses_never_expose_storage_locations(client):
    login(client)
    for path in ['/api/notebooks','/api/documents','/api/user/workspace',
                 *[p for p in PRIVATE if not p.endswith('/content')]]:
        response = client.get(path)
        assert response.status_code == 200
        assert 'storage_key' not in response.text
        assert 'owners/usr_' not in response.text
        assert str(client.app.state.library.storage.root) not in response.text


def test_grant_owner_must_match_resource_owner(client):
    grant(client)
    with client.app.state.db.connect() as conn:
        conn.execute("UPDATE resource_access_grants SET owner_id='usr_lan'")
    login(client,'usr_lan')
    denied(client.get(V1+'/content'),404,'RESOURCE_NOT_FOUND')
    assert client.get('/api/notebooks').json()['total'] == 1


def test_frontend_notebook_and_document_summaries(client):
    login(client)
    latest_size = client.get(V2).json()['file_size']
    db = client.app.state.db
    with db.connect() as conn:
        conn.execute("""INSERT INTO documents
            SELECT 'doc_extra',owner_id,notebook_id,'Extra',original_filename,
                   category,status,created_at,updated_at
            FROM documents WHERE id='doc_minh_light_color'""")
        conn.execute("""INSERT INTO document_versions
            SELECT 'ver_extra',owner_id,'doc_extra',1,content_hash,storage_key,
                   page_count,17,status,created_at
            FROM document_versions WHERE id='ver_minh_light_v1'""")
        conn.execute("""INSERT INTO documents
            SELECT 'doc_pending',owner_id,notebook_id,'Pending',original_filename,
                   category,'pending',created_at,updated_at
            FROM documents WHERE id='doc_minh_light_color'""")
        conn.execute("""UPDATE document_processing_progress
            SET progress=37,status='running'
            WHERE document_version_id='ver_minh_light_v2'""")
    notebook = client.get(NB).json()
    assert notebook['document_count'] == 3
    assert notebook['total_file_size'] == latest_size + 17
    assert client.get('/api/notebooks/nb_minh_notes').json()['total_file_size'] == 0
    docs = {d['id']:d for d in client.get('/api/documents').json()['documents']}
    document = docs['doc_minh_light_color']
    assert document['version_count'] == 2
    assert document['page_count'] == document['pages'] == 3
    assert document['progress_percent'] == 37 and document['progress_status'] == 'running'
    assert docs['doc_extra']['version_count'] == 1
    assert docs['doc_extra']['progress_percent'] is None
    pending = docs['doc_pending']
    assert pending['version_count'] == pending['page_count'] == pending['pages'] == 0
    assert pending['progress_percent'] is None and pending['progress_status'] is None
    login(client,'usr_lan')
    assert client.get('/api/notebooks/nb_lan_econ').json()['total_file_size'] == len((ROOT/'docs/samples/market-days.pdf').read_bytes())


def test_frontend_grant_status_and_revoke_response(client):
    now = int(time.time())
    grant(client,gid='active')
    grant(client,gid='future',expires=now+3600)
    grant(client,gid='expired',expires=now-1)
    grant(client,gid='revoked',expires=now-1,revoked=0)
    headers = login(client,'usr_an_admin')
    grants = client.get('/api/admin/resource-grants').json()['grants']
    assert {g['id']:g['status'] for g in grants} == {
        'active':'active','future':'active','expired':'expired','revoked':'revoked',
    }
    response = client.post('/api/admin/resource-grants/active/revoke',headers=headers)
    assert response.status_code == 200 and response.json()['status'] == 'revoked'
    assert response.json()['revoked_at'] is not None
