import json

import pytest

from backend.chat.composition import request, validate, validate_blocks
from backend.chat.content import safe_block
from backend.chat.quantities import consistent, rc3_quantities, same_quantity, table_cells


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


def test_rc3_uses_admitted_table_rows_without_fabricating_quotes():
    rows = {
        "a": {"excerpt": "North | Region | Sales (USD) | Growth (%) | 120 | 10",
              "spans": [{"block_id": "north"}, {"block_id": "sales"}]},
        "b": {"excerpt": "South | Region | Sales (USD) | Growth (%) | 150 | 25",
              "spans": [{"block_id": "south"}, {"block_id": "growth"}]},
        "c": {"excerpt": "Operating costs were not reported."},
    }
    claim = dict(kind="fact", support="supported", text="North sold 120 USD and South sold 150 USD.",
                 evidence=[dict(source="a", quote=None), dict(source="b", quote=None)],
                 cells=[dict(source="a", column=1), dict(source="b", column=1)])
    limitation = dict(kind="limitation", support="supported", text="Operating costs were not reported.",
                      evidence=[dict(source="c", quote=rows["c"]["excerpt"])])
    answer = dict(route="answer", language="en", follow_up="", requested_count=None, checks=[],
                  claims=[claim, limitation])
    _, blocks = validate_blocks(json.dumps(answer), rows, rc2=True, table_refs=True)
    assert [b["citation_ids"] for b in blocks] == [["a", "b"], ["c"]]
    assert blocks[0]["text"] == "North · Sales (USD) = 120\nSouth · Sales (USD) = 150"
    _, blocks = validate_blocks(json.dumps(answer), rows, rc2=True)
    assert [b["citation_ids"] for b in blocks] == [["c"]]
    for text, evidence in (
        ("South sold 170 USD.", claim["evidence"]),
        ("South sold 150 kg.", claim["evidence"]),
        (claim["text"], [dict(source="a", quote="South | Sales (USD) | 150")]),
        ("Costs were reported.", [dict(source="c", quote=None)]),
        (claim["text"], [dict(source="unadmitted", quote=None)]),
    ):
        answer["claims"][0] = dict(claim, text=text, evidence=evidence, cells=[])
        diagnostics = {}
        _, blocks = validate_blocks(json.dumps(answer), rows, diagnostics, rc2=True, table_refs=True)
        assert [b["citation_ids"] for b in blocks] == [["c"]]
        assert diagnostics["task_outcome"] == "partial"


