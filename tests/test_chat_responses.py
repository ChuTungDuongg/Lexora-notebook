"""Offline checks of the reply boundary. These do not grade candidate quality."""

import json

import pytest

from backend.chat.content import payload, verify
from backend.chat.grounded import measurement


def response(**changes):
    data = dict(route="direct", text="Consider the two possible causes.", citations=[])
    return json.dumps({**data, **changes})


def fields(scoped, **options):
    data = dict(scoped=scoped, sources={"s1": "A", "s2": "B"} if scoped else {}, **options)
    return json.loads(payload("test", data))["text"]["format"]["schema"]["properties"]


def test_routes_and_citations_must_match_scope():
    direct = fields(False)
    assert "sources" not in direct["route"]["enum"]
    assert direct["citations"]["maxItems"] == 0
    scoped = fields(True)
    assert "direct" not in scoped["route"]["enum"]
    assert scoped["citations"]["items"]["enum"] == ["s1", "s2"]
    assert scoped["diagram"] == {"type": "null"}
    assert verify(response(route="sources"), {}, False, None)[0] == "failed"
    assert verify(response(citations=["s1"]), {}, False, None)[0] == "failed"


def test_search_proposals_are_separate_from_citations():
    raw = response(next_action="search_consent", arguments={"query": "indoor wind speeds"})
    state, blocks = verify(raw, {}, False, None)
    assert state == "completed" and len(blocks) == 2 and not any(b["citation_ids"] for b in blocks)
    assert "indoor wind speeds" in blocks[-1]["text"] and "duyệt" in blocks[-1]["text"]
    for q in ["", "https://invalid.test", "password secret"]:
        bad = response(next_action="search_consent", arguments={"query": q})
        assert verify(bad, {}, False, None)[0] == "failed"


@pytest.mark.parametrize("kind", ["process", "pyramid", "parameter_chart"])
def test_server_owns_interaction_hints_and_validates_items(kind):
    diagram = dict(
        kind=kind,
        title="Demo",
        jobs=10,
        minutes_per_job=2,
        startup_minutes=1,
        items=[dict(id="item_a", label="One", text="Demonstration")],
    )
    raw = response(text="I cannot make interactive diagrams.", diagram=diagram, language="en")
    state, blocks = verify(raw, {}, False, kind)
    assert state == "completed" and [b["kind"] for b in blocks] == ["text", kind]
    assert "cannot" not in blocks[0]["text"]
    assert blocks[1]["fallback"]
    diagram["title"] = "<script>"
    raw = response(text="Readable fallback", diagram=diagram)
    assert [b["text"] for b in verify(raw, {}, False, kind)[1]] == ["Readable fallback"]


def test_derived_comparison_only_uses_verified_measurements():
    hits = {
        "x": dict(document_version_id="v1", excerpt="Old reading: 22.8 miles per hour"),
        "y": dict(document_version_id="v2", excerpt="New reading: 33.4 miles per hour"),
    }
    raw = response(
        route="sources",
        reading="compare_limits",
        language="en",
        citations=["x", "x", "y"],
        text="The difference is 99 due to a better engine.",
    )
    state, blocks = verify(raw, hits, True, None, order=["v2", "v1"])
    assert state == "completed"
    assert "10.6 miles per hour" in blocks[0]["text"]
    assert blocks[0]["citation_ids"] == ["x", "y"]
    assert "Document 2" in blocks[1]["text"] and "Document 1" in blocks[2]["text"]
    assert "causation" in blocks[-1]["text"]
    assert "99" not in str(blocks) and "engine" not in str(blocks)
    assert verify(raw, dict(x=hits["x"]), True, None)[0] == "failed"


def test_mixed_units_and_percentage_points():
    raw = response(route="sources", reading="compare", citations=["x", "y"])
    hits = {"x": {"excerpt": "A: 20%"}, "y": {"excerpt": "B: 30%"}}
    blocks = verify(raw, hits, True, None)[1]
    assert "10 điểm phần trăm" in blocks[0]["text"]
    hits["x"]["excerpt"] = "A: 20 kg"
    blocks = verify(raw, hits, True, None)[1]
    assert "khác đơn vị" in blocks[-1]["text"] and all("=" not in b["text"] for b in blocks)


@pytest.mark.parametrize("snippet", ["About 20 kg", "Loss: <20 kg", "Range: 2-5 kg", "A: 1,234 kg", "A: 20"])
def test_ambiguous_quantities_are_not_computed(snippet):
    assert measurement(snippet) is None


def test_partial_response_cannot_invent_a_missing_topic():
    question = "What is the temperature and where was it measured?"
    source = {"one": {"excerpt": "T: 14 °C"}}
    raw = response(
        route="partial", reading="value", language="en", unanswered="where was it measured", citations=["one"]
    )
    state, blocks = verify(raw, source, True, None, question=question)
    assert state == "completed" and blocks[0]["text"] == "14 °C"
    assert "where was it measured" in blocks[-1]["text"]
    raw = response(route="insufficient", language="en", unanswered="Pluto")
    state, blocks = verify(raw, {}, True, None, question=question)
    assert state == "insufficient_evidence" and "Pluto" not in str(blocks) and "verify" in blocks[0]["text"]
