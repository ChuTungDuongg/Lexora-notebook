"""Isolated Reader evaluation backend and read-only ledger receipt collection."""

import argparse
import inspect
import json
import os
import re
import subprocess
import sys
from collections import Counter
from contextlib import suppress
from pathlib import Path

import psycopg
import uvicorn
from fastapi import Request
from fastapi.responses import JSONResponse
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row

from backend.app import create_web_app
from backend.chat import content
from backend.config import _parse_bool
from backend.ingestion.worker import IngestionWorker
from backend.migrations import REVISIONS, migrate
from backend.qa.evidence import digest as source_digest
from backend.qa.evidence import load
from backend.qa.schemas import Selection
from scripts import reader_eval as runner
from scripts.chat_eval import fingerprint as candidate_digest
from scripts.day09_luna import KEY_NAME, load_key
from scripts.reader_eval_schema import Observation

OWNER = "usr_minh"
PORT = 8127


def connection(path):
    base = os.environ["LEXORA_READER_TEST_DATABASE_URL"]
    parsed = conninfo_to_dict(base)
    if (parsed.get("host"), parsed.get("port"), parsed.get("dbname")) != ("127.0.0.1", "15426", "chat_test"):
        raise ValueError("Expected isolated local chat_test on port 15426")
    schema = "reader_eval_" + path.name.removeprefix("reader-")
    return base, schema, make_conninfo(base, options=f"-csearch_path={schema}")


def identity(frontend_build):
    if not re.fullmatch(r"[0-9a-f]{64}", frontend_build):
        raise ValueError("Supply the SHA-256 for Neon's actual build")
    compose = _parse_bool(os.environ.get("LEXORA_CHAT_GROUNDED_COMPOSITION"), False)
    return dict(
        api_origin=f"http://127.0.0.1:{PORT}",
        frontend_build=frontend_build,
        backend_module=inspect.getfile(content),
        interpreter=sys.executable,
        git_sha=subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        dirty_digest=candidate_digest(),
        model="gpt-6-luna",
        reasoning="provider-default",
        flags="chat;scope;interactive;no-external-search;no-vision;no-analysis"
        + (";grounded-composition" if compose else ""),
        retrieval=runner.digest(Path("backend/chat/context.py")),
        prompt=content.PROMPT_VERSION,
        index=str(len(REVISIONS)),
        cache="disabled",
        ledger="isolated-postgres-local",
        translation="pre-existing per case only; online disabled",
    )


def version_for(c, scope, manifest):
    version = scope.get("document_version_id")
    row = c.execute(
        "SELECT content_hash,version_number FROM document_versions WHERE id=%s AND owner_id=%s AND status='ready'",
        (version, OWNER),
    ).fetchone()
    matches = [key for key, a in manifest["assets"].items() if row and row["content_hash"] == a["sha256"]]
    if len(matches) != 1:
        raise ValueError("PDF does not match an approved Reader asset")
    if matches[0] == "lab2" and row["version_number"] != 2:
        raise ValueError("Expected version 2 of the test document")
    return str(version), matches[0]


def normalize_scope(c, scope, manifest, anchor=None):
    version, asset = version_for(c, scope, manifest)
    result = dict(type=scope["type"], asset=asset)
    if scope.get("page_number"):
        result["page"] = scope["page_number"]
    if scope["type"] == "selection":
        selections = [Selection.model_validate(item) for item in scope.get("selection", [])]
        hits = load(c, version, selections, selected=True)
        pages = {hit["page_number"] for hit in hits}
        if (
            len(pages) != 1
            or not anchor
            or not any(runner.clean(anchor) in runner.clean(hit["excerpt"]) for hit in hits)
        ):
            raise ValueError("Selection anchor mismatch")
        result.update(page=pages.pop(), anchor=anchor)
    return result


def ready(config, path, value):
    target = path / "runtime-check.json"
    tmp = target.with_suffix(".new")
    tmp.write_text(json.dumps(dict(config, ledger_reserved=int(value))), encoding="utf-8")
    tmp.replace(target)


