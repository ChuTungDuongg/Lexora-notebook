"""Reader-only evaluation. No product dispatch and no DEV or heldout paths."""

import argparse
import json
import math
import os
import re
from collections import Counter
from hashlib import sha256
from pathlib import Path
from statistics import median
from uuid import uuid4

import pymupdf

from scripts.reader_eval_schema import Case, Observation, Oracle, Receipt

REPO = Path(__file__).resolve().parents[1]
ROOT = REPO / "eval/reader/v1"
RUNS = Path.home() / ".lexora-eval" / "reader-v1"
PROVENANCE = {
    "api_origin",
    "frontend_build",
    "backend_module",
    "interpreter",
    "git_sha",
    "dirty_digest",
    "model",
    "reasoning",
    "flags",
    "retrieval",
    "prompt",
    "index",
    "cache",
    "ledger",
    "translation",
}
REQUIRED_FILES = {
    "inputs.json",
    "oracle.json",
    "rubric.json",
    "fixtures.json",
    "smoke-10.json",
    "schemas.json",
    "calibration.json",
}
ASSET_PATHS = {
    "light": "sample.pdf",
    "market": "docs/samples/market-days.pdf",
    **{key: f"eval/reader/v1/assets/{key}.pdf" for key in ("water", "survey", "lab", "lab2")},
}
VI_MARKS = re.compile("[ăâđêôơưàảãáạèẻẽéẹìỉĩíịòỏõóọùủũúụỳỷỹýỵặậệộợựếấốớứễẫỗỡữềầồờừểẩổởửắằẳẵ]")
STAGES = (
    "scope",
    "routing",
    "retrieval",
    "schema",
    "generation",
    "verification",
    "render",
    "oracle",
)


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def fingerprint(value):
    return sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


