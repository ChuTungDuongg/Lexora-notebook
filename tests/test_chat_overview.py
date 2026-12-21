import json

from backend.chat.content import payload, verify
from backend.chat.overview import overview_claims, section_starts, sections


def test_sections_use_distinct_headings_and_do_not_treat_running_header_as_section():
    headings = [(1, "Running title"), (2, "Running title"), (3, "Methods"), (5, "Results")]
    assert section_starts(7, headings) == [1, 3, 5]
    assert section_starts(14, [(2, "Running title"), (3, "Running title")]) == [1, 4, 8, 11]


def test_summary_verifies_several_sources_per_group_and_keeps_late_evidence():
    hits = {
        "a": {"document_version_id": "doc", "page_number": 1, "excerpt": "We measured the stream."},
        "b": {"document_version_id": "doc", "page_number": 2, "excerpt": "The first visit was in April."},
        "c": {
            "document_version_id": "doc",
            "page_number": 7,
            "excerpt": "The team did not measure rainfall.",
        },
    }
    scope = sections(hits, {"doc": [1, 6]})
    request = json.loads(
        payload(
            "test",
            dict(
                scoped=True,
                sources={k: v["excerpt"] for k, v in hits.items()},
                summary="en",
                summary_sections=scope,
                images=[],
            ),
        )
    )
    assert "summary_groups" in request["text"]["format"]["schema"]["required"]
    assert scope == [["a", "b"], ["c"]]
    first = dict(section=0, evidence=[dict(source="a", sentences=[0]), dict(source="b", sentences=[0])])
    last = dict(section=1, evidence=[dict(source="c", sentences=[0])])
    raw = dict(route="sources", text="", citations=[], language="en")
    state, blocks = verify(
        json.dumps(dict(raw, summary_groups=[last, first])),
        hits,
        True,
        None,
        summary="en",
        summary_sections=scope,
    )
    assert state == "completed"
    assert [block["citation_ids"] for block in blocks] == [[], ["a", "b"], ["c"]]
    assert "rainfall" in blocks[-1]["text"]

    wrong_group = dict(section=1, evidence=[dict(source="a", sentences=[0])])
    claims, covered = overview_claims([first, wrong_group], scope, {k: v["excerpt"] for k, v in hits.items()})
    assert covered == 1
    assert claims[0][1] == ["a", "b"]
    _, partial = verify(
        json.dumps(dict(raw, summary_groups=[first, wrong_group])),
        hits,
        True,
        None,
        summary="en",
        summary_sections=scope,
    )
    assert "only part" in partial[-1]["text"]
