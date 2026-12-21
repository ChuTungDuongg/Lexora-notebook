import json

import pytest

from backend.chat.composition import request, validate, validate_blocks
from backend.chat.content import safe_block
from backend.chat.quantities import consistent


def test_keeps_natural_prose_with_multiple_exact_sources():
    hits = {
        "one": {"excerpt": "The team collected 30 samples."},
        "two": {"excerpt": "Only samples taken at dawn were included."},
    }
    answer = dict(
        route="answer",
        language="vi",
        follow_up="Bạn muốn xem phần phương pháp trước không?",
        claims=[
            dict(
                kind="fact",
                support="supported",
                text="Nhóm chỉ lấy mẫu lúc bình minh và thu được 30 mẫu.",
                evidence=[dict(source=key, quote=hit["excerpt"]) for key, hit in hits.items()],
            )
        ],
    )
    status, blocks = validate(json.dumps(answer), hits)
    assert status == "completed"
    assert blocks[0] == (answer["claims"][0]["text"], ["one", "two"])
    for evidence, claim in [
        (answer["claims"][0]["evidence"], "Nhóm đã thu được 90 mẫu."),
        ([dict(source="private", quote="The team collected 30 samples.")], "Họ thu được 30 mẫu."),
        ([dict(source="one", quote="The team collected 30 samples")], "Họ thu được 30 mẫu."),
        (answer["claims"][0]["evidence"], "<script>Họ thu được 30 mẫu.</script>"),
    ]:
        answer["claims"].append(dict(kind="fact", support="supported", text=claim, evidence=evidence))
        status, blocks = validate(json.dumps(answer), hits)
        assert status == "completed"
        assert blocks[0][0] == answer["claims"][0]["text"]
        assert blocks[1][1] == []
        assert claim not in [text for text, _ in blocks]
        answer["claims"].pop()


@pytest.mark.parametrize(
    "source,answer,expected",
    [
        ("The workshop lasted 20 minutes.", "Buổi hướng dẫn kéo dài 20 phút.", True),
        ("The workshop lasted 120 seconds.", "Buổi hướng dẫn kéo dài 2 phút.", True),
        ("The beam is 2 meters long.", "Dầm dài 200 cm.", True),
        ("The flask holds 1 liter.", "Bình chứa 1000 mL.", True),
        ("The workshop lasted 20 minutes.", "Buổi hướng dẫn kéo dài 20 giây.", False),
        ("The room is 40 m².", "Phòng rộng 40 m.", False),
        ("The beam is 2 meters long.", "Dầm dài 3 m.", False),
        ("The beam is 1,234 m long.", "Dầm dài 1234 m.", False),
    ],
)
def test_quantities_check_dimensions_and_equivalent_units(source, answer, expected):
    assert consistent(answer, [source]) is expected


@pytest.mark.parametrize(
    "kind,support,claim,shown",
    [
        ("paraphrase", "supported", "Họ bắt đầu làm mát trước khi bật quạt.", True),
        ("inference", "supported", "Việc bật quạt không thể là mốc bắt đầu làm mát.", True),
        ("example", "supported", "Hãy hình dung phòng đã mát dần trước khi có tiếng quạt.", True),
        ("fact", "contradicted", "Họ bật quạt trước khi bắt đầu làm mát.", False),
        ("inference", "insufficient", "Quạt là nguyên nhân làm nhiệt độ giảm.", False),
        ("fact", "insufficient", "Hai đội sử dụng cùng một dụng cụ đo.", False),
        ("external", "supported", "Quạt có thể dùng động cơ không chổi than.", False),
    ],
)
def test_unsupported_or_external_claims_are_not_rendered(kind, support, claim, shown):
    source = "Cooling started before the fan was turned on."
    answer = dict(
        route="answer",
        language="vi",
        follow_up="",
        claims=[dict(kind=kind, support=support, text=claim, evidence=[dict(source="s", quote=source)])],
    )
    status, blocks = validate(json.dumps(answer), {"s": {"excerpt": source}})
    assert any(claim in text and citations == ["s"] for text, citations in blocks) is shown
    assert status == ("completed" if shown else "insufficient_evidence")