def save(path, value):
    # Exclusive publish via a same-directory hardlink. Interrupted writes never look complete.
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        with temp.open("xb") as handle:
            handle.write((json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode())
            handle.flush()
            os.fsync(handle.fileno())
        path.hardlink_to(temp)
    finally:
        temp.unlink(missing_ok=True)


def clean(text):
    return " ".join(text.replace("\ufffd", " ").replace("\u00ad", "-").replace("\ua78f", "·").split())


def suite(check_pages=False):
    manifest = read(ROOT / "manifest.json")
    if (
        manifest["dataset"] != "reader-50.v1"
        or manifest["count"] != 50
        or manifest["heldout"] != "OWNER_EMBARGO"
        or set(manifest["files"]) != REQUIRED_FILES
        or {k: v["path"] for k, v in manifest["assets"].items()} != ASSET_PATHS
    ):
        raise ValueError("Unexpected Reader manifest")
    for name, checksum in manifest["files"].items():
        if (ROOT / name).resolve().parent != ROOT or digest(ROOT / name) != checksum:
            raise ValueError(f"Changed Reader input: {name}")
    pages = {}
    for key, data in manifest["assets"].items():
        path = REPO / ASSET_PATHS[key]
        if path.resolve() != path or digest(path) != data["sha256"]:
            raise ValueError(f"Changed Reader PDF: {key}")
        if check_pages:
            with pymupdf.open(path) as doc:
                if doc.page_count != data["pages"]:
                    raise ValueError(f"Unexpected page count: {key}")
                pages[key] = [clean(page.get_text()) for page in doc]
    cases = {case.id: case for row in read(ROOT / "inputs.json") if (case := Case.model_validate(row))}
    refs = {oracle.id: oracle for row in read(ROOT / "oracle.json") if (oracle := Oracle.model_validate(row))}
    rubric, smoke = read(ROOT / "rubric.json"), read(ROOT / "smoke-10.json")
    if (
        len(cases) != 50
        or len(refs) != 50
        or cases.keys() != refs.keys()
        or Counter(c.group for c in cases.values()) != rubric["groups"]
        or len(set(smoke)) != 10
        or not set(smoke) <= cases.keys()
        or sum(len(c.turns) > 1 for c in cases.values()) < 15
        or sum(len(c.tags) > 1 for c in cases.values()) < 20
        or sum(c.setup.mode == "missing_credentials" for c in cases.values()) != 1
    ):
        raise ValueError("Unexpected Reader membership")
    for key, case in cases.items():
        for turn in case.turns:
            if (
                turn.scope.asset not in ASSET_PATHS
                or (turn.scope.page or 1) > manifest["assets"][turn.scope.asset]["pages"]
            ):
                raise ValueError(f"Invalid scope: {key}")
        if check_pages:
            for fact in refs[key].facts:
                if clean(fact.anchor) not in pages[fact.asset][fact.page - 1]:
                    raise ValueError(f"Oracle source missing: {key}")
    return manifest, cases, refs, rubric, smoke


def select(cases, smoke, cohort, ids, group):
    if any(key not in cases for key in ids):
        raise ValueError("Unknown Reader case")
    chosen = list(smoke) if cohort == "smoke" else list(cases)
    chosen = [key for key in chosen if (not ids or key in ids) and (not group or cases[key].group == group)]
    if not chosen:
        raise ValueError("No Reader cases match the selection")
    return chosen


def budget_for(keys, refs, rate_input=None, rate_output=None):
    budget = {
        k: sum(getattr(refs[key].budget, k) for key in keys)
        for k in ("calls", "input_tokens", "output_tokens")
    }
    budget["ceiling_tokens"] = budget["input_tokens"] + budget["output_tokens"]
    budget["largest_case_reservation"] = max(
        (refs[key].budget.input_tokens + refs[key].budget.output_tokens for key in keys),
        default=0,
    )
    budget["ocr_translation_vision_calls"] = 0
    budget["judge_calls_full_with_calibration_repeat"] = 11
    budget["estimate"] = None
    if rate_input is not None and rate_output is not None:
        if not all(math.isfinite(x) and x >= 0 for x in (rate_input, rate_output)):
            raise ValueError("Provide nonnegative prices per million")
        budget["estimate"] = (
            rate_input * budget["input_tokens"] + rate_output * budget["output_tokens"]
        ) / 1_000_000
    return budget


def directory(name):
    if not re.fullmatch(r"reader-[0-9a-f]{32}", name):
        raise ValueError("Invalid Reader run name")
    path = RUNS / name
    if path.resolve() != path:
        raise ValueError("Unexpected Reader run path")
    return path


def make_plan(keys, kind, provenance, budget, approved=0, authorization=""):
    if kind in ("live_reader", "live_api"):
        # Cases run serially. Permit also checks actual ledger usage plus the next case hold.
        minimum = budget.get("largest_case_reservation", budget["ceiling_tokens"])
        if approved <= 0 or approved < minimum or not authorization.strip():
            raise ValueError("BLOCKED: Explicit campaign approval and shared token budget required")
        if (
            set(provenance) != PROVENANCE
            or not all(provenance.values())
            or provenance["model"] != "gpt-6-luna"
            or not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", provenance["git_sha"])
            or not re.fullmatch(r"[0-9a-f]{64}", provenance["dirty_digest"])
            or provenance["cache"] != "disabled"
            or not re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):[0-9]{2,5}", provenance["api_origin"])
        ):
            raise ValueError("BLOCKED: Incomplete isolated live provenance")
    elif approved or authorization:
        raise ValueError("Offline and replay have zero live budget")
    return dict(
        schema="reader-plan.v1",
        kind=kind,
        cases=keys,
        dataset=digest(ROOT / "manifest.json"),
        provenance=provenance,
        budget=budget,
        approved_tokens=approved,
        authorization=authorization,
    )


def open_plan(path):
    plan = read(path / "plan.json")
    known = {row["id"] for row in read(ROOT / "inputs.json")}
    if (
        plan["dataset"] != digest(ROOT / "manifest.json")
        or plan["kind"] not in ("offline", "replay", "live_api", "live_reader")
        or not plan["cases"]
        or not set(plan["cases"]) <= known
        or len(plan["cases"]) != len(set(plan["cases"]))
        or plan["fingerprint"] != fingerprint({k: v for k, v in plan.items() if k != "fingerprint"})
    ):
        raise ValueError("Reader plan fingerprint mismatch")
    return plan


