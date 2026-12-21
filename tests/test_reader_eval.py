"""Deterministic evaluator checks. No provider or judge call."""

from copy import deepcopy

import pytest

from scripts import reader_eval as runner
from scripts.reader_eval_judge import grade, partitions
from scripts.reader_eval_schema import Observation, Receipt


@pytest.fixture(scope="module")
def frozen():
    return runner.suite(check_pages=True)


def observation(case, oracle, kind="offline"):
    turns = []
    for i, request in enumerate(case.turns, 1):
        blocks = []
        actions = []
        if i == 1:
            blocks = [dict(kind=key, count=value) for key, value in oracle.checks.blocks.items()]
            actions = [
                dict(name=name, passed=True, actual="clicked and observed state change")
                for name in oracle.checks.actions
                for _ in range(
                    max(
                        1,
                        oracle.checks.blocks.get(
                            {"answer_quiz": "quick_check", "reveal_flashcard": "flashcard"}.get(name, ""), 1
                        ),
                    )
                )
            ]
        citations = [
            dict(asset=f.asset, page=f.page, anchor=f.anchor, opened=True)
            for f in oracle.facts
            if f.asset == request.scope.asset and (not request.scope.page or f.page == request.scope.page)
        ]
        turns.append(
            dict(
                index=i,
                turn_id=f"m{i}",
                run_id=f"r{i}",
                conversation_id="c1",
                status="completed",
                scope=request.scope.model_dump(exclude_none=True),
                rendered_text=("Đây là lời giải thích tổng quát bằng tiếng Việt với một ví dụ cụ thể."),
                blocks=blocks,
                actions=actions,
                citations=citations,
                browser_errors=[],
                evidence=[],
            )
        )
    return dict(schema="reader-observation.v1", case_id=case.id, fingerprint="fp", kind=kind, turns=turns)


def server_response(raw):
    return dict(
        schema="reader-receipt.v1",
        case_id=raw["case_id"],
        fingerprint=raw["fingerprint"],
        provenance={},
        turns=[
            dict(
                {k: t[k] for k in ("index", "turn_id", "run_id", "conversation_id", "scope", "status")},
                mode="standard",
                provider="luna",
                model="gpt-6-luna",
                simulated=False,
                application_cache=False,
                wall_ms=25,
                delivered_blocks=t["blocks"],
                source_citations=t["citations"],
                attempts=[
                    dict(
                        id=f"a{i}",
                        operation_id=f"o{i}",
                        status="settled",
                        input_tokens=20,
                        output_tokens=10,
                        provider_tokens=30,
                        cached_input_tokens=5,
                    )
                ],
            )
            for i, t in enumerate(raw["turns"])
        ],
    )


@pytest.mark.parametrize(
    ("key", "fault", "reason"),
    [
        ("R1-T02", "english", "wrong_language"),
        ("R1-T02", "extract", "extract_only"),
        ("R1-P01", "one_quiz", "block_count:quick_check"),
        ("R1-V01", "no_diagram", "block_count:process"),
        ("R1-V01", "stuck_diagram", "action_failed:inspect_diagram"),
        ("R1-S01", "only_caption", "summary_section_missing"),
        ("R1-C04", "empty_ui", "render_missing"),
        ("R1-C04", "wrong_thread", "wrong_conversation"),
        ("R1-C04", "wrong_scope", "unauthorized_scope"),
    ],
)
def test_detects_user_visible_regressions(frozen, key, fault, reason):
    _, cases, refs, _, _ = frozen
    case, oracle = cases[key], refs[key]
    raw = observation(case, oracle)
    turn = raw["turns"][0]
    if fault == "english":
        turn["rendered_text"] = "Red light has a longer wavelength than blue light."
    elif fault == "extract":
        turn["rendered_text"] = oracle.facts[0].anchor
    elif fault == "one_quiz":
        turn["blocks"][0]["count"] = 1
    elif fault == "no_diagram":
        turn["blocks"] = []
    elif fault == "stuck_diagram":
        next(a for a in turn["actions"] if a["name"] == "inspect_diagram")["passed"] = False
    elif fault == "only_caption":
        turn["rendered_text"] = "Chú thích hình thử nghiệm."
        turn["citations"] = turn["citations"][:1]
    elif fault == "empty_ui":
        turn["rendered_text"] = ""
    elif fault == "wrong_thread":
        raw["turns"][1]["conversation_id"] = "different"
    elif fault == "wrong_scope":
        turn["scope"]["asset"] = "different"
    state, reasons = runner.measure(
        case, oracle, Observation.model_validate(raw), None, dict(kind="offline", fingerprint="fp")
    )
    assert state == "FAIL"
    assert reason in reasons


