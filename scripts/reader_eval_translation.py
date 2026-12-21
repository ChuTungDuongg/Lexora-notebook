"""Prepare a real saved translation of the authorized Reader fixture in an isolated run."""

import argparse
import json
import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from backend.app import create_web_app
from backend.translation.service import configuration, make_batches
from backend.translation.worker import TranslationWorker
from scripts import reader_eval as runner
from scripts.day09_luna import load_key
from scripts.reader_eval_runtime import OWNER, connection, identity, reserved

FIXTURE = "light"
MAX_PHASE_TOKENS = 2_000_000


def accounting(db, job_id: str) -> dict:
    with db.connect() as c:
        rows = c.execute(
            """SELECT j.status,j.is_simulated,o.id AS operation_id,
               (SELECT count(*) FROM translated_blocks b WHERE b.job_id=j.id) AS completed_blocks,
               o.provider_reported_tokens,o.status AS ledger_status
               FROM translation_jobs j JOIN ai_operations o ON o.id=j.operation_id
               WHERE j.id=%s""",
            (job_id,),
        ).fetchone()
        batches = c.execute(
            """SELECT b.attempt_id,b.status,b.reported_tokens,a.verified_tokens
               FROM translation_batches b LEFT JOIN ai_attempts a ON a.id=b.attempt_id
               WHERE b.job_id=%s ORDER BY b.batch_number""",
            (job_id,),
        ).fetchall()
    return dict(job_id=job_id, **dict(rows), batches=[dict(batch) for batch in batches])


def provision(path, *, phase_spent: int, limit: int, send: bool) -> dict:
    plan = runner.open_plan(path)
    if plan["kind"] != "live_reader" or not {"R1-T01", "R1-P01"}.intersection(plan["cases"]):
        raise ValueError("The live plan must include a locked case requiring a saved translation")
    if identity(plan["provenance"]["frontend_build"]) != plan["provenance"]:
        raise ValueError("Backend identity does not match this Reader plan")
    if (path / "inflight.json").exists():
        raise ValueError("A chat case is reserved. Reconcile it before preparing translation")
    _, schema, target = connection(path)
    asset = runner.read(path / "assets.json")[FIXTURE]
    manifest, *_ = runner.suite()
    expected = manifest["assets"][FIXTURE]
    version = asset["document_version_id"]
    with psycopg.connect(target, row_factory=dict_row) as c:
        if c.execute("SELECT current_schema() AS name").fetchone()["name"] != schema:
            raise ValueError("Expected an isolated Reader schema")
        approved_version = c.execute(
            """SELECT 1 FROM document_versions
               WHERE id=%s AND owner_id=%s AND content_hash=%s AND version_number=%s AND status='ready'""",
            (version, OWNER, expected["sha256"], expected["version"]),
        ).fetchone()
        if not approved_version:
            raise ValueError("Unexpected PDF owner, hash or version")
        used = int(reserved(c))
        jobs = c.execute(
            """SELECT id,owner_id,document_version_id,status,is_simulated,scope,context
               FROM translation_jobs""",
        ).fetchall()
    if send:
        load_key(Path(os.environ["LOCALAPPDATA"]) / "LexoraDay09")
    os.environ.update(
        LEXORA_DATABASE_URL=target,
        LEXORA_ENV="test",
        LEXORA_AUTH_MODE="dev_idp",
        LEXORA_PRIVATE_STORAGE_DIR=str(path / "pdf-storage"),
        LEXORA_AI_PROVIDER_MODE="luna",
        LEXORA_AI_LUNA_MODEL_ID="gpt-6-luna",
        LEXORA_AI_LUNA_MODEL_VERIFIED="1" if send else "0",
        LEXORA_AI_ONLINE_BUDGET_TOKENS=str(plan["approved_tokens"]),
        LEXORA_VISION_ENABLED="0",
    )
    app = create_web_app()
    db = app.state.db
    receipt = path / "translation-receipt.json"
    try:
        if jobs:
            if len(jobs) != 1 or any(
                jobs[0][key] != value
                for key, value in {
                    "owner_id": OWNER,
                    "document_version_id": version,
                    "status": "completed",
                    "is_simulated": 0,
                    "scope": "full_document",
                    "context": "general",
                }.items()
            ):
                raise ValueError("A translation job already exists. Reconcile it without redispatch")
            evidence = verified_receipt(db, jobs[0]["id"])
            if not receipt.exists():
                runner.save(receipt, evidence)
            return evidence
        service = app.state.translation
        user = db.get_user_by_id(OWNER)
        quote = service.estimate(user, version)
        with db.connect() as c:
            blocks = service._blocks(c, OWNER, version, configuration())
        batches = make_batches(blocks, configuration())
        cost = quote["estimated_tokens"]
        allowed = min(limit, MAX_PHASE_TOKENS - phase_spent, plan["approved_tokens"] - used)
        preflight = dict(
            estimated_tokens=cost,
            maximum_additional_tokens=allowed,
            plan_ledger_used=used,
            blocks=len(blocks),
            batches=len(batches),
            provider="luna",
            model="gpt-6-luna",
        )
        if not send:
            return preflight
        if not quote["available"] or not batches or not 0 < cost <= allowed:
            raise ValueError("Translation unavailable or estimate exceeds the approved balance")
        if receipt.exists():
            raise ValueError("A translation receipt already exists. Reconcile it before any new dispatch")
        job = service.create(
            user,
            version,
            "reader-eval-saved-translation-v1",
            confirmed=True,
            estimate_id=quote["estimate_id"],
        )
        if job["reused"]:
            raise ValueError("Existing job or receipt. Reconcile without redispatch")
        worker = TranslationWorker(db, app.state.settings, app.state.ai_gateway)
        try:
            worker.process_one_job(max_batches=len(batches))
            evidence = verified_receipt(db, job["id"])
        finally:
            if not receipt.exists():
                runner.save(receipt, accounting(db, job["id"]))
        return evidence
    finally:
        db.close()


def verified_receipt(db, job_id: str) -> dict:
    evidence = accounting(db, job_id)
    batches = evidence["batches"]
    if (
        evidence["status"] != "completed"
        or evidence["is_simulated"]
        or evidence["ledger_status"] != "settled"
        or not evidence["completed_blocks"]
        or not batches
        or any(
            not batch["attempt_id"]
            or batch["status"] != "completed"
            or not batch["verified_tokens"]
            or batch["reported_tokens"] != batch["verified_tokens"]
            for batch in batches
        )
        or sum(batch["verified_tokens"] for batch in batches) != evidence["provider_reported_tokens"]
    ):
        raise ValueError("Translation was not completed and reconciled. Do not retry automatically")
    return evidence


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True)
    parser.add_argument("--phase-spent", type=int, required=True)
    parser.add_argument("--limit", type=int, required=True)
    parser.add_argument("--send", action="store_true")
    args = parser.parse_args()
    if not 0 <= args.phase_spent < MAX_PHASE_TOKENS or not 0 < args.limit <= MAX_PHASE_TOKENS:
        parser.error("Invalid phase spend or cap")
    result = provision(
        runner.directory(args.run), phase_spent=args.phase_spent, limit=args.limit, send=args.send
    )
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, FileNotFoundError) as exc:
        raise SystemExit(str(exc)) from exc