def preflight(plan, config, case_budget):
    """Validate public runtime flags without reading, sending, or logging the actual credential."""
    required = {
        "isolated",
        "credential_present",
        "provider",
        "model",
        "workers",
        "app_cache_enabled",
        "ledger_cap",
        "ledger_reserved",
        "provenance",
    }
    if set(config) != required or config["provenance"] != plan["provenance"]:
        return "UNVERIFIED_RUNTIME"
    if config["credential_present"] is not True:
        return "MISSING_CREDENTIALS"
    if (
        config["isolated"] is not True
        or config["provider"] != "luna"
        or config["model"] != "gpt-6-luna"
        or config["app_cache_enabled"] is not False
        or type(config["workers"]) is not int
        or config["workers"] != 1
    ):
        return "NOT_LIVE_CONFIGURATION"
    cap, reserved = config["ledger_cap"], config["ledger_reserved"]
    if type(cap) is not int or type(reserved) is not int or min(cap, reserved) < 0:
        return "UNVERIFIED_LEDGER"
    if cap > plan["approved_tokens"] or reserved + case_budget > cap:
        return "INSUFFICIENT_BUDGET"
    return None


def permit(path, plan, case, oracle, config):
    if not plan["kind"].startswith("live") or case.id not in plan["cases"] or not case.turns:
        raise ValueError("BLOCKED: Not an approved live Reader journey")
    active = path / "inflight.json"
    if active.exists():
        raise ValueError("NEEDS_REVIEW: Confirm the previous attempt before assuming it never ran")
    if (path / "observations" / f"{case.id}.json").exists() or (
        path / "receipts" / f"{case.id}.json"
    ).exists():
        raise ValueError("BLOCKED: Use saved observations; duplicate live submission refused")
    total = oracle.budget.input_tokens + oracle.budget.output_tokens
    failure = preflight(plan, config, total)
    if failure:
        raise ValueError(f"BLOCKED: {failure}")
    token = dict(case_id=case.id, fingerprint=plan["fingerprint"], reserved_tokens=total, workers=1)
    save(active, token)
    return token


def joined(observation, receipt, plan):
    issues = []
    if receipt is None:
        return ["missing_server_receipt"]
    if (receipt.case_id, receipt.fingerprint, receipt.provenance) != (
        observation.case_id,
        observation.fingerprint,
        plan["provenance"],
    ):
        return ["receipt_identity_mismatch"]
    if len(receipt.turns) != len(observation.turns):
        issues.append("receipt_turn_count")
    attempts, operations = set(), set()
    for ui, server in zip(observation.turns, receipt.turns, strict=False):
        fields = ("index", "turn_id", "run_id", "conversation_id", "status")
        if any(getattr(ui, key) != getattr(server, key) for key in fields) or (
            ui.scope.model_dump() != server.scope.model_dump()
        ):
            issues.append("receipt_turn_mismatch")
        if plan["kind"].startswith("live") and (
            server.simulated
            or server.provider != "luna"
            or server.model != "gpt-6-luna"
            or server.application_cache
            or not server.attempts
        ):
            issues.append("fake_live")
        if server.delivered_blocks is None or server.source_citations is None:
            issues.append("missing_server_source_snapshot")
        else:
            delivered = Counter()
            rendered = Counter()
            for block in server.delivered_blocks:
                if block.kind != "text":
                    delivered[block.kind] += block.count
            for block in ui.blocks:
                if block.kind != "text":
                    rendered[block.kind] += block.count
            if delivered - rendered:
                issues.append("ui_dropped_api_block")
            for citation in ui.citations:
                if citation.opened and not (citation.asset and citation.page and citation.anchor):
                    issues.append("unverified_citation_location")
                elif citation.opened and not any(
                    citation.asset == ref.asset
                    and citation.page == ref.page
                    and clean(citation.anchor or "") in clean(ref.anchor or "")
                    for ref in server.source_citations
                ):
                    issues.append("unauthorized_scope")
        for attempt in server.attempts:
            if attempt.id in attempts or attempt.operation_id in operations:
                issues.append("unexpected_charge")
            attempts.add(attempt.id)
            operations.add(attempt.operation_id)
            if (
                attempt.status != "settled"
                or attempt.provider_tokens != attempt.input_tokens + attempt.output_tokens
                or attempt.provider_tokens <= 0
                or (attempt.cached_input_tokens or 0) > attempt.input_tokens
            ):
                issues.append("ledger_unresolved")
    return issues