def reserved(c):
    return c.execute("""SELECT coalesce(sum(CASE WHEN status IN ('settled','released') THEN provider_reported_tokens
                       ELSE greatest(provider_reported_tokens,estimated_tokens) END),0) AS used
                       FROM ai_operations WHERE is_simulated=0""").fetchone()["used"]


def serve(path, plan, manifest, cases):
    live = plan["kind"].startswith("live")
    if live and plan["provenance"] != identity(plan["provenance"]["frontend_build"]):
        raise ValueError("Live runtime differs from pinned plan")
    cap = plan["approved_tokens"] if live else 0
    base, schema, url = connection(path)
    if live:
        load_key(Path(os.environ["LOCALAPPDATA"]) / "LexoraDay09")
    with psycopg.connect(base, autocommit=True) as c:
        c.execute(sql.SQL("CREATE SCHEMA IF NOT EXISTS {}").format(sql.Identifier(schema)))
    migrate(url)
    os.environ.update(
        LEXORA_DATABASE_URL=url,
        LEXORA_ENV="test",
        LEXORA_AUTH_MODE="dev_idp",
        LEXORA_COOKIE_SECURE="0",
        LEXORA_APP_BASE_URL="http://127.0.0.1:3127",
        LEXORA_PRIVATE_STORAGE_DIR=str(path / "pdf-storage"),
        LEXORA_CHAT_ENABLED="1",
        LEXORA_CHAT_SANDBOX="0",
        LEXORA_CHAT_MULTI_AGENT="0",
        LEXORA_CHAT_RESEARCH="off",
        LEXORA_VISION_ENABLED="0",
        LEXORA_CHAT_IMAGE_VERIFIED="0",
        LEXORA_AI_PROVIDER_MODE="luna" if live else "mock",
        LEXORA_AI_LUNA_MODEL_ID="gpt-6-luna",
        LEXORA_AI_LUNA_MODEL_VERIFIED="1" if live else "0",
        LEXORA_CHAT_ONLINE_BUDGET_TOKENS=str(cap),
        LEXORA_AI_ONLINE_BUDGET_TOKENS=str(cap),
    )
    app = create_web_app(seed_dev_data=True)
    ingestion = IngestionWorker(app.state.db, app.state.library.storage)
    # Scope the larger plan to the disposable evaluation account only.
    with app.state.db.transaction() as c:
        c.execute("UPDATE users SET plan_code='ultra' WHERE id=%s", (OWNER,))
    config = dict(
        isolated=True,
        credential_present=bool(live and os.environ.get(KEY_NAME)),
        provider=app.state.settings.ai_provider_mode,
        model=app.state.chat.provider.model("lexora_ai"),
        workers=1,
        app_cache_enabled=False,
        ledger_cap=cap,
        provenance=plan["provenance"],
    )
    with app.state.db.connect() as c:
        ready(config, path, reserved(c))

    @app.middleware("http")
    async def isolate(request: Request, call_next):
        route = request.url.path
        if request.method == "POST":
            if (
                "translation" in route
                or route.startswith(("/api/qa", "/api/ai", "/api/vision", "/api/admin"))
                or route.endswith("/decisions")
                or route.endswith("/retry")
            ):
                return JSONResponse(
                    {"detail": "This Reader run permits chat and unbilled ingestion only"}, 403
                )
            if re.fullmatch(r"/api/notebooks/[^/]+/documents", route):
                await request.body()
                form = await request.form()
                if form.get("auto_translate") != "false":
                    return JSONResponse({"detail": "Reader uploads require auto_translate=false"}, 403)
                response = await call_next(request)
                if response.status_code < 300:
                    ingestion.process_one_job()
                return response
            if live and re.fullmatch(r"/api/chat/conversations/[0-9a-f]{32}/turns", route):
                try:
                    active = runner.read(path / "inflight.json")
                    case = cases[active["case_id"]]
                    payload = await request.json()
                    if (
                        active["fingerprint"] != plan["fingerprint"]
                        or payload.get("mode", "standard") != "standard"
                        or any(
                            payload.get(k)
                            for k in ("attachment_ids", "external_search", "feedback", "analysis")
                        )
                    ):
                        raise ValueError("Live scope violation")
                    with app.state.db.transaction() as c:
                        c.execute("SELECT pg_advisory_xact_lock(260050)")
                        dest = path / "submitted" / case.id
                        submitted = [
                            i for i in range(1, len(case.turns) + 1) if (dest / f"{i}.json").exists()
                        ]
                        index = len(submitted)
                        if index >= len(case.turns):
                            raise ValueError("Case already submitted")
                        if index and not (dest / f"{index}.terminal.json").exists():
                            raise ValueError("Prior turn has not been reconciled")
                        turn = case.turns[index]
                        scope = normalize_scope(c, payload["scope"], manifest, turn.scope.anchor)
                        if scope != turn.scope.model_dump(exclude_none=True) or payload["text"] != turn.query:
                            raise ValueError("Wrong planned prompt or Reader scope")
                        version, _ = version_for(c, payload["scope"], manifest)
                        translation = c.execute(
                            """SELECT true AS found FROM translation_jobs WHERE document_version_id=%s
                            AND owner_id=%s AND status='completed' AND is_simulated=0 LIMIT 1""",
                            (version, OWNER),
                        ).fetchone()
                        if (
                            case.setup.translation == "saved"
                            and not translation
                            or case.setup.translation == "absent"
                            and translation
                        ):
                            raise ValueError("Translation precondition not met")
                        if runner.preflight(plan, dict(config, ledger_reserved=int(reserved(c))), 0):
                            raise ValueError("Budget or provider check failed")
                        runner.save(
                            dest / f"{index + 1}.json",
                            dict(
                                conversation=route.split("/")[-2],
                                prompt_digest=runner.fingerprint(turn.query),
                            ),
                        )
                except (KeyError, ValueError, FileNotFoundError, FileExistsError):
                    return JSONResponse({"detail": "Reader plan blocked this live submission"}, 409)
                return await call_next(request)
        response = await call_next(request)
        if live and request.method == "GET" and re.fullmatch(r"/api/chat/runs/[0-9a-f]{32}", route):
            checkpoint_turn(app, path, route.split("/")[-1])
        return response

    uvicorn.run(app, host="127.0.0.1", port=PORT, access_log=False, workers=1)


