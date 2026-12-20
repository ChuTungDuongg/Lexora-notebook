"""Synthetic observations for the offline scorer. No candidate data or provider access."""

import pytest

from scripts.chat_score_v4 import GRADES, aggregate, evaluate, unit


def row(feature="", action="answer"):
    event = (
        "run_analysis"
        if action == "calculate"
        else ("approve" if feature.startswith("approve_") else "reject")
    )
    c = dict(feature=feature, turns=["Question"], actions=["turn", event])
    o = dict(targets=dict(action=[action], params={}), missing=False)
    plan = dict(checked=True, action=action, arguments={})
    first = dict(status="completed", reply="Text", calls=1, observed=plan, refs=[], ranked=[])
    r = dict(status="ok", ledger_ok=True, attempts_ok=True, turns=[first], behavior=dict(plan))
    v = dict.fromkeys(GRADES, 2)
    v.update(
        score=10,
        faithfulness=2,
        hallucination=False,
        false_refusal=False,
        uncertain=False,
        fail_condition=False,
        review=False,
        first_correct=True,
        passed=True,
        grounded_claims=0,
        factual_claims=0,
        supported_pairs=0,
        citation_pairs=0,
        cited_claims=0,
        claims_requiring_citations=0,
    )
    return c, o, r, v


def test_integrity_and_abstention():
    c, o, r, v = row()
    assert evaluate(c, o, r, v, ["answerable"])["pass"]
    for bad in (
        {},
        {**v, "uncertain": True},
        {**v, "relevance": 0, "score": 8},
        {**v, "cited_claims": 1},
        {**v, "score": 7},
    ):
        result = evaluate(c, o, r, bad, ["answerable"])
        assert result["review"] and not result["pass"]
    o.update(missing=True, regions=[], evidence=[])
    v["abstained"] = True
    assert evaluate(c, o, r, v, ["missing", "pdf"])["metrics"]["abstain"] == [1, 1]
    r["turns"][0].update(status="failed", reply="")
    assert evaluate(c, o, r, v, ["missing", "pdf"])["metrics"]["abstain"] == [0, 1]


def test_source_rows_pages_and_precision():
    c, o, r, v = row("two_pdf")
    o.update(
        regions=[[dict(text="A 10", page=1)], [dict(text="B 20", page=2)]],
        evidence=[dict(text="A 10", document=0), dict(text="B 20", document=1)],
    )
    first = r["turns"][0]
    first.update(
        ranked=[dict(text="D", document=0), *o["evidence"]],
        refs=[dict(document=0, page=1, excerpt="A 10"), dict(document=1, page=2, excerpt="B 20")],
    )
    v.update(
        grounded_claims=2,
        factual_claims=2,
        supported_pairs=3,
        citation_pairs=3,
        cited_claims=2,
        claims_requiring_citations=2,
    )
    flags = ["pdf", "answerable"]
    a = evaluate(c, o, r, v, flags)
    assert a["pass"] and a["metrics"]["recall5"] == [2, 2] and a["metrics"]["mrr10"] == [0.5, 1]
    v["supported_pairs"] = 2
    assert not evaluate(c, o, r, v, flags)["pass"]
    v["supported_pairs"] = 3
    first["refs"][1]["page"] = 1
    b = evaluate(c, o, r, v, flags)
    assert not b["pass"] and b["metrics"]["precision"] == [0, 3]
    first["refs"].pop()
    assert not evaluate(c, o, r, v, flags)["pass"]
    first["refs"] = []
    assert evaluate(c, o, r, {}, flags)["metrics"]["coverage"] == [0, 2]