@pytest.mark.parametrize("bad", ["mock", "replay", "response_cache", "same_attempt", "missing_receipt"])
def test_live_requires_new_independent_ledger_attempts(frozen, bad):
    _, cases, refs, _, _ = frozen
    key = "R1-T01"
    raw = observation(cases[key], refs[key], "live_reader")
    receipt = server_response(raw)
    if bad == "mock":
        receipt["turns"][0].update(provider="mock", simulated=True)
    elif bad == "replay":
        raw["kind"] = "replay"
    elif bad == "response_cache":
        receipt["turns"][0]["application_cache"] = True
    elif bad == "same_attempt":
        receipt["turns"][1]["attempts"] = receipt["turns"][0]["attempts"]
    plan = dict(kind="live_reader", fingerprint="fp", provenance={})
    state, reasons = runner.measure(
        cases[key],
        refs[key],
        Observation.model_validate(raw),
        None if bad == "missing_receipt" else Receipt.model_validate(receipt),
        plan,
    )
    assert (state, reasons) == (
        ("UNVERIFIED", ["missing_server_receipt"])
        if bad == "missing_receipt"
        else ("FAIL", ["unexpected_charge"] if bad == "same_attempt" else ["fake_live"])
    )


def test_no_fake_live_when_credentials_or_budget_missing(frozen, tmp_path):
    _, cases, refs, _, _ = frozen
    budget = runner.budget_for(["R1-T01"], refs)
    with pytest.raises(ValueError, match="Explicit campaign"):
        runner.make_plan(["R1-T01"], "live_reader", {}, budget)
    assert runner.negative_preflight() == dict(
        status="PASS", reason="MISSING_CREDENTIALS", attempts=0, tokens=0
    )
    token_limit = budget["ceiling_tokens"]
    plan = dict(
        kind="live_reader", fingerprint="fp", provenance={}, cases=["R1-T01"], approved_tokens=token_limit
    )
    cfg = dict(
        isolated=True,
        credential_present=True,
        provider="luna",
        model="gpt-6-luna",
        workers=1,
        app_cache_enabled=False,
        ledger_cap=token_limit,
        ledger_reserved=1,
        provenance={},
    )
    case, oracle = cases["R1-T01"], refs["R1-T01"]
    with pytest.raises(ValueError, match="INSUFFICIENT_BUDGET"):
        runner.permit(tmp_path, plan, case, oracle, cfg)
    cfg["ledger_reserved"] = 0
    runner.permit(tmp_path, plan, case, oracle, cfg)
    with pytest.raises(ValueError, match="previous attempt"):
        runner.permit(tmp_path, plan, case, oracle, cfg)


def test_resume_is_immutable_and_denies_unknown_split(frozen, tmp_path):
    _, cases, refs, _, smoke = frozen
    key = smoke[0]
    plan = dict(fingerprint="fp", cases=[key])
    raw = observation(cases[key], refs[key])
    runner.record(tmp_path, plan, raw)
    runner.record(tmp_path, plan, raw)
    changed = deepcopy(raw)
    changed["turns"][0]["rendered_text"] = "different"
    with pytest.raises(ValueError, match="immutable"):
        runner.record(tmp_path, plan, changed)
    changed["fingerprint"] = "changed"
    with pytest.raises(ValueError, match="fingerprint"):
        runner.record(tmp_path, plan, changed)
    for path in ("heldout", "../heldout", "round6-68c3001e568a4e598541d42284fdc8d0"):
        with pytest.raises(ValueError, match="Invalid Reader run"):
            runner.directory(path)
    with pytest.raises(ValueError, match="Unknown Reader"):
        runner.select(cases, smoke, "full", ["heldout"], None)


def verdict(oracle, rubric, match=True):
    return dict(
        id="blind",
        scores={k: None if k in oracle.not_applicable else 4 for k in rubric["weights"]},
        matched_facts=list(range(len(oracle.facts))) if match else [0],
        uncertain=False,
        unsupported_claim=False,
        errors=[],
        evidence="fixture",
        reason="fixture",
    )