def checkpoint_turn(app, path, rid):
    """Mark only a matching, terminal turn. The marker permits the next message, never a retry."""
    active_file = path / "inflight.json"
    if not active_file.is_file():
        return
    active = runner.read(active_file)
    dest = path / "submitted" / active["case_id"]
    with app.state.db.connect() as c:
        row = c.execute(
            """SELECT r.conversation_id,r.state,m.body FROM chat_runs r JOIN chat_messages m ON r.id=m.run_id
            AND m.role='user' WHERE r.id=%s AND r.owner_id=%s""",
            (rid, OWNER),
        ).fetchone()
        if row is None or row["state"] not in ("completed", "insufficient_evidence"):
            return
        for entry in sorted(dest.glob("[0-9].json")):
            expected = runner.read(entry)
            marker = entry.with_suffix(".terminal.json")
            if not marker.exists() and expected == dict(
                conversation=row["conversation_id"], prompt_digest=runner.fingerprint(row["body"])
            ):
                with suppress(FileExistsError):
                    runner.save(marker, dict(run_id=rid))
                return


def delivered(c, rid, manifest):
    message = c.execute(
        "SELECT blocks FROM chat_messages WHERE run_id=%s AND role='assistant'", (rid,)
    ).fetchone()
    blocks = [content.safe_block(block) for block in message["blocks"]] if message else []
    ids = {ref for block in blocks for ref in block["citation_ids"]}
    sources = []
    for ref in c.execute(
        "SELECT * FROM chat_sources WHERE run_id=%s AND id=ANY(%s)",
        (rid, list(ids)),
    ).fetchall():
        ver, asset = version_for(c, {"document_version_id": ref["version_id"]}, manifest)
        hits = load(c, ver, [Selection.model_validate(ref["ref"])])
        if len(hits) != 1 or source_digest(hits[0]) != ref["digest"]:
            raise ValueError("Citation no longer resolves to its pinned source")
        hit = hits[0]
        sources.append(dict(asset=asset, page=hit["page_number"], anchor=hit["excerpt"], opened=False))
    if len(sources) != len(ids):
        raise ValueError("Missing server citation")
    return dict(
        delivered_blocks=[dict(kind=kind, count=n) for kind, n in Counter(b["kind"] for b in blocks).items()],
        source_citations=sources,
    )