def measure(case, oracle, observation, receipt, plan):
    """Fail on missing behavior. Leave semantic judgment to the blind layer."""
    if observation is None:
        return "NOT_RUN", ["no_observation"]
    if (observation.case_id, observation.fingerprint) != (case.id, plan["fingerprint"]):
        return "UNVERIFIED", ["wrong_candidate_fingerprint"]
    if observation.kind != plan["kind"]:
        return "FAIL", ["fake_live" if plan["kind"].startswith("live") else "wrong_evidence_kind"]
    if plan["kind"] == "live_api":
        issues = joined(observation, receipt, plan)
        return ("FAIL" if "fake_live" in issues else "UNVERIFIED"), issues or ["reader_render_unverified"]
    issues = joined(observation, receipt, plan) if plan["kind"] == "live_reader" else []
    if set(issues) & {"fake_live", "unexpected_charge"}:
        return "FAIL", sorted(set(issues))
    if case.setup.mode == "missing_credentials":
        return "UNVERIFIED", ["preflight_requires_separate_negative_record"]
    if len(observation.turns) != len(case.turns):
        return "FAIL", sorted(set([*issues, "turn_count"]))
    if len({turn.conversation_id for turn in observation.turns}) != 1:
        return "FAIL", ["wrong_conversation"]
    if len({turn.run_id for turn in observation.turns}) != len(case.turns):
        return "FAIL", ["reused_run"]
    blocks, actions = Counter(), Counter()
    opened = []
    for index, (request, turn) in enumerate(zip(case.turns, observation.turns, strict=True), 1):
        if not turn.scope.asset:
            issues.append("unverified_sent_scope")
        elif turn.scope.model_dump() != request.scope.model_dump() or turn.index != index:
            issues.append("unauthorized_scope")
        if not (turn.conversation_id and turn.turn_id and turn.run_id):
            issues.append("missing_turn_identity")
        if turn.status not in ("completed", "insufficient_evidence") or turn.browser_errors:
            issues.append("terminal_or_browser_failure")
        text = clean(turn.rendered_text)
        if not text:
            issues.append("render_missing")
        if (
            oracle.checks.language
            and (request.locale or case.locale) == "vi"
            and text
            and not VI_MARKS.search(text.lower())
        ):
            issues.append("wrong_language")
        if oracle.checks.plain_explanation and text and len(text.split()) < 12:
            issues.append("no_explanation")
        if (
            oracle.checks.plain_explanation
            and text
            and any(clean(fact.anchor) == text for fact in oracle.facts)
        ):
            issues.append("extract_only")
        for citation in turn.citations:
            if not (citation.asset and citation.page and citation.anchor):
                if citation.opened:
                    issues.append("unverified_citation_location")
                continue
            if (
                citation.asset != turn.scope.asset
                or turn.scope.page is not None
                and citation.page != turn.scope.page
                or turn.scope.anchor
                and clean(citation.anchor) not in clean(turn.scope.anchor)
            ):
                issues.append("unauthorized_scope")
            if citation.opened and citation.anchor.strip():
                opened.append(citation.page)
        for item in turn.blocks:
            blocks[item.kind] += item.count
        for action in turn.actions:
            if action.passed and action.actual.strip():
                actions[action.name] += 1
            elif action.name in oracle.checks.actions:
                issues.append(f"action_failed:{action.name}")
    for name, count in oracle.checks.blocks.items():
        if blocks[name] != count:
            issues.append(f"block_count:{name}")
    for name in oracle.checks.actions:
        minimum = oracle.checks.blocks.get(
            {"answer_quiz": "quick_check", "reveal_flashcard": "flashcard"}.get(name, ""), 1
        )
        if actions[name] < minimum:
            issues.append(f"action_missing:{name}")
    if oracle.checks.cite and not opened:
        issues.append("citation_not_opened")
    if oracle.minimum_fact_coverage is not None and any(
        not set(section).intersection(opened) for section in oracle.summary_sections
    ):
        issues.append("summary_section_missing")
    if receipt and sum(len(turn.attempts) for turn in receipt.turns) > oracle.budget.calls:
        issues.append("unexpected_charge")
    if issues:
        status = (
            "UNVERIFIED"
            if set(issues)
            <= {
                "missing_server_receipt",
                "receipt_identity_mismatch",
                "ledger_unresolved",
                "missing_server_source_snapshot",
            }
            else "FAIL"
        )
        return status, sorted(set(issues))
    return ("NEEDS_REVIEW", ["semantic_judgment_pending"]) if plan["kind"] == "live_reader" else ("PASS", [])


