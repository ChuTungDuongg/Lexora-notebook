"""Contract tests for alternative paths and chart controls, independent of semantic grading."""

import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from backend.chat.content import Diagram, annotation, payload, safe_block, verify, visual_caption
from backend.chat.proposals import proposal


def process():
    return dict(
        kind="process",
        title="Review",
        jobs=1,
        minutes_per_job=1,
        startup_minutes=0,
        workers=1,
        items=[
            dict(id=k, label=k.title(), text="Example step") for k in ("read", "check", "accept", "revise")
        ],
        transitions=[
            dict(from_id="read", to_id="check", label="Finished"),
            dict(from_id="check", to_id="accept", label="Meets criteria"),
            dict(from_id="check", to_id="revise", label="Needs work"),
        ],
    )


def test_branched_process_roundtrip_and_annotation():
    data = dict(route="direct", text="Select a step.", citations=[], diagram=process(), language="en")
    state, blocks = verify(json.dumps(data), {}, False, None)
    assert state == "completed"
    assert [b["kind"] for b in blocks] == ["text", "process"]
    block = blocks[-1]
    assert safe_block(block) == block
    assert "Check — Needs work → Revise" in block["fallback"]
    assert "Check — Meets criteria → Accept" in block["fallback"]
    assert "Accept — Needs work" not in block["fallback"]
    assert annotation(block, SimpleNamespace(start=None, end=None, value="revise")) == "Revise — Example step"
    block["transitions"][-1]["to_id"] = "missing"
    assert safe_block(block)["kind"] == "text"


@pytest.mark.parametrize(
    "change",
    [
        dict(from_id="revise"),
        dict(from_id="untrusted"),
        dict(to_id="other"),
        dict(to_id="read"),
        dict(to_id="accept"),
        dict(label=" Meets  CRITERIA "),
        dict(label="  "),
        dict(label="<button>"),
        dict(label="javascript:open()"),
    ],
)
def test_invalid_path_never_creates_clickable_controls(change):
    raw = process()
    raw["transitions"][-1].update(change)
    with pytest.raises(ValueError):
        Diagram.model_validate(raw)


def test_disconnected_routes_and_non_process_rejected():
    raw = process()
    raw["transitions"].pop(0)
    with pytest.raises(ValueError, match="Disconnected"):
        Diagram.model_validate(raw)
    for kind in ("pyramid", "parameter_chart"):
        with pytest.raises(ValueError):
            Diagram.model_validate(dict(process(), kind=kind))


def test_old_linear_data_and_strict_generation_schema():
    raw = process()
    del raw["transitions"]
    old = Diagram.model_validate(raw).block()
    assert "transitions" not in old and safe_block(old) == old
    schema = json.loads(payload("test", dict(scoped=False, visual="process")))["text"]["format"]["schema"]
    for name in ("Diagram", "Transition"):
        model = schema["$defs"][name]
        assert set(model["required"]) == set(model["properties"])
        assert model["additionalProperties"] is False


def test_chart_calculation_visible_and_old_charts_keep_working():
    d = Diagram(
        kind="parameter_chart",
        title="Tasks",
        jobs=11,
        workers=3,
        minutes_per_job=7,
        startup_minutes=5,
        items=[],
    )
    b = d.block()
    assert b["initial_minutes"] == dict(startup=5, processing=28, total=33)
    assert b["jobs_control"] == dict(name="jobs", min=1, max=10000, step=1, default=11)
    assert safe_block(b) == b
    assert "processing takes 28" in visual_caption(d, True)
    assert "xử lý mất 28" in visual_caption(d, False)
    b["initial_minutes"]["total"] = 44
    assert safe_block(b)["kind"] == "text"
    del b["initial_minutes"]
    assert safe_block(b)["kind"] == "text"
    del b["jobs_control"]
    assert safe_block(b) == b


def test_question_to_resolve_ambiguity_never_offers_draft_or_chart():
    data = dict(
        route="clarify",
        text="Which audience?",
        citations=[],
        diagram=process(),
        next_action="draft_feedback",
        arguments={},
    )
    state, blocks = verify(json.dumps(data), {}, False, None)
    assert state == "completed" and [b["kind"] for b in blocks] == ["text"]
    assert proposal(data, blocks, 123) is None


def test_large_output_is_reserved_only_for_unscoped_text_chat():
    from backend.chat.content import OUTPUT, STRUCTURED_OUTPUT

    def ceiling(scoped=False, images=None):
        return json.loads(payload("test", dict(scoped=scoped, sources={}, images=images or [])))[
            "max_output_tokens"
        ]

    assert ceiling() == STRUCTURED_OUTPUT > OUTPUT
    assert ceiling(images=[dict(position=1)]) == ceiling(scoped=True) == OUTPUT


def test_linear_paths_have_no_branch_instructions():
    data = process()
    data["transitions"][-1]["from_id"] = "accept"
    diagram = Diagram.model_validate(data)
    assert "transitions" not in diagram.block()
    assert "paths" not in visual_caption(diagram, True)


