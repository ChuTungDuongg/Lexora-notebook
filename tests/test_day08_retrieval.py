"""Permission, provenance, billing and lifecycle acceptance on disposable PostgreSQL."""

import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import psycopg
import pytest
import test_day06_translation as fixtures
from test_day03_library_backend import grant
from test_day04_ingestion_backend import login, pdf_bytes
from test_day05_acceptance_qa import login as http_login
from test_day06_translation import ingest, upload, worker
from test_day07_http import api

from lexora_web.migrations import REVISIONS, check_schema, migrate
from lexora_web.security import SESSION_COOKIE_NAME
from scripts.day07_fixture import make_fixture
from scripts.day08_eval import ledger

app = fixtures.app
client = fixtures.client
SEARCH = "/api/retrieval/search"
OPEN = "/api/retrieval/resolve"


def search(client, h, query="wavelength", ids=None, **options):
    scope = dict(type="library") if ids is None else dict(type="document_versions", ids=ids)
    return client.post(SEARCH, headers=h, json={"scope": scope, "query": query, **options})


def locate(hit):
    span = hit["spans"][0]
    return dict(
        document_version_id=hit["document_version_id"],
        block_id=span["block_id"],
        source_sentence_id=span["source_sentence_id"],
    )


def add(client, h, data, key="new", auto=False):
    result = upload(client, h, data=data, key=key, auto=auto)
    assert result.status_code == 202, result.text
    ingest(client.app)
    return result.json()["version_id"]


def test_upgrade_retrieval(web_database):
    with psycopg.connect(web_database) as c:
        assert check_schema(c, require_head=False) == 2
        c.execute("""
        INSERT INTO users VALUES('u','i','s','e','user','user','active','free',1,1,1);
        INSERT INTO notebooks VALUES ('n','u','test','','active',1,1);
        INSERT INTO documents VALUES ('d','u','n','test','t','c','ready',1,1);
        INSERT INTO document_versions VALUES ('v','u','d',1,'hash','path',1,100,'ready',1);
        INSERT INTO document_pages(id,owner_id,document_version_id,page_number,width,height,extraction_status,extracted_at)
        VALUES('p','u','v',1,100,100,'extracted',1);
        INSERT INTO document_blocks(id,page_id,owner_id,document_version_id,page_number,block_index,text,bbox_json,normalized_bbox_json)
        VALUES ('old','p','u','v',1,0,'Legacy document','[]','[0,0,1,1]');
        INSERT INTO token_buckets VALUES('u','2026-12','total',120,15,0,0,1);
        """)
    migrate(web_database)
    migrate(web_database)
    with psycopg.connect(web_database) as c:
        assert check_schema(c) == len(REVISIONS)
        assert c.execute("select settled_tokens from token_buckets").fetchone() == (15,)
        assert c.execute(
            "SELECT id FROM document_blocks WHERE search_vector(text) @@ plainto_tsquery('simple','legacy')"
        ).fetchone() == ("old",)
        assert c.execute(
            "select count(*) from pg_indexes where schemaname=current_schema() and indexname in ('idx_source_search','idx_target_search')"
        ).fetchone() == (2,)


def test_auth(client):
    assert search(client, {}).status_code == 401
    h = login(client)
    assert search(client, {"X-CSRF-Token": "wrong"}).status_code == 403
    with client.app.state.db.connect() as c:
        c.execute("update sessions set expires_at=1 where id=%s", (client.cookies[SESSION_COOKIE_NAME],))
    assert search(client, h).status_code == 401
    h = login(client)
    with client.app.state.db.connect() as c:
        c.execute("update users set status='suspended' where id='usr_minh'")
    assert search(client, h).status_code == 403
    for uid in ("usr_an_admin", "usr_linh"):
        assert search(client, login(client, uid), ids=["ver_minh_light_v1"]).status_code == 403


def test_validation(client):
    h = login(client)
    for bad in [
        dict(query=" "),
        dict(query="x" * 501),
        dict(top_k=21),
        dict(top_k=0),
        dict(owner_id="usr_minh"),
        dict(ids=[]),
        dict(ids=["x", "x"]),
        dict(scope=dict(type="library", ids=[])),
    ]:
        assert search(client, h, **bad).status_code == 422
    assert search(client, h, "!@#$").json()["results"] == []
    assert search(client, h, "';DROP DATABASE;--").status_code == 200