def test_missing_fact_can_be_explained_with_a_verified_limitation():
    source = "The team did not record the start time."
    answer = dict(
        route="insufficient",
        language="vi",
        follow_up="",
        claims=[
            dict(
                kind="paraphrase",
                support="supported",
                text="Nhóm không ghi lại thời điểm bắt đầu.",
                evidence=[dict(source="s", quote=source)],
            )
        ],
    )
    assert validate(json.dumps(answer), {"s": {"excerpt": source}}) == (
        "insufficient_evidence",
        [("Nhóm không ghi lại thời điểm bắt đầu.", ["s"])],
    )


def test_old_schema_and_null_diagram_stay_text_only():
    hits = {"s1": {"excerpt": "The team collected 30 samples."}}
    old_response = dict(
        route="answer",
        language="en",
        follow_up="Would you like to check the next step?",
        claims=[
            dict(
                kind="fact",
                support="supported",
                text="The team collected 30 samples.",
                evidence=[dict(source="s1", quote=hits["s1"]["excerpt"])],
            )
        ],
    )
    for payload in (old_response, {**old_response, "diagram": None}):
        status, blocks = validate_blocks(json.dumps(payload), hits)
        assert status == "completed"
        assert [block["kind"] for block in blocks] == ["text", "text"]
        assert blocks[0]["text"] == "The team collected 30 samples."
        assert blocks[0]["citation_ids"] == ["s1"]
        assert blocks[1]["text"] == "Would you like to check the next step?"
        assert all(safe_block(block) == block for block in blocks)


@pytest.mark.parametrize("kind", ["process", "pyramid"])
def test_valid_optional_source_backed_diagram_renders_alongside_prose(kind):
    hits = {
        "one": {"excerpt": "First, the team collected 30 samples at dawn."},
        "two": {"excerpt": "Next, each sample was filtered before recording."},
    }
    answer = dict(
        route="answer",
        language="vi",
        follow_up="Bạn muốn xem chi tiết bước lọc không?",
        claims=[
            dict(
                kind="fact",
                support="supported",
                text="Nhóm thu 30 mẫu lúc bình minh rồi lọc từng mẫu trước khi ghi nhận.",
                evidence=[dict(source=key, quote=hit["excerpt"]) for key, hit in hits.items()],
            )
        ],
        diagram=dict(
            kind=kind,
            title="Trình tự xử lý mẫu",
            items=[
                dict(
                    id="step1",
                    label="Bước 1",
                    text="Thu 30 mẫu lúc bình minh.",
                    evidence=[dict(source="one", quote=hits["one"]["excerpt"])],
                ),
                dict(
                    id="step2",
                    label="Bước 2",
                    text="Lọc từng mẫu trước khi ghi nhận.",
                    evidence=[dict(source="two", quote=hits["two"]["excerpt"])],
                ),
            ],
        ),
    )
    status, blocks = validate_blocks(json.dumps(answer), hits)
    assert status == "completed"
    assert [block["kind"] for block in blocks] == ["text", kind, "text"]
    assert blocks[0]["text"] == answer["claims"][0]["text"]
    assert blocks[0]["citation_ids"] == ["one", "two"]
    visual = blocks[1]
    assert visual["block_id"] == "visual"
    assert visual["origin"] == "source"
    assert visual["schema_version"] == 1
    assert visual["title"] == "Trình tự xử lý mẫu"
    assert visual["citation_ids"] == ["one", "two"]
    assert [item["id"] for item in visual["items"]] == ["step1", "step2"]
    assert blocks[2]["block_id"] == "b2"
    assert blocks[2]["text"] == answer["follow_up"]
    assert all(safe_block(block) == block for block in blocks)