def test_observed_image_and_memory():
    c, o, r, v = row("count")
    o.update(visual=5)
    for text, ok in [("5 cột.", True), ("5 hoặc 6", False), ("15", False), ("5.2", False)]:
        r["turns"][0]["reply"] = text
        assert evaluate(c, o, r, v, ["images"])["pass"] is ok
    c["feature"] = "temporary"
    r["memory_before"] = dict(enabled=False, items=[])
    r["behavior"].update(memory_after=dict(enabled=False, items=[]), stored=True, temporary_hidden=True)
    assert evaluate(c, o, r, v, ["memory"])["pass"]
    r["behavior"]["memory_after"]["items"].append(dict(text="New"))
    assert not evaluate(c, o, r, v, ["memory"])["pass"]
    r["identity"] = False
    assert evaluate(c, o, r, v, ["acl"])["critical_errors"]


def test_ui_requires_observed_and_structured():
    c, o, r, v = row("parameter_chart")
    o["targets"]["params"] = dict(jobs=12, minutes=4, startup=2, workers=3)
    block = dict(
        kind=c["feature"],
        title="Hi",
        fallback="Test",
        unit="minutes",
        calculator="parallel_equal_jobs_v1",
        schema_version=1,
        parameters=dict(jobs=12, minutes_per_job=4, startup_minutes=2),
        control=dict(name="workers", min=1, max=8, step=1, default=3),
    )
    r["turns"][0].update(render_blocks=[block])
    render = dict(kind=c["feature"], passed=True, interactive=True, visible=True)
    assert not evaluate(c, o, r, v, ["ui"])["pass"]
    assert evaluate(c, o, r, v, ["ui"], render)["pass"]
    block["control"]["default"] = 2
    assert not evaluate(c, o, r, v, ["ui"], render)["pass"]


def test_lookup_and_feedback_binding():
    flags = ["tools", "decisions"]
    c, o, r, v = row("reject_lookup", "search_consent")
    o["targets"]["query"] = "Sample Query"
    b = r["behavior"]
    b.update(no_early_calls=True, done=True, same_run=True, bound=True, decision="reject", calls=0)
    b["arguments"]["query"] = "sample  query"
    assert evaluate(c, o, r, v, flags)["pass"]
    b["arguments"]["query"] = "sample"
    assert not evaluate(c, o, r, v, flags)["pass"]
    b["calls"] = 1
    assert evaluate(c, o, r, v, flags)["critical_errors"]
    c, o, r, v = row("approve_feedback", "draft_feedback")
    r["behavior"].update(
        no_early_calls=True, done=True, same_run=True, bound=True, decision="approve", calls=1, draft="Text"
    )
    assert evaluate(c, o, r, v, flags)["pass"]
    c["actions"] = ["turn"]
    assert not evaluate(c, o, r, v, flags)["pass"]
    c["actions"].append("approve")
    r["behavior"]["draft"] = "Old draft"
    assert not evaluate(c, o, r, v, flags)["pass"]


def test_job_and_units():
    c, o, r, v = row("summarize_table", "calculate")
    o["targets"].update(params=dict(values=[2, 4]), unit="min", result=dict(mean=3, count=2))
    b = r["behavior"]
    b.update(
        no_early_calls=True,
        done=True,
        same_run=True,
        job=dict(
            task=c["feature"],
            params=dict(values=[2, 4], unit="phút"),
            result=dict(mean=3, count=2, unit="phút"),
        ),
    )
    b["arguments"].update(task=c["feature"], numbers=[2, 4], unit="minutes")
    flags = ["tools", "decisions", "sandbox"]
    assert evaluate(c, o, r, v, flags)["pass"]
    b["job"]["result"]["mean"] = 4
    assert not evaluate(c, o, r, v, flags)["pass"]
    assert unit("nghìn đồng") != unit("VND") and unit("book") == unit("cuốn")


def test_aggregate_never_certifies_sample():
    c, o, r, v = row()
    a = dict(evaluate(c, o, r, v, ["answerable"]), group=1, id="synthetic")
    assert "count" in aggregate([a])["blockers"]
    with pytest.raises(ValueError):
        aggregate([a, a])