def test_duplicates_fallback_and_status(client, tmp_path):
    path = tmp_path / "fixture.pdf"
    make_fixture(path)
    h = login(client)
    v = add(client, h, path.read_bytes())
    results = search(client, h, "unchanged", [v]).json()["results"]
    assert len(results) == 3 and [r["page_number"] for r in results] == [1, 1, 2]
    assert len({locate(r)["source_sentence_id"] for r in results}) == 3
    assert len({str(r["spans"][0]["rects"]) for r in results[:2]}) == 2
    for r in results:
        assert client.post(OPEN, headers=h, json=locate(r)).json() == dict(r, rank=1)
    assert client.post(OPEN, headers=h, json=dict(locate(r), rects=[])).status_code == 422
    assert client.post(OPEN, headers=h, json=dict(locate(r), source_sentence_id="fake")).status_code == 404
    for term in ["Recall@5", "5 mg", "12.5 mm", "3.5%", "thu hồi", "thu hoi"]:
        assert search(client, h, term, [v]).json()["results"], term
    db = client.app.state.db
    with db.connect() as c:
        c.execute("update document_blocks set sentences_json='[]' where document_version_id=%s", (v,))
    assert search(client, h, "unchanged", [v]).json()["results"][0]["spans"][0]["precision"] == "block"
    with db.connect() as c:
        c.execute(
            "update document_pages set extraction_status='needs_ocr' where document_version_id=%s", (v,)
        )
    res = search(client, h, "unchanged", [v]).json()
    assert not res["results"] and "needs_ocr" in res["warnings"]
    with db.connect() as c:
        c.execute("update document_versions set status='processing' where id=%s", (v,))
    assert "index_not_ready" in search(client, h, ids=[v]).json()["warnings"]
    assert client.post(OPEN, headers=h, json=locate(r)).status_code == 409
    with db.connect() as c:
        c.execute("update documents set status='archived' where id=%s", (r["document_id"],))
    assert search(client, h, ids=[v]).status_code == 404
    with db.connect() as c:
        c.execute("delete from document_blocks where document_version_id=%s", (v,))
    assert client.post(OPEN, headers=h, json=locate(r)).status_code == 404


@pytest.mark.parametrize("kind", ["document_version", "document", "notebook"])
def test_grants_revocation(client, kind, monkeypatch):
    h = login(client)
    v = add(client, h, Path("sample.pdf").read_bytes())
    body = search(client, h, "bước sóng", [v]).json()["results"][0]
    db = client.app.state.db
    with db.connect() as c:
        c.execute(
            """insert into document_versions select 'sibling',owner_id,document_id,2,content_hash,
            storage_key,page_count,file_size,status,created_at from document_versions where id=%s""",
            (v,),
        )
    h = login(client, "usr_lan")
    assert search(client, h, ids=["ver_lan_market_v1", v]).status_code == 404
    grant(client, kind, body[kind + "_id"], expires=1, gid="expired")
    assert search(client, h, ids=[v]).status_code == 404
    grant(client, kind, body[kind + "_id"])
    grant(client, "document_version", v, gid="second", revoked=1)
    policy = client.app.state.library.policy
    assert policy.can_read(
        db.get_user_by_id("usr_lan"), "document_version", policy.repo.get("document_version", v)
    )
    assert search(client, h, ids=["sibling"]).status_code == (404 if kind == "document_version" else 200)
    assert search(client, h, scope=dict(type="notebook", ids=["nb_minh_science"])).status_code == (
        200 if kind == "notebook" else 404
    )
    assert search(client, h, "bước sóng", [v]).json()["results"][0] == body
    assert client.post(OPEN, headers=h, json=locate(body)).status_code == 200
    service = client.app.state.retrieval
    fetch = service.fetch

    def revoke(*args):
        rows = fetch(*args)
        with db.connect() as c:
            c.execute("UPDATE resource_access_grants SET revoked_at=1 WHERE id='g_test'")
        return rows

    monkeypatch.setattr(service, "fetch", revoke)
    res = search(client, h, ids=[v])
    assert res.status_code == 404 and v not in res.text
    assert client.post(OPEN, headers=h, json=locate(body)).status_code == 404


def test_isolation_before_limit(client):
    h = login(client)
    v = add(client, h, pdf_bytes(1, "Signal"), "owner")
    db = client.app.state.db
    # Grantee's own high-density distractors include a fabricated profit and a same-hash copy.
    from test_day04_ingestion_backend import upload as put

    other = login(client, "usr_lan")
    for data in [pdf_bytes(25, "Signal signal signal false profit 999."), Path("sample.pdf").read_bytes()]:
        assert put(client, data, headers=other, notebook="nb_lan_econ", title="Not public").status_code == 202
        ingest(client.app)
    assert len(search(client, other, "signal", top_k=20).json()["results"]) == 20
    h = login(client)
    a = add(client, h, Path("sample.pdf").read_bytes(), "copy")
    before = ledger(db)
    res = search(client, h, "signal", top_k=1)
    assert res.headers["cache-control"] == "private, no-store"
    assert res.json()["results"][0]["document_version_id"] == v and "999" not in res.text
    assert not search(client, h, "profit").json()["results"]
    assert {x["document_version_id"] for x in search(client, h).json()["results"]} == {a}
    assert ledger(db) == before and client.app.state.ai_gateway.provider.call_count() == 0