def test_full_answer_text_survives_roundtrip_and_still_has_a_bound():
    from backend.chat.lesson import QuickCheck

    label = "The report found an association between reading time and recall, but did not establish a cause."
    item = dict(
        question="What did the study establish?",
        hint="Consider what was measured.",
        answers=[
            dict(choice_text=label, explanation="There was no intervention."),
            dict(choice_text="Reading longer caused the improvement.", explanation="No random assignment."),
        ],
        correct=0,
    )
    b = QuickCheck.from_response(item).block()
    assert len(label) > 75 and label in b["fallback"] and safe_block(b) == b
    item["answers"][0]["choice_text"] = "x" * 241
    with pytest.raises(ValueError):
        QuickCheck.from_response(item)


def test_retry_is_reachable_and_preserved_without_executing_it():
    raw = process()
    raw["transitions"].append(dict(from_id="revise", to_id="check", label="Retry"))
    b = Diagram.model_validate(raw).block()
    assert "Revise — Retry → Check" in b["fallback"]
    assert safe_block(b) == b
    # Even a closed component with an incoming edge per node must be reachable from the initial step.
    raw["transitions"] = [
        dict(from_id="read", to_id="accept", label="Pass"),
        dict(from_id="revise", to_id="check", label="Retry"),
        dict(from_id="check", to_id="revise", label="Rework"),
    ]
    with pytest.raises(ValueError, match="Disconnected"):
        Diagram.model_validate(raw)


def test_circular_process_has_a_real_return_link():
    raw = process()
    ids = [item["id"] for item in raw["items"]]
    raw["transitions"] = [
        dict(from_id=a, to_id=b, label="Next") for a, b in zip(ids, ids[1:] + ids[:1], strict=True)
    ]
    b = Diagram.model_validate(raw).block()
    assert b["transitions"][-1]["to_id"] == ids[0] and safe_block(b) == b


def test_deadline_advice_respects_partial_batches_and_unsatisfiable_limits():
    d = Diagram(
        kind="parameter_chart",
        title="Work",
        jobs=25,
        workers=2,
        minutes_per_job=4,
        startup_minutes=3,
        items=[],
        deadline_minutes=31,
    )
    assert "tối thiểu 4 bộ xử lý (thêm 2)" in visual_caption(d, False)
    assert "taking 31 minutes" in visual_caption(d, True)
    assert "Kịp hạn 55" in visual_caption(d.model_copy(update=dict(deadline_minutes=55)), False)
    assert "cannot finish" in visual_caption(d.model_copy(update=dict(deadline_minutes=6)), True)
    assert "chart limit" in visual_caption(d.model_copy(update=dict(deadline_minutes=7)), True)
    assert "deadline" not in visual_caption(d.model_copy(update=dict(deadline_minutes=None)), True)


def test_chart_time_changes_use_exact_integer_inputs():
    block = Diagram(
        kind="parameter_chart",
        title="Tasks",
        jobs=24,
        workers=2,
        minutes_per_job=2,
        startup_minutes=2,
        items=[],
    ).block()

    def selected(value):
        return annotation(block, SimpleNamespace(start=None, end=None, value=value))

    assert block["time_controls"] == dict(
        minutes_per_job=dict(min=1, max=1440, step=1, default=2),
        startup_minutes=dict(min=0, max=1440, step=1, default=2),
    )
    assert "= 45 min" in selected("jobs_25_workers_3_minutes_5_startup_0")
    assert "9 batches, final batch: 1" in selected("jobs_25_workers_3_minutes_5_startup_0")
    for bad in (
        "jobs_0_workers_3_minutes_5_startup_0",
        "jobs_25_workers_03_minutes_5_startup_0",
        "jobs_25_workers_3_minutes_0_startup_0",
        "jobs_25_workers_3_minutes_5_startup_00",
        "jobs_25_workers_3_minutes_1441_startup_0",
        "jobs_25_workers_3_minutes_5_startup_1441",
        "jobs_25_workers_3_minutes_5_startup_-1",
    ):
        with pytest.raises(HTTPException) as error:
            selected(bad)
        assert error.value.detail["code"] == "INVALID_SELECTION"

    # Older saved charts keep their original timing and accept the previous anchors.
    del block["time_controls"]
    assert safe_block(block) == block
    assert "= 20 min" in selected("jobs_25_workers_3")
    with pytest.raises(HTTPException) as error:
        selected("jobs_25_workers_3_minutes_5_startup_0")
    assert error.value.detail["code"] == "INVALID_SELECTION"


def test_chart_rejects_mislabeled_time_control():
    block = Diagram(
        kind="parameter_chart",
        title="Tasks",
        jobs=24,
        workers=2,
        minutes_per_job=2,
        startup_minutes=2,
        items=[],
    ).block()
    block["time_controls"]["startup_minutes"]["default"] = 1
    assert safe_block(block)["kind"] == "text"