@pytest.mark.parametrize(
    "operation,text,first,last,expected",
    [
        ("difference", "The change was $300.", ("a", "$1,200"), ("b", "$1.500"), None),
        ("difference", "Variation: -$300.", ("b", "$1,500"), ("a", "$1,200"), None),
        ("percent_change", "The change was 25%.", ("a", "$1,200"), ("b", "$1,500"), None),
        ("percent_change", "Variation: -20%.", ("b", "$1,500"), ("a", "$1,200"), None),
        (None, "The depth was 2 kg.", None, None, "TABLE_CELL_REFERENCE_REQUIRED"),
        (None, "The contribution was $7.", None, None, "TABLE_CELL_REFERENCE_REQUIRED"),
        (None, "The budget was €1,200.", None, None, "TABLE_CELL_REFERENCE_REQUIRED"),
        ("difference", "The change was $7.", ("a", "$1,200"), ("b", "$1,500"),
         "CALCULATION_RESULT_MISMATCH"),
        ("difference", "The change was $300.", ("a", "$1,200"), ("b", "$1,520"),
         "AMBIGUOUS_OR_UNSUPPORTED_OPERAND"),
        ("difference", "The change was $300.", ("a", "$1,200"), ("other", "$1,500"), "OPERAND_NOT_CITED"),
        ("difference", "The change was $1,500.", ("a", "$1,200"), ("b", "$2,700"), "DIFFERENT_TABLE_COLUMNS"),
        ("difference", "The change was $300.", ("a", "$1,200"), ("b", "2 m"), "DIFFERENT_TABLE_COLUMNS"),
        ("difference", "The change was 300.", ("a", "$1,200"), ("b", "$1,500"),
         "CALCULATION_RESULT_MISMATCH"),
        ("percent_change", "The change was 10%.", ("a", "$0"), ("b", "$2,700"), "INVALID_PERCENT_BASE"),
    ],
)
def test_rc3_validates_numeric_evidence_and_calculation(operation, text, first, last, expected):
    rows = {
        source: {"excerpt": row, "spans": [{"block_id": "label"}, {"block_id": "cell"}]}
        for source, row in {
            "a": "Alpha | Site | Budget in dollars | Costs in dollars | Contribution in dollars | Depth (m)"
                 " | 1,200 | 0 | N/A | 2",
            "b": "Beta | Site | Budget in dollars | Costs in dollars | Contribution in dollars | Depth (m)"
                 " | 1,500 | 2,700 | N/A | 2",
        }.items()
    }
    claim = dict(kind="fact", support="supported", text=text,
                 evidence=[dict(source=key, quote=None) for key in rows])
    if operation:
        claim["calculation"] = dict(operation=operation, baseline=dict(zip(("source", "amount"), first, strict=True)),
                                    comparison=dict(zip(("source", "amount"), last, strict=True)))
    answer = dict(route="answer", language="en", follow_up="", requested_count=None, checks=[], claims=[claim])
    diagnostics = {}
    status, _ = validate_blocks(json.dumps(answer), rows, diagnostics, rc2=True, table_refs=True)
    if expected:
        assert status == "insufficient_evidence"
        rejection = diagnostics["claim_rejections"][0]
        assert rejection["id"] == "claim-1"
        assert rejection["numeric"]["code"] == expected
        assert rejection["numeric"]["evidence_ids"] == ["a", "b"]
        assert "Alpha" not in json.dumps(rejection)
    else:
        assert status == "completed"
        assert "claim_rejections" not in diagnostics


def test_rc3_matches_table_period_labels_without_treating_them_as_measurements():
    row = "October | Period | Output (kg) | 20"
    cell = table_cells(row)[1]
    admitted = [*rc3_quantities(cell.row), cell.quantity]
    expected = rc3_quantities("Tháng 10 sản xuất 20 kg.")
    assert all(any(same_quantity(value, source) for source in admitted) for value in expected)
    assert not any(same_quantity(rc3_quantities("10")[0], source) for source in admitted)
    assert not any(same_quantity(rc3_quantities("Tháng 9")[0], source) for source in admitted)
    assert not same_quantity(rc3_quantities("10 dollars per basket")[0], rc3_quantities("10 dollars")[0])


@pytest.mark.parametrize("text,operation", [
    ("Doanh thu tháng 3 là $1,500, tháng 4 là $1,200.", None),
    ("Doanh thu giảm 25%.", "percent_change"),
    ("Lợi nhuận tăng $300.", "difference"),
])
def test_rc3_does_not_publish_unverified_table_relationships(text, operation):
    rows = {
        key: dict(excerpt=f"{month} | Period | Revenue in dollars | {amount}",
                  spans=[dict(block_id=key), dict(block_id="column")])
        for key, month, amount in [("a", "March", "1,200"), ("b", "April", "1,500")]
    }
    rows["c"] = dict(excerpt="Operating costs were not reported.")
    claim = dict(kind="fact", support="supported", text=text,
                 evidence=[dict(source=key, quote=None) for key in ("a", "b")])
    if operation:
        claim["calculation"] = dict(operation=operation, baseline=dict(source="a", amount="$1,200"),
                                    comparison=dict(source="b", amount="$1,500"))
    limitation = dict(kind="limitation", support="supported", text="Không có số liệu chi phí.",
                      evidence=[dict(source="c", quote=rows["c"]["excerpt"])])
    answer = dict(route="answer", language="vi", follow_up="", requested_count=None,
                  checks=[], claims=[claim, limitation])
    status, blocks = validate_blocks(json.dumps(answer), rows, rc2=True, table_refs=True)
    assert status == "completed"
    assert text not in [block["text"] for block in blocks]
    assert blocks[-1]["text"] == limitation["text"]
    if operation:
        assert blocks[0]["citation_ids"] == ["a", "b"]
        assert blocks[0]["text"] == (
            "Revenue in dollars · March (1,200) → April (1,500). Thay đổi "
            + ("+25 %." if operation == "percent_change" else "+300 $.")
        )