def test_translation_alignment(client):
    h = login(client)
    v = add(client, h, pdf_bytes(1, "One sentence. Another example."), auto=True)
    assert worker(client.app).process_one_job()["status"] == "completed"
    service = client.app.state.retrieval
    with service.db.connect() as c:
        data = json.loads(c.execute("select sentences_json from translated_blocks").fetchone()[0])
        data[0]["target_text"] = "từkhác"
        data[1]["target_text"] = "chuyênbiệt"
        c.execute(
            "update translated_blocks set target_text='từkhác chuyênbiệt',sentences_json=%s",
            (json.dumps(data),),
        )

    def find(query, **kw):
        return search(client, h, query, [v], **kw).json()["results"]

    assert not find("chuyênbiệt")
    service.settings = replace(service.settings, ai_provider_mode="luna", ai_luna_model_id="fixture")
    with service.db.connect() as c:
        c.execute("update translation_jobs set is_simulated=0,provider_mode='luna',provider_model='fixture'")
    assert not find("chuyênbiệt", context="product_safety")
    hit = find("chuyênbiệt")[0]
    assert locate(hit)["source_sentence_id"] == data[1]["source_sentence_id"]
    with service.db.connect() as c:
        c.execute("update translated_blocks set target_text='hiệuđính',edited_at=99")
    assert not find("chuyênbiệt")
    hit = find("hiệuđính")[0]
    assert hit["spans"][0]["precision"] == "block"
    assert client.post(OPEN, headers=h, json=locate(hit)).json()["spans"] == hit["spans"]
    with service.db.connect() as c:
        c.execute("update translation_jobs set profile_json='{}'")
    assert not find("hiệuđính")


def test_tcp_restart(web_database):
    subprocess.run([sys.executable, "-m", "lexora_web.postgres", "seed"], check=True)
    with api() as http:
        h = {"X-CSRF-Token": http_login(http, "minh.nguyen@lexora.local")}
        v = upload(http, h, data=Path("docs/samples/market-days.pdf").read_bytes(), auto=False).json()[
            "version_id"
        ]
        subprocess.run([sys.executable, "-m", "lexora_web.ingestion.worker", "--once"], check=True)
        before = http.get("/api/user/quota").json()["total"]
        hit = search(http, h, "Doanh thu tháng 4", [v]).json()["results"][0]
        assert (
            hit["excerpt"] == "April | Month | Baskets sold | Sales in dollars | 150 | 1,500"
            and len(hit["spans"]) == 6
        )
        assert http.post(OPEN, headers=h, json=locate(hit)).json() == hit
        cookies = http.cookies
    with api() as http:
        http.cookies.update(cookies)
        assert search(http, h, "doanh thu thang 4", [v]).json()["results"][0] == hit
        assert http.post(OPEN, headers=h, json=locate(hit)).json() == hit
        assert http.get("/api/user/quota").json()["total"] == before


def test_restore_cells_without_reupload(client):
    from scripts.day08_cells import repair

    h = login(client)
    v = add(client, h, Path("docs/samples/market-days.pdf").read_bytes())
    db = client.app.state.db
    storage = client.app.state.library.storage
    before = ledger(db)
    with db.connect() as c:
        c.execute(
            "delete from document_blocks where document_version_id=%s and block_type='table_number'", (v,)
        )
        c.execute("update document_blocks set row_links=null where document_version_id=%s", (v,))
        c.execute(
            "update document_pages set engine_version='songngu-layout-v2',block_count=17 where document_version_id=%s",
            (v,),
        )
        original = {
            r[0] for r in c.execute("select id from document_blocks where document_version_id=%s", (v,))
        }
    assert repair(db, storage, v, 1) == 4
    assert repair(db, storage, v, 1, True) == 4
    assert repair(db, storage, v, 1, True) == 0
    hit = search(client, h, "1,500", [v]).json()["results"][0]
    assert hit["excerpt"].startswith("April |") and locate(hit)["block_id"] in original
    assert ledger(db) == before


def test_numeric_and_missing_pages(client):
    h = login(client)
    v = add(client, h, pdf_bytes(2, "Do not exceed -5 mg. Increase by 12.5%."))
    for query in ["-5 mg", "12.5%"]:
        assert query in search(client, h, query, [v]).json()["results"][0]["excerpt"]
    with client.app.state.db.connect() as c:
        c.execute("delete from document_pages where document_version_id=%s and page_number=2", (v,))
    res = search(client, h, "increase", [v]).json()
    assert not res["results"] and "index_not_ready" in res["warnings"]