def collect(path, plan, manifest, case):
    if not plan["kind"].startswith("live"):
        raise ValueError("Ledger receipts here are for live runs")
    active = runner.read(path / "inflight.json")
    if active["case_id"] != case.id or active["fingerprint"] != plan["fingerprint"]:
        raise ValueError("No matching reservation")
    obs = runner.lookup(path, "observations", case.id, Observation)
    if not obs or obs.kind != plan["kind"]:
        raise ValueError("No matching browser observation")
    _, schema, url = connection(path)
    turns = []
    with psycopg.connect(url, row_factory=dict_row) as c:
        if c.execute("SELECT current_schema() AS s").fetchone()["s"] != schema:
            raise ValueError("Unexpected ledger schema")
        for request, ui in zip(case.turns, obs.turns, strict=False):
            r = c.execute(
                """SELECT r.*, m.id AS turn_id, m.body FROM chat_runs r JOIN chat_messages m ON r.id=m.run_id
                AND m.role='user' WHERE r.id=%s AND r.owner_id=%s""",
                (ui.run_id, OWNER),
            ).fetchone()
            if not r or r["body"] != request.query or r["state"] in ("pending", "running"):
                raise ValueError("Server turn is missing or in flight")
            receipt = c.execute(
                """SELECT a.id,o.id AS operation_id,a.status,o.provider_input_tokens AS input_tokens,
                o.provider_output_tokens AS output_tokens,a.verified_tokens AS provider_tokens,
                t.cached_tokens AS cached_input_tokens,t.elapsed_ms AS wall_ms,t.prompt_version,
                o.status AS operation_status,o.is_simulated,
                EXISTS(SELECT 1 FROM ai_usage_events u WHERE u.attempt_id=a.id AND u.is_final=1) AS final_usage
                FROM chat_meter t JOIN ai_operations o ON t.operation_id=o.id
                JOIN ai_attempts a ON a.operation_id=o.id WHERE t.run_id=%s
                ORDER BY a.attempt_number""",
                (ui.run_id,),
            ).fetchall()
            attempts = [
                dict(
                    id=x["id"],
                    operation_id=x["operation_id"],
                    status=x["status"]
                    if x["operation_status"] == "settled" and x["final_usage"]
                    else "unknown",
                    input_tokens=x["input_tokens"],
                    output_tokens=x["output_tokens"],
                    provider_tokens=x["provider_tokens"],
                    cached_input_tokens=x["cached_input_tokens"],
                )
                for x in receipt
            ]
            if any(x["prompt_version"] != plan["provenance"]["prompt"] for x in receipt):
                raise ValueError("Observed prompt version changed")
            turns.append(
                dict(
                    index=ui.index,
                    turn_id=r["turn_id"],
                    run_id=r["id"],
                    conversation_id=r["conversation_id"],
                    scope=normalize_scope(c, r["scope"], manifest, request.scope.anchor),
                    status=r["state"],
                    mode=r["options"]["mode"],
                    provider="mock" if r["simulated"] else "luna",
                    model=r["model"],
                    simulated=r["simulated"],
                    application_cache=False,
                    wall_ms=sum(x["wall_ms"] or 0 for x in receipt),
                    attempts=attempts,
                    **delivered(c, r["id"], manifest),
                )
            )
        if any(a["status"] != "settled" for turn in turns for a in turn["attempts"]):
            raise ValueError("NEEDS_REVIEW: Unresolved ledger, leave reservation intact")
        if len(turns) != len(case.turns):
            raise ValueError("NEEDS_REVIEW: Incomplete browser/server correlation")
        result = dict(
            schema="reader-receipt.v1",
            case_id=case.id,
            fingerprint=plan["fingerprint"],
            provenance=plan["provenance"],
            turns=turns,
        )
        runner.save(path / "receipts" / f"{case.id}.json", result)
        ready(runner.read(path / "runtime-check.json"), path, reserved(c))
    # Receipt publication is the durable settlement marker. Release only its own case lock.
    (path / "inflight.json").unlink()
    print(f"Reconciled {case.id} with {sum(len(t['attempts']) for t in turns)} provider attempts.")


