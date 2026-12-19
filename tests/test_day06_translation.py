"""Integrated Day 06 durable translation and provider transport contracts."""

import json
from dataclasses import replace

import test_day04_ingestion_backend as ingestion_fixtures
from test_day04_ingestion_backend import login, pdf_bytes

from lexora_web.ingestion.worker import IngestionWorker
from lexora_web.translation.provider import LunaBatchProvider
from lexora_web.translation.worker import TranslationWorker

app = ingestion_fixtures.app
client = ingestion_fixtures.client

NB = "nb_minh_science"


def upload(client, headers, *, key="day06-upload", auto=True, data=None, **options):
    return client.post(
        f"/api/notebooks/{NB}/documents",
        files={
            "file": (
                "day06.pdf",
                data or pdf_bytes(3, text="Recall 12 mg. Do not exceed 5 units."),
                "application/pdf",
            )
        },
        data={"auto_translate": str(auto).lower(), "translation_confirmed": "true", **options},
        headers={**headers, "Idempotency-Key": key},
    )


def ingest(app):
    return IngestionWorker(app.state.db, app.state.library.storage).run(once=True)


def worker(app, **kwargs):
    return TranslationWorker(app.state.db, app.state.settings, app.state.ai_gateway, **kwargs)


def test_upload_auto_durable_checkpoint_reopen_idempotence(app, client):
    h = login(client)
    data = pdf_bytes(3)
    before = client.get("/api/user/quota").json()["total"]["available"]
    response = upload(client, h, data=data)
    assert response.status_code == 202, response.text
    vid = response.json()["version_id"]
    job = client.get(f"/api/document-versions/{vid}/translation").json()["job"]
    assert job["status"] == "waiting_ingestion"
    assert app.state.ai_gateway.provider.call_count() == 0
    ingest(app)
    first = worker(app).process_one_job(max_batches=1)
    assert first["completed_batches"] == 1
    assert first["status"] == "queued"
    # A fresh worker object recovers only pending batches.
    final = worker(app).process_one_job()
    assert final["status"] == "completed"
    assert final["completed_batches"] == 3
    assert app.state.ai_gateway.provider.call_count() == 3
    read = client.get(f"/api/document-versions/{vid}/translation").json()
    assert {b["page_number"] for b in read["blocks"]} == {1, 2, 3}
    assert len({b["block_id"] for b in read["blocks"]}) == len(read["blocks"])
    assert all(b["is_simulated"] and len(b["bbox"]) == 4 for b in read["blocks"])
    for _ in range(2):
        assert client.get(f"/api/document-versions/{vid}/translation").json() == read
    after = client.get("/api/user/quota").json()["total"]["available"]
    assert after < before
    assert worker(app).process_one_job() is None
    assert client.get("/api/user/quota").json()["total"]["available"] == after
    assert upload(client, h, data=data).status_code == 200
    assert upload(client, h, data=data, auto=False).status_code == 409
    with app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM translation_jobs").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM ai_operations").fetchone()[0] == 1
    assert app.state.ai_gateway.repo.verify_ledger_invariants(
        "usr_minh", app.state.ai_gateway.repo.get_operation("usr_minh", job["operation_id"])["billing_period"]
    )["valid"]


def test_upload_only_and_new_key_reuses_pdf_and_upload_usage(app, client):
    h = login(client)
    data = pdf_bytes(3)
    a = upload(client, h, auto=False, data=data).json()
    ingest(app)
    assert worker(app).process_one_job() is None
    assert app.state.ai_gateway.provider.call_count() == 0
    b = upload(client, h, key="intentional-new-key", data=data)
    assert b.status_code == 200, b.text
    assert b.json()["version_id"] == a["version_id"]
    with app.state.db.connect() as conn:
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM upload_usage WHERE document_version_id=%s", (a["version_id"],)
            ).fetchone()[0]
            == 1
        )
    assert worker(app).process_one_job()["status"] == "completed"


