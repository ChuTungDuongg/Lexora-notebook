"""Independent cross-boundary review cases for durable translation jobs."""

from dataclasses import replace

import pytest
import test_day06_translation_acceptance as acceptance

from lexora_web.ai.repository import LedgerError
from lexora_web.translation.worker import TranslationWorker

w = acceptance.w


def test_legacy_parent_cancel_must_prevent_durable_job_dispatch(w):
    version = acceptance.upload(w, auto=True).json()["version_id"]
    acceptance.ingest(w)
    pending = acceptance.read(w, version)["job"]
    cancelled = w.client.post(
        f"/api/ai/operations/{pending['operation_id']}/cancel", headers={"X-CSRF-Token": w.csrf}
    )
    assert cancelled.status_code == 200, cancelled.text
    provider = acceptance.FixtureProvider()
    TranslationWorker(w.db, w.settings, w.app.state.ai_gateway, provider=provider).process_one_job()
    assert provider.calls == [], "A released parent reservation must never reach the provider"


def test_simulated_saved_blocks_are_not_reused_as_a_real_luna_translation(w, monkeypatch):
    version = acceptance.upload(w, auto=True).json()["version_id"]
    acceptance.ingest(w)
    simulated = acceptance.FixtureProvider()
    original = TranslationWorker(
        w.db, w.settings, w.app.state.ai_gateway, provider=simulated
    ).process_one_job()
    assert original["status"] == "completed"
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "review-sentinel-no-network")
    real_settings = replace(
        w.settings,
        ai_provider_mode="luna",
        ai_luna_model_id="fixture-luna",
        ai_luna_model_verified=True,
        ai_online_budget_tokens=100_000,
    )
    w.app.state.translation.settings = real_settings
    quote = w.client.get(f"/api/document-versions/{version}/translation-estimate").json()
    requested = acceptance.create(w, version, estimate_id=quote["estimate_id"])
    assert requested.status_code == 202, requested.text
    assert not requested.json()["is_simulated"], "A real translation request must not reuse mock output"
    assert requested.json()["id"] != original["id"]


def test_repository_parent_cancel_delegates_to_durable_control(w):
    acceptance.upload(w, auto=True)
    acceptance.ingest(w)
    provider = acceptance.FixtureProvider()
    job = TranslationWorker(w.db, w.settings, w.app.state.ai_gateway, provider=provider).process_one_job(
        max_batches=1
    )
    w.repo.cancel_operation("usr_minh", job["operation_id"])
    parent = w.repo.get_operation("usr_minh", job["operation_id"])
    assert parent["status"] == "dispatched"
    assert parent["held_total_tokens"] > 0
    assert (
        acceptance.sql(w, "SELECT status FROM translation_jobs WHERE id=%s", (job["id"],))[0]["status"]
        == "cancel_requested"
    )
    TranslationWorker(w.db, w.settings, w.app.state.ai_gateway, provider=provider).process_one_job()
    assert len(provider.calls) == 1
    parent = w.repo.get_operation("usr_minh", job["operation_id"])
    assert parent["status"] == "settled" and parent["plan_charged_tokens"] == 37


def test_generic_usage_final_cannot_settle_whole_pdf_after_one_unknown_batch(w):
    acceptance.upload(w, auto=True)
    acceptance.ingest(w)
    provider = acceptance.FixtureProvider(unknown=True)
    job = TranslationWorker(w.db, w.settings, w.app.state.ai_gateway, provider=provider).process_one_job()
    parent = w.repo.get_operation("usr_minh", job["operation_id"])
    with pytest.raises(LedgerError) as caught:
        w.app.state.ai_gateway.reconcile_usage_event(
            "usr_minh",
            job["operation_id"],
            parent["attempts"][0]["id"],
            event_id="generic-provider-final",
            reported_tokens=37,
            is_final=True,
        )
    assert caught.value.status_code == 409
    assert caught.value.code == "BATCH_RECONCILIATION_REQUIRED"
    assert w.repo.get_operation("usr_minh", job["operation_id"])["status"] == "unknown"


def test_repository_generic_usage_cannot_bypass_durable_checkpoint(w):
    acceptance.upload(w, auto=True)
    acceptance.ingest(w)
    provider = acceptance.FixtureProvider(unknown=True)
    job = TranslationWorker(w.db, w.settings, w.app.state.ai_gateway, provider=provider).process_one_job()
    parent = w.repo.get_operation("usr_minh", job["operation_id"])
    with pytest.raises(LedgerError) as caught:
        w.repo.record_usage_event_and_settle(
            "usr_minh",
            job["operation_id"],
            parent["attempts"][0]["id"],
            event_id="unscoped-reconciliation",
            reported_tokens=37,
            is_final=True,
        )
    assert caught.value.status_code == 409 and caught.value.code == "BATCH_RECONCILIATION_REQUIRED"
    assert acceptance.sql(
        w, "SELECT status,completed_batches FROM translation_jobs WHERE id=%s", (job["id"],)
    )[0] == {"status": "unknown", "completed_batches": 0}