def catalog(path, manifest):
    _, schema, url = connection(path)
    result = {}
    with psycopg.connect(url, row_factory=dict_row) as c:
        if c.execute("SELECT current_schema() AS s").fetchone()["s"] != schema:
            raise ValueError("Unexpected Reader schema")
        for key, asset in manifest["assets"].items():
            rows = c.execute(
                """SELECT v.id AS document_version_id,v.document_id,d.notebook_id,d.title
                FROM document_versions v JOIN documents d on d.id=v.document_id
                WHERE v.owner_id=%s AND v.content_hash=%s AND v.version_number=%s
                AND v.status='ready' AND d.status='ready'""",
                (OWNER, asset["sha256"], asset["version"]),
            ).fetchall()
            if len(rows) > 1:
                raise ValueError(f"Use a single ready copy of Reader asset {key}")
            if rows:
                result[key] = rows[0]
    runner.save(path / "assets.json", result)
    print(json.dumps(dict(ready=sorted(result), missing=sorted(set(manifest["assets"]) - result.keys()))))


def validate_partial(plan, case, active, observation, submitted, rows):
    if (
        plan["kind"] != "live_reader"
        or active["case_id"] != case.id
        or active["fingerprint"] != plan["fingerprint"]
        or observation.kind != plan["kind"]
        or observation.fingerprint != plan["fingerprint"]
        or not 0 < len(rows) == len(submitted) < len(case.turns)
        or rows[-1]["state"] != "failed"
    ):
        raise ValueError("Reservation is not a proven terminal partial journey")
    if len(observation.turns) != len(case.turns) or any(
        turn.run_id or turn.status != "error" or turn.turn_id not in (None, f"turn_{turn.index}")
        for turn in observation.turns[len(rows) :]
    ):
        raise ValueError("An unaccounted browser turn exists")
    for index, row in enumerate(rows):
        turn = observation.turns[index]
        if (
            submitted[index]
            != {
                "conversation": row["conversation_id"],
                "prompt_digest": runner.fingerprint(case.turns[index].query),
            }
            or row["body"] != case.turns[index].query
            or (turn.run_id, turn.turn_id, turn.conversation_id, turn.status)
            != (row["run_id"], row["turn_id"], row["conversation_id"], row["state"])
            or (index < len(rows) - 1 and row["state"] not in ("completed", "insufficient_evidence"))
            or row["is_simulated"]
            or row["model"] != plan["provenance"]["model"]
            or row["prompt_version"] != plan["provenance"]["prompt"]
            or row["ledger_status"] != "settled"
            or row["attempt_status"] != "settled"
            or row["idempotent_run"] != row["run_id"]
            or row["final_usage"] != 1
            or not row["settled_tokens"] > 0
            or row["settled_tokens"] != row["verified_tokens"]
            or row["settled_tokens"] != row["input_tokens"] + row["output_tokens"]
        ):
            raise ValueError("Submitted turn, idempotency record or finalized usage does not match")
    if len({r["attempt_id"] for r in rows}) != len(rows) or len({r["operation_id"] for r in rows}) != len(
        rows
    ):
        raise ValueError("Duplicate charge or operation")