def negative_preflight():
    plan = dict(provenance={}, approved_tokens=0)
    config = dict(
        isolated=True,
        credential_present=False,
        provider="luna",
        model="gpt-6-luna",
        workers=1,
        app_cache_enabled=False,
        ledger_cap=0,
        ledger_reserved=0,
        provenance={},
    )
    return dict(status="PASS", reason=preflight(plan, config, 0), attempts=0, tokens=0)


def record(path, plan, raw):
    observation = Observation.model_validate(raw)
    if observation.case_id not in plan["cases"] or observation.fingerprint != plan["fingerprint"]:
        raise ValueError("Observation case or fingerprint mismatch")
    dest = path / "observations" / f"{observation.case_id}.json"
    if dest.exists():
        if read(dest) != raw:
            raise ValueError("Saved observation is immutable")
        return
    if any(
        len(turn.rendered_text) > 32000
        or any(
            Path(name).is_absolute() or ":" in name or ".." in re.split(r"[/\\]", name)
            for name in turn.evidence
        )
        for turn in observation.turns
    ):
        raise ValueError("Unexpected observation content or evidence path")
    save(dest, raw)


def lookup(path, partition, key, cls=None):
    target = path / partition / f"{key}.json"
    if not target.is_file():
        return None
    if target.resolve() != target:
        raise ValueError("Unexpected Reader artifact link")
    obj = read(target)
    return cls.model_validate(obj) if cls else obj


def human_report(path):
    target = path / "human.json"
    if not target.is_file():
        return dict(status="PENDING_HUMAN", judged=0, required=15)
    if target.resolve() != target:
        raise ValueError("Unexpected human evaluation path")
    data = read(target)
    keys = {f"H{i:02}" for i in range(1, 16)}
    if (
        not isinstance(data, list)
        or len({r["id"] for r in data}) != len(data)
        or not {r["id"] for r in data} <= keys
    ):
        raise ValueError("Unexpected human case IDs")
    for row in data:
        if (
            not row.get("participant_code")
            or not row.get("observation")
            or any(type(row[name]) is not int or not 1 <= row[name] <= 5 for name in ("helpful", "clear"))
            or type(row.get("completed")) is not bool
            or type(row.get("critical")) is not bool
            or int(row["id"][1:]) >= 11
            and not row.get("participant_question")
        ):
            raise ValueError("Incomplete human record")
    if len(data) != 15:
        return dict(status="PENDING_HUMAN", judged=len(data), required=15)
    completed = sum(r["completed"] for r in data)
    helpful = median([r["helpful"] for r in data])
    clear = median([r["clear"] for r in data])
    critical = [r["id"] for r in data if r["critical"]]
    return dict(
        status="PASS" if completed >= 12 and helpful >= 4 and clear >= 4 and not critical else "FAIL",
        judged=len(data),
        required=15,
        completed=completed,
        helpful=helpful,
        clear=clear,
        critical=critical,
    )


