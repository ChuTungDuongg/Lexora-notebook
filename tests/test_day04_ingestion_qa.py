"""Independent Day 04 acceptance tests on disposable PostgreSQL and private storage.

No missing-route skips, xfails, production changes, or real private documents.
Response envelope and additive schema assumptions are recorded in the QA plan.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import psycopg
import subprocess
import sys
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from dataclasses import dataclass, replace
from pathlib import Path
from threading import Barrier
from typing import Any

import pymupdf
import pytest
from fastapi.testclient import TestClient

from lexora_web.app import create_web_app
from lexora_web.config import WebSettings

A = "minh.nguyen@lexora.local"
B = "lan.vo@lexora.local"
ADMIN = "an.pham@lexora.local"
STAFF = "linh.tran@lexora.local"
NB = "nb_minh_science"
BNB = "nb_lan_econ"
ROOT = Path(__file__).resolve().parents[1]


def make_pdf(pages: int = 1, *, marker: str = "QA synthetic", scanned: bool = False,
             password: bool = False, readonly: bool = False) -> bytes:
    with pymupdf.open() as doc:
        for number in range(1, pages + 1):
            page = doc.new_page()
            if scanned:
                pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 64, 64), False)
                pix.clear_with(160)
                page.insert_image(pymupdf.Rect(40, 40, 300, 300), stream=pix.tobytes("png"))
            else:
                page.insert_text((72, 72), f"{marker} page {number}")
        output = io.BytesIO()
        options: dict[str, Any] = {}
        if password or readonly:
            options = dict(encryption=pymupdf.PDF_ENCRYPT_AES_256,
                           user_pw="secret" if password else "", owner_pw="owner",
                           permissions=pymupdf.PDF_PERM_PRINT)
        doc.save(output, **options)
        return output.getvalue()


def authenticate(client: TestClient, email: str) -> dict[str, Any]:
    response = client.post("/api/auth/dev-idp/login", json={"email": email})
    assert response.status_code == 200, response.text
    response = client.get(response.json()["redirect_url"], follow_redirects=False)
    for _ in range(5):
        assert response.status_code == 302, response.text
        destination = response.headers["location"]
        if destination in ("/app", "/admin", "/staff"):
            break
        response = client.get(destination, follow_redirects=False)
    else:
        pytest.fail("Real dev IdP redirect flow did not complete")
    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json()["user"]["email"] == email
    return me.json()


def accepted(response: Any, status: int = 202) -> dict[str, str]:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["reused"] is (status == 200), body
    # Both flat IDs and the existing library's resource envelopes are explicit wire mappings.
    result = {}
    for key, resource in (("document_id", "document"), ("version_id", "version"), ("job_id", "job")):
        value = body.get(key) or body.get(resource, {}).get("id")
        if key == "version_id":
            value = value or body.get("document_version_id") or body.get("document_version", {}).get("id")
        assert isinstance(value, str) and value, (key, body)
        result[key] = value
    safe(body)
    return result


def safe(body: Any) -> None:
    serialized = json.dumps(body, ensure_ascii=False).lower()
    assert not re.search(r"[a-z]:[\\/]", serialized), serialized
    for forbidden in ("storage_key", "file://", "/tmp/", "/private/", "/users/", "traceback"):
        assert forbidden not in serialized, serialized


@dataclass
class World:
    settings: WebSettings
    storage: Path
    clients: dict[str, TestClient]
    identities: dict[str, dict[str, Any]]

    def upload(self, data: bytes, *, email: str = A, notebook: str = NB,
               key: str | None = None, filename: str = "synthetic.pdf",
               mime: str = "application/pdf", title: str = "QA synthetic") -> Any:
        return self.clients[email].post(
            f"/api/notebooks/{notebook}/documents",
            files={"file": (filename, data, mime)}, data={"title": title},
            headers={"Idempotency-Key": key or uuid.uuid4().hex,
                     "X-CSRF-Token": self.identities[email]["csrf_token"]},
        )

    def usage(self, email: str = A) -> int:
        response = self.clients[email].get("/api/user/upload-usage")
        assert response.status_code == 200, response.text
        body = response.json()
        assert isinstance(body["used_uploads"], int) and body["used_uploads"] >= 0, body
        return body["used_uploads"]

    def query(self, sql: str, args: tuple = ()) -> list[dict[str, Any]]:
        with psycopg.connect(self.settings.database_url, row_factory=psycopg.rows.dict_row) as conn:
            return [dict(row) for row in conn.execute(sql, args)]

    def worker(self, pages: int | None = None) -> subprocess.CompletedProcess:
        command = [sys.executable, "-m", "lexora_web.ingestion.worker", "--storage-dir", str(self.storage), "--once"]
        if pages is not None:
            command += ["--max-pages-per-run", str(pages)]
        result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=90)
        assert result.returncode == 0, result.stdout + result.stderr
        return result

    def job(self, ids: dict[str, str]) -> dict[str, Any]:
        response = self.clients[A].get(f"/api/ingestion-jobs/{ids['job_id']}")
        assert response.status_code == 200, response.text
        safe(response.json())
        return response.json().get("job", response.json())


@pytest.fixture
def world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    monkeypatch.setenv("LEXORA_PRIVATE_STORAGE_DIR", str(tmp_path / "private"))
    settings = replace(WebSettings.from_env(), env="test", auth_mode="dev_idp",
                        session_secret="day04-isolated-test-secret",
                       cookie_secure=False)
    app = create_web_app(settings, seed_dev_data=True)
    with ExitStack() as stack:
        clients = {email: stack.enter_context(TestClient(app, raise_server_exceptions=False))
                   for email in (A, B, STAFF, ADMIN)}
        identities = {email: authenticate(client, email) for email, client in clients.items()}
        yield World(settings, tmp_path / "private", clients, identities)


def test_synthetic_fixture_integrity(tmp_path: Path) -> None:
    for count in (1, 3, 5):
        with pymupdf.open(stream=make_pdf(count), filetype="pdf") as doc:
            assert len(doc) == count
            assert all(page.get_text().strip() for page in doc)
    encrypted = tmp_path / "encrypted.pdf"
    encrypted.write_bytes(make_pdf(password=True))
    with pymupdf.open(encrypted) as doc:
        assert doc.needs_pass
        assert doc.authenticate("secret")
    with pymupdf.open(stream=make_pdf(scanned=True), filetype="pdf") as doc:
        assert not doc[0].get_text().strip() and doc[0].get_images()


@pytest.mark.parametrize("pages", [1, 3, 5])
def test_valid_pdf(world: World, pages: int) -> None:
    before = world.usage()
    ids = accepted(world.upload(make_pdf(pages)))
    assert world.usage() == before + 1
    assert world.job(ids)["total_pages"] == pages


@pytest.mark.parametrize(("data", "filename", "mime", "status"), [
    (b"", "empty.pdf", "application/pdf", 400),
    (b"plain text", "notes.txt", "text/plain", 415),
    (b"plain text", "fake.pdf", "application/pdf", 415),
    (b"%PDF-1.7\ncorrupted xref and trailer", "broken.pdf", "application/pdf", 422),
])
def test_invalid_upload_no_quota_or_objects(world: World, data: bytes, filename: str,
                                            mime: str, status: int) -> None:
    before = world.usage()
    files = {p.relative_to(world.storage) for p in world.storage.rglob("*") if p.is_file()}
    versions = world.query("SELECT id FROM document_versions")
    response = world.upload(data, filename=filename, mime=mime)
    assert response.status_code == status, response.text
    safe(response.json())
    assert world.usage() == before
    assert world.query("SELECT id FROM document_versions") == versions
    assert {p.relative_to(world.storage) for p in world.storage.rglob("*") if p.is_file()} == files


def test_password_rejected_and_readonly_allowed(world: World) -> None:
    before = world.usage()
    response = world.upload(make_pdf(password=True))
    assert response.status_code == 422, response.text
    assert world.usage() == before
    accepted(world.upload(make_pdf(readonly=True)))
    assert world.usage() == before + 1


def test_scanned_pdf_requires_ocr_without_invented_text(world: World) -> None:
    ids = accepted(world.upload(make_pdf(scanned=True)))
    worker = world.worker()
    response = world.clients[A].get(f"/api/document-versions/{ids['version_id']}/pages")
    assert response.status_code == 200, response.text
    pages = response.json()["pages"]
    if len(pages) != 1 or pages[0]["extraction_status"] != "needs_ocr":
        pytest.fail(f"Scanned PDF did not persist needs_ocr: {world.job(ids)}\n"
                    f"Worker stdout:\n{worker.stdout}\nWorker stderr:\n{worker.stderr}")
    assert not pages[0]["blocks"]


def test_unicode_same_filename_different_pdf_immutable_storage(world: World) -> None:
    blobs = [make_pdf(marker="first"), make_pdf(marker="second")]
    identities = [accepted(world.upload(blob, filename="Tài liệu tiếng Việt.pdf")) for blob in blobs]
    assert identities[0]["version_id"] != identities[1]["version_id"]
    for blob, ids in zip(blobs, identities, strict=True):
        document, = world.query("SELECT * FROM documents WHERE id=%s", (ids["document_id"],))
        assert document["original_filename"] == "Tài liệu tiếng Việt.pdf"
        row, = world.query("SELECT * FROM document_versions WHERE id=%s", (ids["version_id"],))
        assert row["content_hash"] == hashlib.sha256(blob).hexdigest()
        assert (world.storage / row["storage_key"]).read_bytes() == blob
        assert row["version_number"] == 1
        response = world.clients[A].get(f"/api/document-versions/{ids['version_id']}/content")
        assert response.status_code == 200 and response.content == blob


def test_idempotency_lost_response_processing_completed_restart(world: World) -> None:
    blob, key = make_pdf(3), uuid.uuid4().hex
    before = world.usage()
    ids = accepted(world.upload(blob, key=key))
    assert accepted(world.upload(blob, key=key), 200) == ids  # lost response retry
    world.worker(1)
    assert accepted(world.upload(blob, key=key), 200) == ids
    with TestClient(create_web_app(world.settings)) as restarted:
        identity = authenticate(restarted, A)
        response = restarted.post(f"/api/notebooks/{NB}/documents",
                                  files={"file": ("synthetic.pdf", blob, "application/pdf")},
                                  data={"title": "QA synthetic"},
                                  headers={"Idempotency-Key": key,
                                           "X-CSRF-Token": identity["csrf_token"]})
        assert accepted(response, 200) == ids
        content = restarted.get(f"/api/document-versions/{ids['version_id']}/content")
        assert content.status_code == 200 and content.content == blob
    world.worker()
    assert accepted(world.upload(blob, key=key), 200) == ids
    assert world.usage() == before + 1


def test_idempotency_conflicts_and_owner_scope(world: World) -> None:
    blob, key = make_pdf(), uuid.uuid4().hex
    ids = accepted(world.upload(blob, key=key))
    before = world.usage()
    assert world.upload(make_pdf(marker="different"), key=key).status_code == 409
    client = world.clients[A]
    response = client.post("/api/notebooks", json={"title": "Other QA notebook"},
                           headers={"X-CSRF-Token": world.identities[A]["csrf_token"]})
    assert response.status_code == 201, response.text
    notebook = response.json().get("notebook", response.json())["id"]
    assert world.upload(blob, key=key, notebook=notebook).status_code == 409
    other = accepted(world.upload(blob, key=key, email=B, notebook=BNB))
    assert other != ids
    assert world.usage() == before
    assert world.usage(B) == 1


def concurrent_uploads(world: World, blobs: list[bytes], keys: list[str]) -> list[Any]:
    # Separate authenticated clients, shared file DB, synchronized HTTP entry.
    with ExitStack() as stack:
        clients = [stack.enter_context(TestClient(create_web_app(world.settings))) for _ in blobs]
        identities = [authenticate(client, A) for client in clients]
        barrier = Barrier(len(blobs))

        def submit(index: int) -> Any:
            barrier.wait(timeout=15)
            return clients[index].post(f"/api/notebooks/{NB}/documents",
                                       files={"file": ("same.pdf", blobs[index], "application/pdf")},
                                       headers={"Idempotency-Key": keys[index],
                                                "X-CSRF-Token": identities[index]["csrf_token"]})

        with ThreadPoolExecutor(max_workers=len(blobs)) as executor:
            return list(executor.map(submit, range(len(blobs))))


@pytest.mark.parametrize("same_key", [True, False])
def test_concurrent_duplicates_consume_one(world: World, same_key: bool) -> None:
    blob, key = make_pdf(), uuid.uuid4().hex
    responses = concurrent_uploads(world, [blob] * 3,
                                  [key] * 3 if same_key else [uuid.uuid4().hex for _ in range(3)])
    assert sorted(r.status_code for r in responses) == [200, 200, 202], [r.text for r in responses]
    identities = [accepted(r, r.status_code) for r in responses]
    assert identities[0] == identities[1] == identities[2]
    assert world.usage() == 1


def test_same_file_same_config_new_operation(world: World) -> None:
    blob = make_pdf()
    first = accepted(world.upload(blob))
    assert accepted(world.upload(blob), 200) == first
    assert world.usage() == 1


def test_free_third_fourth_and_replay_when_full(world: World) -> None:
    keys = [uuid.uuid4().hex for _ in range(3)]
    blobs = [make_pdf(marker=f"quota {i}") for i in range(4)]
    first = None
    for i in range(3):
        ids = accepted(world.upload(blobs[i], key=keys[i]))
        first = first or ids
        assert world.usage() == i + 1
    assert world.upload(blobs[3]).status_code == 429
    assert accepted(world.upload(blobs[0], key=keys[0]), 200) == first
    assert world.usage() == 3


def test_concurrent_last_slot(world: World) -> None:
    for i in range(2):
        accepted(world.upload(make_pdf(marker=f"prefill {i}")))
    responses = concurrent_uploads(world, [make_pdf(marker=f"contender {i}") for i in range(3)],
                                  [uuid.uuid4().hex for _ in range(3)])
    assert sorted(r.status_code for r in responses) == [202, 429, 429], [r.text for r in responses]
    assert world.usage() == 3


@pytest.mark.parametrize("stop_after", [1, 2])
def test_real_worker_resume_zero_duplicate_pages_blocks(world: World, stop_after: int) -> None:
    ids = accepted(world.upload(make_pdf(5)))
    before = world.usage()
    first = world.worker(stop_after)
    assert f"pages_extracted={stop_after}" in first.stderr + first.stdout
    job = world.job(ids)
    assert job["status"] != "completed"
    # Repository is read directly to prove durable committed state before restart.
    from lexora_web.ingestion.repository import IngestionRepository

    repo = IngestionRepository(world.clients[A].app.state.db)
    assert set(repo.completed_page_numbers(ids["version_id"])) == set(range(1, stop_after + 1))
    checkpoints = world.clients[A].get(f"/api/document-versions/{ids['version_id']}/pages")
    assert checkpoints.status_code == 200, checkpoints.text
    committed = checkpoints.json()["pages"]
    assert len(committed) == stop_after
    resumed = world.worker()
    assert f"pages_skipped_from_checkpoint={stop_after}" in resumed.stderr + resumed.stdout
    assert f"pages_extracted={5 - stop_after}" in resumed.stderr + resumed.stdout
    assert world.job(ids)["status"] == "completed"
    response = world.clients[A].get(f"/api/document-versions/{ids['version_id']}/pages")
    assert response.status_code == 200, response.text
    pages = response.json()["pages"]
    assert len(pages) == 5
    db_pages = world.query("SELECT page_number FROM document_pages WHERE document_version_id=%s",
                           (ids["version_id"],))
    db_blocks = world.query("SELECT page_number,block_index FROM document_blocks WHERE document_version_id=%s",
                            (ids["version_id"],))
    assert len(db_pages) == 5
    assert len(db_blocks) == len({(b["page_number"], b["block_index"]) for b in db_blocks})
    assert sorted(p["page_number"] for p in pages) == [1, 2, 3, 4, 5]
    assert pages[:stop_after] == committed
    blocks = [(p["page_number"], b["block_index"]) for p in pages for b in p["blocks"]]
    assert blocks and len(blocks) == len(set(blocks))
    for p in pages:
        assert f"QA synthetic page {p['page_number']}" in " ".join(b["text"] for b in p["blocks"])
    progress = world.clients[A].get(f"/api/document-versions/{ids['version_id']}/progress")
    assert progress.status_code == 200, progress.text
    progress_body = progress.json()
    safe(progress_body)
    assert progress_body["pages_processed"] == 5 and progress_body["progress"] == 100
    world.worker()  # completed job must not be claimed/finalized twice
    assert world.clients[A].get(response.request.url).json()["pages"] == pages
    assert world.usage() == before
    completions = world.query("SELECT metadata_json FROM audit_logs WHERE action='ingestion.job.completed'")
    assert sum(json.loads(row["metadata_json"])["job_id"] == ids["job_id"] for row in completions) == 1


def test_competing_repository_claims_expiry_and_fencing(world: World) -> None:
    from lexora_web.ingestion.repository import IngestionRepository

    ids = accepted(world.upload(make_pdf(3)))
    repo = IngestionRepository(world.clients[A].app.state.db)
    now = int(time.time())
    barrier = Barrier(2)

    def claim(worker: str) -> Any:
        barrier.wait(timeout=10)
        return repo.claim_next_job(worker, 10, now=now)

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(claim, ["qa-worker-one", "qa-worker-two"]))
    winners = [r for r in results if r is not None]
    assert len(winners) == 1 and winners[0]["id"] == ids["job_id"]
    old = winners[0]
    assert repo.claim_next_job("too-early", 10, now=now + 9) is None
    new = repo.claim_next_job("takeover", 10, now=now + 11)
    assert new and new["id"] == old["id"] and new["lease_token"] != old["lease_token"]
    assert not repo.renew_lease(old["id"], old["lease_token"], 10)
    assert repo.fail_or_retry_job(
        old["id"], old["lease_token"], ids["version_id"], error_code="WORKER_INTERRUPTED",
        error_message="Stale worker must not release takeover lease", retryable=True,
        retry_delay_seconds=0, now=now + 11) is None
    assert not repo.commit_page_checkpoint(
        job_id=old["id"], lease_token=old["lease_token"], owner_id="usr_minh",
        version_id=ids["version_id"], total_pages=3,
        page_data={"page_number": 1, "width": 595, "height": 842, "rotation": 0,
                   "extraction_status": "empty", "block_count": 0, "engine_version": "qa"}, blocks=[])
    assert not repo.finalize_job_completed(old["id"], old["lease_token"], ids["version_id"])
    assert not repo.completed_page_numbers(ids["version_id"])
    assert repo.renew_lease(new["id"], new["lease_token"], 10, now=now + 11)


@pytest.mark.parametrize("permanent", [False, True])
def test_real_worker_error_classification(world: World, monkeypatch: pytest.MonkeyPatch,
                                         permanent: bool) -> None:
    from lexora_web.ingestion.extraction import DesktopPdfExtractionAdapter, ExtractionError
    from lexora_web.ingestion.worker import IngestionWorker

    ids = accepted(world.upload(make_pdf()))
    calls = []

    def fail_page(*args: Any, **kwargs: Any) -> Any:
        calls.append(True)
        if permanent:
            raise ExtractionError("CORRUPTED_PDF", "Synthetic permanent extraction error")
        raise OSError("Synthetic transient extraction I/O error")

    monkeypatch.setattr(DesktopPdfExtractionAdapter, "extract_page", fail_page)
    app = world.clients[A].app
    worker = IngestionWorker(app.state.db, app.state.library.storage)
    result = worker.process_one_job()
    assert calls and result is not None
    assert result["outcome"] == ("failed" if permanent else "retry_wait")
    job, = world.query("SELECT * FROM ingestion_jobs WHERE id=%s", (ids["job_id"],))
    assert job["attempts"] == 1
    if permanent:
        assert job["next_retry_at"] is None
    else:
        assert 0 < job["next_retry_at"] - job["updated_at"] <= 60
    assert not world.query("SELECT id FROM document_pages WHERE document_version_id=%s", (ids["version_id"],))
    assert world.usage() == 1


@pytest.mark.parametrize("retryable", [True, False])
def test_retry_bounded_and_permanent_terminal(world: World, retryable: bool) -> None:
    from lexora_web.ingestion.repository import IngestionRepository

    ids = accepted(world.upload(make_pdf()))
    repo = IngestionRepository(world.clients[A].app.state.db)
    now = int(time.time())
    outcomes = []
    for attempt in range(20):
        job = repo.claim_next_job(f"qa-retry-{attempt}", 10, now=now + attempt * 100)
        assert job is not None, "Job disappeared before a terminal failure"
        outcome = repo.fail_or_retry_job(
            job_id=job["id"], lease_token=job["lease_token"], version_id=ids["version_id"],
            error_code="STORAGE_READ_ERROR" if retryable else "CORRUPTED_PDF",
            error_message="Synthetic QA failure", retryable=retryable, retry_delay_seconds=2,
            now=now + attempt * 100)
        outcomes.append(outcome)
        if outcome == "failed":
            break
        assert outcome == "retry_wait"
    assert outcomes[-1] == "failed", "Transient retries must have a finite attempt budget"
    assert len(outcomes) > 1 if retryable else len(outcomes) == 1
    assert repo.claim_next_job("after-terminal", 10, now=now + 10000) is None
    assert world.job(ids)["status"] == "failed"
    assert world.usage() == 1


@pytest.mark.parametrize("actor,expected", [(B, 404), (STAFF, 403), (ADMIN, 403)])
def test_private_job_pdf_pages_isolation(world: World, actor: str, expected: int) -> None:
    ids = accepted(world.upload(make_pdf()))
    world.worker()
    routes = [f"/api/ingestion-jobs/{ids['job_id']}",
              *[f"/api/document-versions/{ids['version_id']}/{suffix}"
                for suffix in ("content", "progress", "pages")]]
    for route in routes:
        denied = world.clients[actor].get(route)
        assert denied.status_code == expected, (route, denied.text)
        safe(denied.json())
        assert world.clients[A].get(route).status_code == 200
    assert world.upload(make_pdf(marker="intruder"), email=B).status_code == 404


def test_read_grant_cannot_upload_and_revoked_session(world: World) -> None:
    with world.clients[A].app.state.db.connect() as conn:
        conn.execute("INSERT INTO resource_access_grants "
                     "(id,resource_type,resource_id,owner_id,grantee_user_id,permission,created_at) "
                     "VALUES ('qa-day04-read','notebook',%s,'usr_minh','usr_lan','read',%s)", (NB, int(time.time())))
    assert world.upload(make_pdf(), email=B).status_code == 403
    ids = accepted(world.upload(make_pdf()))
    response = world.clients[ADMIN].post(
        "/api/admin/users/usr_minh/revoke-sessions",
        headers={"X-CSRF-Token": world.identities[ADMIN]["csrf_token"]})
    assert response.status_code in (200, 204), response.text
    assert world.upload(make_pdf(marker="revoked")).status_code == 401
    for route in (f"/api/ingestion-jobs/{ids['job_id']}",
                  f"/api/document-versions/{ids['version_id']}/progress",
                  f"/api/document-versions/{ids['version_id']}/pages",
                  f"/api/document-versions/{ids['version_id']}/content"):
        assert world.clients[A].get(route).status_code == 401


def test_storage_failure_never_ready_or_charged(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    from lexora_web.library.storage import LocalPrivateStorage

    calls = []

    def fail_write(*args: Any, **kwargs: Any) -> None:
        calls.append(True)
        raise OSError("Synthetic disk full")

    before = world.usage()
    versions = world.query("SELECT id FROM document_versions WHERE status='ready'")
    monkeypatch.setattr(LocalPrivateStorage, "publish", fail_write)
    response = world.upload(make_pdf())
    assert calls, "Fault injection must reach the actual publication primitive"
    assert 500 <= response.status_code < 600, response.text
    assert world.usage() == before
    assert world.query("SELECT id FROM document_versions WHERE status='ready'") == versions


@pytest.mark.parametrize("case,status", [("oversized", 413), ("page-limit", 422)])
def test_admission_limits(world: World, case: str, status: int) -> None:
    # Default admission limits are 25 MiB and 200 pages; no configuration bypass.
    blob = (make_pdf() + b" " * (25 * 1024 * 1024)) if case == "oversized" else make_pdf(201)
    before = world.usage()
    files = {p for p in world.storage.rglob("*") if p.is_file()}
    response = world.upload(blob)
    assert response.status_code == status, response.text
    assert world.usage() == before
    assert {p for p in world.storage.rglob("*") if p.is_file()} == files


def test_database_failure_cleans_original_and_staging(world: World) -> None:
    # A PostgreSQL trigger faults the actual upload transaction after storage staging.
    before = world.usage()
    files = {p for p in world.storage.rglob("*") if p.is_file()}
    with psycopg.connect(world.settings.database_url) as conn:
        conn.execute("""CREATE FUNCTION fail_version() RETURNS trigger LANGUAGE plpgsql AS $$
                     BEGIN RAISE EXCEPTION 'synthetic QA database failure'; END; $$""")
        conn.execute("CREATE TRIGGER qa_fail_version BEFORE INSERT ON document_versions FOR EACH ROW EXECUTE FUNCTION fail_version()")
    try:
        response = world.upload(make_pdf())
        assert 500 <= response.status_code < 600, response.text
    finally:
        with psycopg.connect(world.settings.database_url) as conn:
            conn.execute("DROP TRIGGER qa_fail_version ON document_versions")
    assert world.usage() == before
    assert {p for p in world.storage.rglob("*") if p.is_file()} == files


def test_delete_does_not_refund_usage(world: World) -> None:
    ids = accepted(world.upload(make_pdf()))
    before = world.usage()
    # No public delete endpoint is specified for Day 04: simulate supported DB
    # lifecycle deletion to verify the ledger deliberately has no cascading FK.
    with world.clients[A].app.state.db.connect() as conn:
        conn.execute("DELETE FROM documents WHERE id=%s", (ids["document_id"],))
    assert not world.query("SELECT id FROM documents WHERE id=%s", (ids["document_id"],))
    assert world.usage() == before