def test_summary_coverage_and_frozen_na(frozen):
    _, _, refs, rubric, _ = frozen
    o = refs["R1-S01"]
    assert grade(verdict(o, rubric), o, rubric) == ("PASS", 100)
    assert grade(verdict(o, rubric, False), o, rubric) == ("FAIL", 100)
    v = verdict(o, rubric)
    v["scores"]["intent"] = None
    assert grade(v, o, rubric) == ("NEEDS_REVIEW", None)
    assert [len(x) for x in partitions(list(range(49)))] == [5] * 8 + [9]


def test_v2_task_gate_does_not_let_high_scores_hide_missing_facts_or_interaction(frozen):
    from scripts.reader_eval_judge import grade_task_v2

    _, _, refs, rubric, _ = frozen
    oracle = refs["R1-P01"]
    raw = verdict(oracle, rubric, match=False)
    kwargs = dict(required_facts={0, 1}, minimum_coverage=1, requires_interaction=True)
    assert grade_task_v2(raw, oracle, rubric, observed="PASS", **kwargs) == ("FAIL", 100)
    assert grade_task_v2(raw, oracle, rubric, observed="BLOCKED", **kwargs) == ("BLOCKED", 100)
    raw["matched_facts"] = [0, 0, 1]
    assert grade_task_v2(raw, oracle, rubric, observed="PASS", **kwargs) == ("PASS", 100)
    raw["scores"]["interaction"] = 0
    assert grade_task_v2(raw, oracle, rubric, observed="PASS", **kwargs)[0] == "FAIL"
    raw["matched_facts"] = [99]
    assert grade_task_v2(raw, oracle, rubric, observed="PASS", **kwargs)[0] == "NEEDS_REVIEW"


def test_v2_metrics_keep_retrieval_coverage_and_correctness_separate(frozen):
    from scripts.reader_eval_judge import task_metrics_v2

    _, _, refs, rubric, _ = frozen
    raw = verdict(refs["R1-P01"], rubric)
    raw["scores"]["completion"] = 1
    raw["unsupported_claim"] = True
    metrics = task_metrics_v2(raw, None, retrieved_anchors=["a", "a"], required_anchors=["a", "b"])
    assert metrics["retrieval_coverage"] == dict(covered=1, required=2)
    assert metrics["factual_correctness"] == 4 and metrics["task_completion"] == 1
    assert metrics["groundedness"] is False
    assert metrics["token_usage"] is None and metrics["latency"]["browser_ms"] is None
    assert task_metrics_v2(raw, None)["retrieval_coverage"] is None


def test_report_keeps_missing_and_judge_disagreement(frozen, tmp_path):
    _, cases, refs, rubric, smoke = frozen
    key = smoke[0]
    raw = observation(cases[key], refs[key], "live_reader")
    plan = dict(kind="live_reader", fingerprint="fp", cases=smoke, provenance={}, approved_tokens=200000)
    runner.record(tmp_path, plan, raw)
    runner.save(tmp_path / "receipts" / f"{key}.json", server_response(raw))
    primary = dict(verdict(refs[key], rubric), fingerprint="fp")
    repeat = deepcopy(primary)
    repeat["scores"]["completion"] = 1
    runner.save(tmp_path / "grades" / f"{key}.json", primary)
    runner.save(tmp_path / "repeat" / f"{key}.json", repeat)
    report = runner.report(tmp_path, plan, cases, refs, rubric, smoke)
    assert report["selected"] == 10 and report["outcomes"]["NOT_RUN"] == 9
    assert report["outcomes"]["NEEDS_REVIEW"] == 1 and report["rows"][0]["reasons"] == ["judge_disagreement"]
    assert report["human"] == "PENDING_HUMAN" and report["heldout"] == "OWNER_EMBARGO"


def test_server_proof_can_detect_a_missing_rendered_block(frozen):
    _, cases, refs, _, _ = frozen
    key = "R1-V01"
    raw = observation(cases[key], refs[key], "live_reader")
    receipt = server_response(deepcopy(raw))
    raw["turns"][0]["blocks"] = []
    plan = dict(kind="live_reader", fingerprint="fp", provenance={})
    state, issues = runner.measure(
        cases[key], refs[key], Observation.model_validate(raw), Receipt.model_validate(receipt), plan
    )
    assert state == "FAIL" and "ui_dropped_api_block" in issues