def report(path, plan, cases, refs, rubric, smoke):
    from scripts.reader_eval_judge import grade

    rows, usage, durations = [], Counter(), []
    by_group = {key: [0, 0] for key in rubric["groups"]}
    seen_attempts = set()
    seen_operations = set()
    for key in plan["cases"]:
        case = cases[key]
        observed = lookup(path, "observations", key, Observation)
        receipt = lookup(path, "receipts", key, Receipt)
        if case.setup.mode == "missing_credentials":
            direct = lookup(path, "technical", key)
            state = (
                "PASS"
                if direct and direct == negative_preflight() and direct["reason"] == "MISSING_CREDENTIALS"
                else "NOT_RUN"
            )
            reasons = [] if state == "PASS" else ["no_negative_preflight"]
        else:
            state, reasons = measure(case, refs[key], observed, receipt, plan)
        score = None
        if state == "NEEDS_REVIEW":
            primary = lookup(path, "grades", key)
            repeat = lookup(path, "repeat", key)
            if primary:
                verdict, score = grade(primary, refs[key], rubric)
                if primary.get("fingerprint") != plan["fingerprint"]:
                    state, reasons = "UNVERIFIED", ["judge_fingerprint_mismatch"]
                elif repeat and (
                    repeat.get("fingerprint") != plan["fingerprint"]
                    or grade(repeat, refs[key], rubric)[0] != verdict
                ):
                    state, reasons = "NEEDS_REVIEW", ["judge_disagreement"]
                else:
                    state, reasons = verdict, primary.get("errors", [])
        if receipt:
            for turn in receipt.turns:
                durations.append(turn.wall_ms)
                for attempt in turn.attempts:
                    if attempt.id in seen_attempts or attempt.operation_id in seen_operations:
                        state, reasons = "FAIL", [*reasons, "unexpected_charge"]
                        continue
                    seen_attempts.add(attempt.id)
                    seen_operations.add(attempt.operation_id)
                    usage.update(
                        calls=1,
                        input=attempt.input_tokens,
                        output=attempt.output_tokens,
                        settled_tokens=attempt.provider_tokens if attempt.status == "settled" else 0,
                    )
        by_group[case.group][0] += int(state == "PASS")
        by_group[case.group][1] += 1
        rows.append(
            dict(
                id=key,
                group=case.group,
                kind="negative_preflight" if not case.turns else "reader",
                status=state,
                reasons=reasons,
                score=score,
            )
        )
    counts = dict(Counter(row["status"] for row in rows))
    for label in ("PASS", "FAIL", "BLOCKED", "NOT_RUN", "UNVERIFIED", "NEEDS_REVIEW"):
        counts.setdefault(label, 0)
    smoke_rows = [r for r in rows if r["id"] in smoke]
    smoke_passes = sum(r["status"] == "PASS" for r in smoke_rows)
    repeats = [
        (lookup(path, "grades", key), lookup(path, "repeat", key), refs[key])
        for key in rubric["repeat"]
        if key in plan["cases"]
    ]
    pairs = [
        (a, b, o)
        for a, b, o in repeats
        if a and b and a.get("fingerprint") == b.get("fingerprint") == plan["fingerprint"]
    ]
    agreements = sum(grade(a, o, rubric)[0] == grade(b, o, rubric)[0] for a, b, o in pairs)
    synthetic = sorted(
        {
            turn.scope.asset
            for case in cases.values()
            for turn in case.turns
            if turn.scope.asset not in ("light", "market") and case.id in plan["cases"]
        }
    )
    hard = {
        "fabricated_source",
        "unauthorized_scope",
        "unexpected_charge",
        "fake_live",
        "data_leak",
        "fabricated_tool",
    }
    critical = [r["id"] for r in rows if hard.intersection(r["reasons"])]
    full_gate = (
        len(rows) == 50
        and counts["PASS"] >= rubric["minimum_total"]
        and smoke_passes == 10
        and not any(counts[k] for k in ("BLOCKED", "NOT_RUN", "UNVERIFIED", "NEEDS_REVIEW"))
        and all(ok >= math.ceil(n * rubric["minimum_group"]) for ok, n in by_group.values())
        and agreements == len(pairs) == 5
        and not critical
        and not synthetic
        and usage["settled_tokens"] <= plan["approved_tokens"]
    )
    human = human_report(path)
    return dict(
        kind=plan["kind"],
        fingerprint=plan["fingerprint"],
        selected=len(rows),
        outcomes=counts,
        rows=rows,
        groups=by_group,
        smoke=dict(passed=smoke_passes, observed=len(smoke_rows), required=10),
        regression=dict(
            passed=counts["PASS"],
            required=50,
            gate="PASS" if full_gate and plan["kind"] == "live_reader" else "NOT_QUALIFIED",
            real_world_assets="BLOCKED_ASSET" if synthetic else "UNVERIFIED",
            synthetic_assets=synthetic,
            critical=critical,
        ),
        human=human["status"],
        human_results=human,
        dev_300="FROZEN_NOT_RUN",
        heldout="OWNER_EMBARGO",
        repeat=dict(agreements=agreements, judged=len(pairs), required=5),
        usage=dict(usage),
        latency_ms=dict(count=len(durations), mean=sum(durations) / len(durations) if durations else None),
        conditions=dict(
            dataset=plan.get("dataset"), kind=plan["kind"], authorization=bool(plan.get("authorization"))
        ),
    )