def test_pause_resume_cancel_and_no_external_dispatch(app, client):
    h = login(client)
    v = upload(client, h).json()["version_id"]
    j = client.get(f"/api/document-versions/{v}/translation").json()["job"]["id"]
    assert client.post(f"/api/translation-jobs/{j}/pause", headers=h).json()["status"] == "paused"
    ingest(app)
    assert worker(app).process_one_job() is None
    assert client.post(f"/api/translation-jobs/{j}/resume", headers=h).status_code == 200
    w = worker(app)
    assert w.process_one_job(max_batches=1)["completed_batches"] == 1
    assert client.post(f"/api/translation-jobs/{j}/cancel", headers=h).status_code == 200
    w.process_one_job()
    assert client.get(f"/api/document-versions/{v}/translation").json()["job"]["status"] == "cancelled"
    assert app.state.ai_gateway.provider.call_count() == 1


def test_unknown_requires_trusted_reconciliation_no_repeat(app, client):
    from lexora_web.ai.provider import MockScenario

    h = login(client)
    vid = upload(client, h).json()["version_id"]
    app.state.ai_gateway.provider.set_scenario_for_version(
        vid, MockScenario(behavior="disconnect_after_dispatch")
    )
    ingest(app)
    w = worker(app)
    job = w.process_one_job()
    assert job["status"] == "unknown"
    assert w.process_one_job() is None
    with app.state.db.connect() as conn:
        b = dict(
            conn.execute(
                "SELECT * FROM translation_batches WHERE job_id=%s AND batch_number=1", (job["id"],)
            ).fetchone()
        )
    translations = {bid: "Bản dịch fixture" for bid in json.loads(b["block_ids_json"])}
    w.reconcile_batch(
        job["id"], 1, event_id="trusted-late", input_tokens=10, output_tokens=20, translations=translations
    )
    w.reconcile_batch(
        job["id"], 1, event_id="trusted-late", input_tokens=10, output_tokens=20, translations=translations
    )
    app.state.ai_gateway.provider.clear_scenarios()
    assert w.process_one_job()["status"] == "completed"
    assert app.state.ai_gateway.provider.call_count() == 3


def test_real_adapter_transport_fixture_validates_ids_usage_and_no_retry(app, monkeypatch):
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "sentinel-test-only")
    settings = replace(
        app.state.settings,
        ai_provider_mode="luna",
        ai_luna_model_id="approved-luna-id",
        ai_luna_model_verified=True,
        ai_online_budget_tokens=100000,
    )
    calls = []

    def transport(key, body, bid):
        request = json.loads(body)
        calls.append(request)
        assert key == "sentinel-test-only"
        assert request["store"] is False
        response = {
            "model": "approved-luna-id",
            "status": "completed",
            "output": [
                {
                    "type": "message",
                    "content": [
                        {
                            "type": "output_text",
                            "text": json.dumps({"translations": {"id1": "Không vượt quá 5 mg."}}),
                        }
                    ],
                }
            ],
            "usage": {"input_tokens": 23, "output_tokens": 12, "total_tokens": 35},
        }
        return 200, json.dumps(response).encode()

    provider = LunaBatchProvider(app.state.db, settings, transport=transport)
    result = provider.translate(
        {},
        dict(id="batch-1", max_output_tokens=200),
        [dict(id="id1", page_number=1, text="Do not exceed 5 mg.")],
    )
    assert result.translations == {"id1": "Không vượt quá 5 mg."}
    assert result.reported_tokens == 35
    assert not result.is_simulated
    assert len(calls) == 1


def test_real_requires_credential_budget_and_verified_model(app, client):
    h = login(client)
    original = app.state.settings
    settings = replace(original, ai_provider_mode="luna")
    app.state.translation.settings = settings
    app.state.ingestion.translation = app.state.translation
    # No file or ledger records survive rejected auto admission.
    response = upload(client, h)
    assert response.status_code == 503, response.text
    assert response.json()["detail"]["code"] == "PROVIDER_CREDENTIAL_MISSING"
    with app.state.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM ai_operations").fetchone()[0] == 0


def test_translation_requires_consent(app, client):
    h = login(client)
    r = upload(client, h, translation_confirmed="false")
    assert r.status_code == 422, r.text
    assert r.json()["detail"]["code"] == "TRANSLATION_CONSENT_REQUIRED"
