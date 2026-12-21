import json
from types import SimpleNamespace

from backend.chat.content import annotation, payload, safe_block, verify
from backend.chat.practice import build_practice, practice_request


def inventory():
    terms = ("thủy tinh", "nhôm", "gỗ sồi", "sợi len", "thép")
    labels = ("Bình đo", "Tay cầm", "Khung mẫu", "Lớp đệm", "Giá đỡ")
    return {
        f"source_{index}": (f"{label} trong thiết bị này được làm bằng {term}.", term)
        for index, (label, term) in enumerate(zip(labels, terms, strict=True))
    }


def requested_items(passages, *, cards=False):
    alternatives = [term for _, term in passages.values()]
    return [
        dict(source=source, sentence=sentence, answer=answer, options=[] if cards else alternatives)
        for source, (sentence, answer) in passages.items()
    ]


def test_scoped_practice_reserves_output_for_the_requested_number_of_items():
    def quota(question):
        body = payload(
            "test", dict(question=question, scoped=True, sources={"src": "A sentence."}, images=[])
        )
        return json.loads(body)["max_output_tokens"]

    ordinary = quota("Explain this passage.")
    single = quota("Tạo một câu trắc nghiệm.")
    assert ordinary < single == quota("Giải thích đoạn này rồi cho một câu kiểm tra.")
    assert single <= quota("Tạo ba câu trắc nghiệm.") < quota("Tạo năm câu trắc nghiệm.")
    assert quota("Tạo tám câu trắc nghiệm.") == quota("Tạo 100 câu trắc nghiệm.")


def test_five_scoped_questions_have_distinct_evidence_and_stable_annotations():
    passages = inventory()
    texts = {key: pair[0] for key, pair in passages.items()}
    question = "Tạo 5 câu trắc nghiệm, giải thích sau khi tôi trả lời."
    schema = json.loads(payload("test", dict(question=question, scoped=True, sources=texts, images=[])))
    practice = schema["text"]["format"]["schema"]["properties"]["practice_items"]
    assert practice["maxItems"] == 7
    assert practice["items"]["properties"]["source"]["enum"] == list(texts)
    raw = dict(
        route="sources",
        citations=list(passages),
        text="",
        language="vi",
        next_action="teach",
        practice_items=requested_items(passages),
    )
    state, blocks = verify(
        json.dumps(raw),
        {key: {"excerpt": text} for key, text in texts.items()},
        True,
        None,
        question=question,
    )
    assert state == "completed"
    note, *checks = blocks
    assert "phản hồi" in note["text"]
    assert [block["block_id"] for block in checks] == [f"check_{i}" for i in range(1, 6)]
    assert len({block["data"]["question"] for block in checks}) == 5
    for i, (block, (sentence, term)) in enumerate(zip(checks, passages.values(), strict=True), 1):
        assert block == safe_block(block)
        assert block["data"]["lesson_index"] == i and block["data"]["lesson_total"] == 5
        assert block["citation_ids"][0] == f"source_{i - 1}"
        assert sentence not in block["fallback"]
        open_question = SimpleNamespace(value="check_open", start=None, end=None)
        assert sentence not in annotation(block, open_question)
        selected = SimpleNamespace(value=f"check_{block['data']['correct']}", start=None, end=None)
        assert term in annotation(block, selected) and sentence in annotation(block, selected)


def test_scoped_flashcard_reveal_is_independent_and_unverified_items_are_rejected():
    sources = inventory()
    texts = {key: pair[0] for key, pair in sources.items()}
    match = practice_request("Cho mình ba thẻ lật để ôn nhé.")
    assert match == ("flashcard", 3)
    items = requested_items(sources, cards=True)
    blocks = build_practice(
        [
            items[0],
            items[0],
            dict(items[1], source="unauthorized"),
            dict(items[2], sentence="Unverified text."),
        ],
        texts,
        list(texts),
        *match,
        english=False,
    )
    assert len(blocks) == 1
    block = blocks[0]
    assert block == safe_block(block)
    assert block["kind"] == "flashcard" and block["block_id"] == "card_1"
    assert texts["source_0"] not in block["fallback"]
    hidden = SimpleNamespace(value="card_front", start=None, end=None)
    visible = SimpleNamespace(value="card_revealed", start=None, end=None)
    assert block["data"]["back"] not in annotation(block, hidden)
    assert texts["source_0"] in annotation(block, visible)


def test_scoped_quiz_reports_validated_count_instead_of_fabricating_questions():
    passages = inventory()
    texts = {key: pair[0] for key, pair in passages.items()}
    first = requested_items(passages)[0]
    raw = dict(
        route="sources",
        citations=["source_0"],
        text="",
        language="vi",
        next_action="teach",
        practice_items=[first, first],
    )
    question = "Cho mình năm câu điền khuyết."
    diagnostics = {}
    state, blocks = verify(
        json.dumps(raw),
        {key: {"excerpt": text} for key, text in texts.items()},
        True,
        None,
        question=question,
        diagnostics=diagnostics,
    )
    assert state == "completed"
    assert "1/5" in blocks[0]["text"]
    assert blocks[1]["block_id"] == "check"
    assert blocks[1]["data"]["mode"] == "cloze"
    assert blocks[1] == safe_block(blocks[1])
    assert diagnostics == {
        "category": "EXERCISE_VALIDATION_FAILED",
        "exercises_requested": 5,
        "exercises_proposed": 2,
        "exercises_verified": 1,
        "exercise_reject_duplicate": 1,
    }


def test_scoped_multi_question_quiz_does_not_fall_back_to_legacy_single_item():
    passages = inventory()
    texts = {key: pair[0] for key, pair in passages.items()}
    entry = requested_items(passages)[0]
    state, blocks = verify(
        json.dumps(
            dict(
                route="sources",
                citations=list(texts),
                text="",
                language="vi",
                next_action="teach",
                practice={key: value for key, value in entry.items() if key != "sentence"},
            )
        ),
        {key: {"excerpt": text} for key, text in texts.items()},
        True,
        None,
        question="Tạo năm câu trắc nghiệm giúp mình.",
    )
    assert state == "insufficient_evidence"
    assert [b["kind"] for b in blocks] == ["text"]
    assert "0/5" in blocks[0]["text"]