@pytest.mark.parametrize("operation,first,last,expected", [
    ("difference", ("a", 1), ("b", 1), "−3 kg"),
    ("difference", ("b", 1), ("a", 1), "+3 kg"),
    ("percent_change", ("a", 1), ("b", 1), "−25 %"),
    ("difference", ("a", 2), ("b", 2), "0 kg"),
    ("difference", ("a", 1), ("b", 2), "DIFFERENT_TABLE_COLUMNS"),
    ("percent_change", ("a", 3), ("b", 3), "INVALID_PERCENT_BASE"),
    ("difference", ("a", 1), ("b", 4), "AMBIGUOUS_OR_UNSUPPORTED_OPERAND"),
])
def test_rc3_structured_comparison_uses_the_referenced_cells(operation, first, last, expected):
    rows = {
        key: dict(excerpt=row, spans=[dict(block_id=key), dict(block_id="column")])
        for key, row in [
            ("b", "South | Site | Input (kg) | Output (kg) | Waste (kg) | Loss (kg) | 9 | 12 | 2 | N/A"),
            ("a", "North | Site | Input (kg) | Output (kg) | Waste (kg) | Loss (kg) | 12 | 12 | 0 | N/A"),
        ]
    }
    claim = dict(kind="fact", support="supported", text="Khối lượng đầu ra tăng 999 kg.",
                 evidence=[dict(source=key, quote=None) for key in rows], cells=[],
                 calculation=dict(operation=operation,
                                  baseline=dict(source=first[0], column=first[1]),
                                  comparison=dict(source=last[0], column=last[1])))
    answer = dict(route="answer", language="vi", follow_up="", requested_count=None, checks=[], claims=[claim])
    diagnostics = {}
    status, blocks = validate_blocks(json.dumps(answer), rows, diagnostics, rc2=True, table_refs=True)
    if expected.isupper():
        assert status == "insufficient_evidence"
        assert diagnostics["claim_rejections"][0]["numeric"]["code"] == expected
    else:
        assert status == "completed"
        assert blocks[0]["citation_ids"] == [first[0], last[0]]
        assert "999" not in blocks[0]["text"]
        assert f"Thay đổi {expected}." in blocks[0]["text"]


def test_rc3_renders_shared_table_operands_once_and_keeps_distinct_metrics():
    rows = {
        key: dict(excerpt=row, spans=[dict(block_id=key), dict(block_id="columns")])
        for key, row in [
            ("a", "North | Site | Input (kg) | Output (kg) | 12 | 8"),
            ("b", "South | Site | Input (kg) | Output (kg) | 9 | 8"),
        ]
    }
    common = dict(kind="fact", support="supported", text="")
    both = [dict(source=key, quote=None) for key in rows]
    claims = [
        dict(common, cells=[dict(source="a", column=1)], evidence=[both[0]]),
        dict(common, cells=[dict(source="b", column=1)], evidence=[both[1]]),
        dict(common, cells=[dict(source="a", column=2)], evidence=[both[0]]),
    ]
    for operation in ("difference", "percent_change"):
        claims.append(dict(common, evidence=both, calculation=dict(
            operation=operation, baseline=dict(source="a", column=1), comparison=dict(source="b", column=1),
        )))
    answer = dict(route="answer", language="vi", follow_up="", requested_count=None, checks=[], claims=claims)
    status, blocks = validate_blocks(json.dumps(answer), rows, rc2=True, table_refs=True)
    assert status == "completed"
    assert [(block["text"], block["citation_ids"]) for block in blocks] == [
        ("Input (kg) · North (12) → South (9). Thay đổi −3 kg, −25 %.", ["a", "b"]),
        ("North · Output (kg) = 8", ["a"]),
    ]


def test_rc3_repair_preserves_citations_through_reader_block_decoding():
    from backend.chat.content import plain, safe_block
    from backend.chat.delivery import combine

    previous = [plain("A verified original fact.", 1, ["old"])]
    additions = [plain("A verified new fact.", 1, ["new"]), plain("A separate fact.", 2, ["another"])]
    blocks = [safe_block(block) for block in combine(previous, additions)]
    assert [block["block_id"] for block in blocks] == ["b1", "b3", "b2"]
    assert [block["citation_ids"] for block in blocks] == [["old"], ["new"], ["another"]]