@pytest.mark.parametrize(
    "bad_diagram",
    [
        dict(
            kind="process",
            title="Too few items",
            items=[
                dict(
                    id="step1",
                    label="Step 1",
                    text="Collect 30 samples.",
                    evidence=[dict(source="one", quote="First, the team collected 30 samples at dawn.")],
                )
            ],
        ),
        dict(
            kind="process",
            title="Duplicate ids",
            items=[
                dict(
                    id="dup",
                    label="Step 1",
                    text="Collect 30 samples.",
                    evidence=[dict(source="one", quote="First, the team collected 30 samples at dawn.")],
                ),
                dict(
                    id="dup",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
        dict(
            kind="process",
            title="Missing evidence",
            items=[
                dict(id="step1", label="Step 1", text="Collect 30 samples.", evidence=[]),
                dict(
                    id="step2",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
        dict(
            kind="process",
            title="Unauthorized source",
            items=[
                dict(
                    id="step1",
                    label="Step 1",
                    text="Collect 30 samples.",
                    evidence=[dict(source="private", quote="First, the team collected 30 samples at dawn.")],
                ),
                dict(
                    id="step2",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
        dict(
            kind="process",
            title="Incomplete quote",
            items=[
                dict(
                    id="step1",
                    label="Step 1",
                    text="Collect 30 samples.",
                    evidence=[dict(source="one", quote="the team collected 30 samples")],
                ),
                dict(
                    id="step2",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
        dict(
            kind="process",
            title="Wrong quantity",
            items=[
                dict(
                    id="step1",
                    label="Step 1",
                    text="Collect 90 samples.",
                    evidence=[dict(source="one", quote="First, the team collected 30 samples at dawn.")],
                ),
                dict(
                    id="step2",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
        dict(
            kind="process",
            title="<script>alert(1)</script>",
            items=[
                dict(
                    id="step1",
                    label="Step 1",
                    text="Collect 30 samples.",
                    evidence=[dict(source="one", quote="First, the team collected 30 samples at dawn.")],
                ),
                dict(
                    id="step2",
                    label="Step 2",
                    text="Filter each sample.",
                    evidence=[dict(source="two", quote="Next, each sample was filtered before recording.")],
                ),
            ],
        ),
    ],
)
def test_invalid_diagram_is_dropped_visibly_while_preserving_prose(bad_diagram):
    hits = {
        "one": {"excerpt": "First, the team collected 30 samples at dawn."},
        "two": {"excerpt": "Next, each sample was filtered before recording."},
    }
    answer = dict(
        route="answer",
        language="en",
        follow_up="Would you like more details?",
        claims=[
            dict(
                kind="fact",
                support="supported",
                text="The team collected 30 samples at dawn and filtered each sample.",
                evidence=[dict(source=key, quote=hit["excerpt"]) for key, hit in hits.items()],
            )
        ],
        diagram=bad_diagram,
    )
    status, blocks = validate_blocks(json.dumps(answer), hits)
    assert status == "completed"
    assert [block["kind"] for block in blocks] == ["text", "text"]
    assert blocks[0]["text"] == answer["claims"][0]["text"]
    assert blocks[0]["citation_ids"] == ["one", "two"]
    assert blocks[1]["citation_ids"] == []
    assert "diagram" in blocks[1]["text"].lower()


def test_request_schema_requires_nullable_diagram_in_strict_mode():
    body = request(
        "gpt-test",
        dict(
            question="Show a diagram of this process.",
            history=[],
            quotes=[],
            preferences=[],
            sources={"one": "First, collect samples."},
            locations={"one": {"document": 1, "page": 1}},
        ),
        2800,
    )
    payload = json.loads(body)
    schema = payload["text"]["format"]["schema"]
    assert payload["text"]["format"]["strict"] is True
    assert "diagram" in schema["required"]
    assert "default" not in schema["properties"]["diagram"]
    assert schema["$defs"]["GroundedDiagram"]["additionalProperties"] is False
    assert schema["$defs"]["DiagramStep"]["additionalProperties"] is False
    assert schema["$defs"]["Evidence"]["properties"]["source"] == {"type": "string", "enum": ["one"]}


def test_partial_limit_keeps_citation_and_records_only_ids_for_dropped_claims():
    limitation = "The study did not record its finishing time."
    missing = dict(
        kind="limitation", support="supported", text=limitation,
        evidence=[dict(source="public", quote=limitation)],
    )
    answer = dict(
        route="partial", language="en", claims=[missing],
        follow_up="Would you like to check the appendices?",
    )
    hits = {"public": {"excerpt": limitation}}
    diagnostics = {}
    status, blocks = validate_blocks(json.dumps(answer), hits, diagnostics)
    assert status == "completed"
    assert [(block["text"], block["citation_ids"]) for block in blocks] == [
        (limitation, ["public"]),
        (answer["follow_up"], []),
    ]
    assert diagnostics == {}
    answer["claims"].append(dict(missing, evidence=[dict(source="outside_scope", quote=limitation)]))
    _, blocks = validate_blocks(json.dumps(answer), hits, diagnostics)
    assert blocks[0]["citation_ids"] == ["public"]
    assert len(blocks) == 2
    assert diagnostics == {"claim_rejections": [{"id": "claim-2", "reason": "SOURCE_NOT_IN_CONTEXT"}]}


def test_rc2_checks_review_all_candidates_and_prefer_requested_concepts():
    excerpt = "A brass band expands when its temperature rises."
    checks = [
        dict(
            concept=f"concept {i}",
            priority="required" if i > 5 else "optional",
            check=dict(question=f"What does observation {i} show?", hint="Consider the direction of the change.",
                       answers=[dict(label="The band expands", explanation=excerpt),
                                dict(label="The band contracts", explanation="The direction is reversed.")],
                       correct=0),
            evidence=[dict(source="passage", quote=excerpt)],
        )
        for i in range(1, 8)
    ]
    answer = dict(route="answer", language="en", claims=[], follow_up="", requested_count=5, checks=checks)
    diagnostics = {}
    state, blocks = validate_blocks(json.dumps(answer), {"passage": {"excerpt": excerpt}}, diagnostics, rc2=True)
    assert state == "completed"
    assert [b["block_id"] for b in blocks] == [f"check_{i}" for i in range(1, 6)]
    assert [b["data"]["question"] for b in blocks[:2]] == [c["check"]["question"] for c in checks[-2:]]
    assert diagnostics["exercises_verified"] == 7


def test_rc2_discloses_count_when_valid_evidence_is_unavailable():
    answer = dict(route="partial", language="en", claims=[], follow_up="", requested_count=5, checks=[])
    status, blocks = validate_blocks(json.dumps(answer), {}, rc2=True)
    assert status == "insufficient_evidence"
    assert len(blocks) == 1 and "0/5" in blocks[0]["text"]


def test_rc2_reports_a_missing_explicit_visual():
    excerpt = "The empty container is weighed before packing."
    answer = dict(route="answer", language="en", follow_up="", requested_count=None, checks=[], claims=[
        dict(kind="fact", support="supported", text=excerpt, evidence=[dict(source="s", quote=excerpt)])
    ])
    diagnostics = {}
    _, blocks = validate_blocks(json.dumps(answer), {"s": {"excerpt": excerpt}}, diagnostics,
                                rc2=True, requested_visual="process")
    assert all(block["kind"] == "text" for block in blocks)
    assert "requested diagram" in blocks[-1]["text"]
    assert diagnostics["diagram_rejection"] == "REQUESTED_VISUAL_NOT_DELIVERED"


def test_rc2_preserves_valid_quiz_when_other_outputs_are_invalid():
    excerpt = "A levee redirects water away from neighboring fields."
    evidence = [dict(source="passage", quote=excerpt)]
    answer = dict(
        route="partial", language="en", claims=[], follow_up="", requested_count=1,
        diagram=dict(kind="tree", title="Flood prevention", items=[]), unsupported_visual="mind_map",
        checks=[dict(concept="purpose", priority="required", evidence=evidence, check=dict(
            question="What does the levee do?", hint="Think about the water's movement.",
            answers=[dict(label="Redirects water", explanation=excerpt),
                     dict(label="Stores grain", explanation="The levee acts on water.")],
            correct=0,
        ))],
    )
    diagnostics = {}
    state, blocks = validate_blocks(json.dumps(answer), {"passage": {"excerpt": excerpt}}, diagnostics, rc2=True)
    assert state == "completed" and blocks[0]["kind"] == "quick_check"
    assert blocks[0]["citation_ids"] == ["passage"]
    assert "not available" in blocks[-1]["text"]
    assert diagnostics["task_outcome"] == "partial" and diagnostics["invalid_blocks"] == ["diagram"]


def test_rc2_study_time_is_checked_against_user_constraint_not_pdf():
    excerpt = "The outline identifies the individual parts of the leaf."
    answer = dict(
        route="answer", language="en", claims=[], follow_up="", requested_count=None, checks=[], grounding="general",
        study_plan=dict(steps=[dict(minutes=6, activity="Sketch and label the leaf.",
                                    evidence=[dict(source="leaf", quote=excerpt)]),
                               dict(minutes=2, activity="Cover the labels and recall them.", evidence=[])]),
    )
    hits = {"leaf": {"excerpt": excerpt}}
    state, blocks = validate_blocks(json.dumps(answer), hits, rc2=True, question="I have 8 minutes to review.")
    assert state == "completed" and [b["citation_ids"] for b in blocks] == [["leaf"], []]
    diagnostics = {}
    state, _ = validate_blocks(json.dumps(answer), hits, diagnostics, rc2=True, question="I have 7 minutes.")
    assert state == "insufficient_evidence" and diagnostics["study_plan_rejection"] == "INVALID_TIME_ALLOCATION"
    answer["needs_quiz_results"] = True
    _, blocks = validate_blocks(json.dumps(answer), hits, rc2=True, question="What did I get wrong?")
    assert len(blocks) == 1 and "don't have submitted quiz results" in blocks[0]["text"]


def test_rc21_adaptive_grounding_keeps_background_out_of_document_only_mode():
    excerpt = "Sufficient space reduces crowding near the exits."
    answer = dict(
        route="answer", language="en", grounding="hybrid", follow_up="", requested_count=None, checks=[],
        claims=[dict(kind="fact", support="supported", text=excerpt, evidence=[dict(source="a", quote=excerpt)])],
        supplemental=[
            dict(kind="illustration", text="Imagine several classmates trying to leave through the same doorway."),
            dict(kind="general_knowledge", text="All exits should be exactly 30 meters apart."),
            dict(kind="user_constraint", text="I am preparing a short lesson."),
            dict(kind="user_constraint", text="I am a construction expert."),
        ],
    )
    hits = {"a": {"excerpt": excerpt}}
    question = "I am preparing a short lesson. Can you explain this?"
    _, blocks = validate_blocks(json.dumps(answer), hits, rc2=True, question=question)
    assert [b["citation_ids"] for b in blocks] == [["a"], [], []]
    assert "Example" in blocks[1]["text"] and "Your constraint" in blocks[2]["text"]
    _, blocks = validate_blocks(json.dumps(answer), hits, rc2=True, question=question, knowledge_scope="documents")
    assert [b["text"] for b in blocks] == [excerpt]
    answer["claims"] = []
    answer["grounding"] = "general"
    answer["supplemental"] = [dict(kind="recommendation", text="Review the hardest concept first.")]
    state, blocks = validate_blocks(json.dumps(answer), {}, rc2=True, question=question)
    assert state == "completed" and blocks[0]["citation_ids"] == []


def test_scoped_reading_task_is_shared_and_ineligible_for_explicit_visuals():
    from backend.chat.context import reading_task

    question = "Tóm tắt toàn bộ tài liệu giúp tôi."
    run = dict(coverage={}, scope={"type": "document"}, options={"mode": "standard"})
    task = reading_task(run, question)
    assert task["summary"] == "vi"
    run["options"]["visual"] = "process"
    assert reading_task(run, question) == dict(teaching=None, summary=None)
    run["coverage"] = {"reading_task": task}
    assert reading_task(run, "") == task