def reconcile_partial(path, plan, manifest, case):
    """Archive a failed journey's case hold without mutating its billing or observations."""
    live = path / "inflight.json"
    archive = path / "reconciliations" / f"{case.id}.inflight.json"
    audit = archive.with_name(f"{case.id}.json")
    _, schema, url = connection(path)
    with psycopg.connect(url, row_factory=dict_row) as c:
        if c.execute("SELECT current_schema() AS s").fetchone()["s"] != schema:
            raise ValueError("Unexpected ledger schema")
        c.execute("SELECT pg_advisory_xact_lock(260050)")
        if archive.exists() and not audit.exists():
            raise ValueError("Archived reservation missing reconciliation")
        source = archive if archive.exists() else live
        active = runner.read(source)
        files = sorted((path / "submitted" / case.id).glob("[0-9]*.json"))
        inputs = [
            runner.read(f)
            for f in files
            if f.name.endswith(".json") and not f.name.endswith(".terminal.json")
        ]
        if not inputs:
            raise ValueError("No submitted turn to reconcile")
        obs = runner.lookup(path, "observations", case.id, Observation)
        if not obs:
            raise ValueError("Missing browser observation")
        rows = c.execute(
            """SELECT r.id AS run_id,r.conversation_id,r.state,r.reason,r.model,r.scope,
               m.id AS turn_id,m.body,o.id AS operation_id,t.prompt_version,o.is_simulated,
               o.status AS ledger_status,o.provider_reported_tokens AS settled_tokens,
               o.provider_input_tokens AS input_tokens,o.provider_output_tokens AS output_tokens,
               a.id AS attempt_id,a.status AS attempt_status,a.verified_tokens,
               q.resource AS idempotent_run,
               (SELECT count(*) FROM ai_usage_events u WHERE u.attempt_id=a.id AND u.is_final=1) AS final_usage
               FROM chat_runs r JOIN chat_messages m ON m.run_id=r.id AND m.role='user'
               LEFT JOIN chat_meter t ON t.run_id=r.id LEFT JOIN ai_operations o ON o.id=t.operation_id
               LEFT JOIN ai_attempts a ON a.operation_id=o.id
               LEFT JOIN chat_requests q ON q.owner_id=r.owner_id AND q.key=o.idempotency_key
               WHERE r.owner_id=%s AND r.conversation_id=%s ORDER BY m.position""",
            (OWNER, inputs[0]["conversation"]),
        ).fetchall()
        validate_partial(plan, case, active, obs, inputs, rows)
        for spec, row in zip(case.turns, rows, strict=False):
            if normalize_scope(c, row["scope"], manifest, spec.scope.anchor) != spec.scope.model_dump(
                exclude_none=True
            ):
                raise ValueError("Submitted scope differs from case plan")
        settled = sum(row["settled_tokens"] for row in rows)
        result = {
            "case_id": case.id,
            "fingerprint": plan["fingerprint"],
            "inflight_sha256": runner.digest(source),
            "observation_sha256": runner.digest(path / "observations" / f"{case.id}.json"),
            "reconciled_turns": [
                {
                    key: row[key]
                    for key in (
                        "run_id",
                        "turn_id",
                        "state",
                        "reason",
                        "operation_id",
                        "attempt_id",
                        "input_tokens",
                        "output_tokens",
                        "settled_tokens",
                    )
                }
                for row in rows
            ],
            "not_submitted": len(case.turns) - len(rows),
            "charged_tokens": settled,
            "unused_case_reservation": active["reserved_tokens"] - settled,
        }
        if result["unused_case_reservation"] < 0:
            raise ValueError("Charges exceed case reservation")
        if audit.exists():
            if runner.read(audit) != result:
                raise ValueError("Reconciliation facts changed")
        else:
            runner.save(audit, result)
        if source == live:
            ready(runner.read(path / "runtime-check.json"), path, reserved(c))
            live.rename(archive)
    return result


def main():
    parser = argparse.ArgumentParser()
    subs = parser.add_subparsers(dest="command", required=True)
    identify = subs.add_parser("identify")
    identify.add_argument("--frontend-build", required=True)
    for command in ("serve", "collect", "catalog", "reconcile-partial"):
        sub = subs.add_parser(command)
        sub.add_argument("--run", required=True)
        if command in ("collect", "reconcile-partial"):
            sub.add_argument("--case", required=True)
    args = parser.parse_args()
    if args.command == "identify":
        result = identity(args.frontend_build)
        runner.save(runner.RUNS / "reader-runtime.json", result)
        print("Saved reader-runtime.json")
        return
    manifest, cases, _, _, _ = runner.suite()
    path = runner.directory(args.run)
    plan = runner.open_plan(path)
    if args.command == "serve":
        serve(path, plan, manifest, cases)
    elif args.command == "catalog":
        catalog(path, manifest)
    elif args.command == "reconcile-partial":
        print(json.dumps(reconcile_partial(path, plan, manifest, cases[args.case])))
    else:
        collect(path, plan, manifest, cases[args.case])


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, FileNotFoundError, FileExistsError) as exc:
        raise SystemExit(str(exc)) from exc