def test_rc4_comparison_table_groups_verified_metrics_with_citations():
    rows = {
        key: dict(excerpt=excerpt, spans=[dict(block_id=key), dict(block_id="columns")])
        for key, excerpt in [
            ("a", "North | Site | Input (kg) | Output (kg) | 12 | 8"),
            ("b", "South | Site | Input (kg) | Output (kg) | 9 | 8"),
        ]
    }
    evidence = [dict(source=key, quote=None) for key in rows]
    claims = [
        dict(kind="fact", support="supported", text="", evidence=evidence, calculation=dict(
            operation=operation, baseline=dict(source="a", column=column),
            comparison=dict(source="b", column=column),
        ))
        for column, operation in [(1, "difference"), (1, "percent_change"), (2, "difference")]
    ]
    answer = dict(route="answer", language="vi", follow_up="", requested_count=None,
                  checks=[], claims=claims, comparison_table=True)
    status, blocks = validate_blocks(json.dumps(answer), rows, rc2=True, table_refs=True)
    assert status == "completed"
    assert len(blocks) == 1 and blocks[0]["citation_ids"] == ["a", "b"]
    assert blocks[0]["text"].splitlines() == [
        "| Chỉ tiêu | North | South | Mức thay đổi |",
        "| --- | ---: | ---: | ---: |",
        "| Input (kg) | 12 | 9 | −3 kg, −25 % |",
        "| Output (kg) | 8 | 8 | 0 kg |",
    ]
    answer["comparison_table"] = False
    status, blocks = validate_blocks(json.dumps(answer), rows, rc2=True, table_refs=True)
    assert status == "completed"
    assert len(blocks) == 2 and all("| ---" not in block["text"] for block in blocks)


def test_rc3_legacy_quiz_gate_cannot_discard_a_verified_study_plan():
    answer = dict(
        route="answer", language="en", claims=[], follow_up="", grounding="general",
        requested_count=None, checks=[], needs_quiz_results=True,
        study_plan=dict(steps=[dict(minutes=5, activity="Review the worked example.", evidence=[])]),
    )
    diagnostics = {}
    _, blocks = validate_blocks(json.dumps(answer), {}, diagnostics, rc2=True, table_refs=True,
                                question="I have 5 minutes to review.")
    assert diagnostics["legacy_quiz_gate_ignored"] is True
    assert any("Review the worked example." in block["text"] for block in blocks)
    _, legacy = validate_blocks(json.dumps(answer), {}, rc2=True, question="I have 5 minutes to review.")
    assert "don't have submitted quiz results" in legacy[0]["text"]


def test_rc3_documents_only_study_plan_requires_citations_and_respects_time():
    question = "Plan 10 minutes of practice using only this document."
    quote = "The review starts with a worked example."
    hits = {"a": {"excerpt": quote}}
    answer = dict(route="answer", language="en", claims=[], follow_up="", grounding="strict",
                  requested_count=None, checks=[], supplemental=[dict(kind="recommendation", text="Use external notes.")],
                  study_plan=dict(steps=[dict(minutes=10, activity="Rework the solved example.",
                                              evidence=[dict(source="a", quote=quote)])]))
    diagnostics = {}
    _, blocks = validate_blocks(json.dumps(answer), hits, diagnostics, rc2=True, table_refs=True,
                                question=question, knowledge_scope="documents")
    assert len(blocks) == 1 and blocks[0]["citation_ids"] == ["a"]
    assert "10 min" in blocks[0]["text"]
    for step in (
        dict(minutes=11, evidence=[dict(source="a", quote=quote)]),
        dict(minutes=10, evidence=[]),
        dict(minutes=10, evidence=[dict(source="unauthorized", quote=quote)]),
    ):
        answer["study_plan"]["steps"][0].update(step)
        status, blocks = validate_blocks(json.dumps(answer), hits, rc2=True, table_refs=True,
                                        question=question, knowledge_scope="documents")
        assert status == "insufficient_evidence"
        assert not blocks[0]["citation_ids"]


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