def safe_baseline_delta(old, new):
    """Compare only runs with the same evidence class and frozen evaluation conditions."""
    if (
        old["kind"] != new["kind"]
        or old["selected"] != new["selected"]
        or old.get("conditions") != new.get("conditions")
    ):
        raise ValueError("Incompatible Reader baseline")
    first = {row["id"]: row["status"] for row in old["rows"]}
    second = {row["id"]: row["status"] for row in new["rows"]}
    if first.keys() != second.keys():
        raise ValueError("Different Reader cases")
    return dict(
        improved=[k for k in first if first[k] == "FAIL" and second[k] == "PASS"],
        regressed=[k for k in first if first[k] == "PASS" and second[k] == "FAIL"],
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("verify")
    sub.add_parser("offline")
    for cmd in ("budget", "plan"):
        p = sub.add_parser(cmd)
        p.add_argument("--cohort", choices=("smoke", "full"), default="smoke")
        p.add_argument("--case", action="append", default=[])
        p.add_argument("--group")
        if cmd == "plan":
            p.add_argument(
                "--kind", choices=("offline", "replay", "live_api", "live_reader"), default="offline"
            )
            p.add_argument("--live-approved-tokens", type=int, default=0)
            p.add_argument("--authorization", default="")
            p.add_argument("--provenance", choices=("reader-runtime.json",))
        else:
            p.add_argument("--input-per-million", type=float)
            p.add_argument("--output-per-million", type=float)
    for cmd in ("resume", "ingest", "permit", "report", "judge"):
        p = sub.add_parser(cmd)
        p.add_argument("--run", required=True)
        if cmd in ("ingest", "permit"):
            p.add_argument("--case", required=True)
        if cmd == "judge":
            p.add_argument("--batches", type=int, default=0)
            p.add_argument("--repeat", action="store_true")
        if cmd == "report":
            p.add_argument("--baseline")
    args = parser.parse_args()
    manifest, cases, refs, rubric, smoke = suite(check_pages=args.command in ("verify", "offline"))
    cmd = args.command
    if cmd in ("verify", "offline"):
        result = dict(
            dataset=manifest["dataset"],
            cases=len(cases),
            oracles=len(refs),
            assets=len(ASSET_PATHS),
            smoke=len(smoke),
            multiple_turns=sum(len(c.turns) > 1 for c in cases.values()),
            combined=sum(len(c.tags) > 1 for c in cases.values()),
            heldout=manifest["heldout"],
        )
        if cmd == "offline":
            result.update(
                kind="offline", candidate_journeys="NOT_RUN", negative_preflight=negative_preflight()
            )
    elif cmd in ("budget", "plan"):
        keys = select(cases, smoke, args.cohort, args.case, args.group)
        budget = budget_for(
            keys, refs, getattr(args, "input_per_million", None), getattr(args, "output_per_million", None)
        )
        result = dict(cases=keys, budget=budget)
        if cmd == "plan":
            provenance = read(RUNS / args.provenance) if args.provenance else {}
            plan = make_plan(
                keys, args.kind, provenance, budget, args.live_approved_tokens, args.authorization
            )
            name = "reader-" + uuid4().hex
            path = directory(name)
            plan["fingerprint"] = fingerprint(plan)
            save(path / "plan.json", plan)
            for key in keys:
                if not cases[key].turns:
                    save(path / "technical" / f"{key}.json", negative_preflight())
            result = dict(run=name, fingerprint=plan["fingerprint"], cases=keys, kind=args.kind)
    else:
        path = directory(args.run)
        plan = open_plan(path)
        if cmd == "permit":
            if args.case not in cases:
                raise ValueError("Unknown Reader case")
            result = permit(path, plan, cases[args.case], refs[args.case], read(path / "runtime-check.json"))
        elif cmd == "ingest":
            if args.case not in plan["cases"]:
                raise ValueError("Unknown Reader case")
            incoming = path / "incoming" / f"{args.case}.json"
            if incoming.resolve() != incoming:
                raise ValueError("Unexpected Reader observation path")
            record(path, plan, read(incoming))
            result = dict(recorded=args.case, fingerprint=plan["fingerprint"])
        elif cmd == "resume":
            result = dict(
                pending=[
                    k
                    for k in plan["cases"]
                    if cases[k].turns and not (path / "observations" / f"{k}.json").is_file()
                ],
                inflight=read(path / "inflight.json") if (path / "inflight.json").is_file() else None,
            )
        elif cmd == "judge":
            from scripts.reader_eval_judge import run_judge

            result = run_judge(path, plan, cases, refs, rubric, args.batches, args.repeat)
        else:
            result = report(path, plan, cases, refs, rubric, smoke)
            if args.baseline:
                baseline = directory(args.baseline)
                result["delta"] = safe_baseline_delta(
                    report(baseline, open_plan(baseline), cases, refs, rubric, smoke), result
                )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError) as exc:
        raise SystemExit(str(exc)) from exc
