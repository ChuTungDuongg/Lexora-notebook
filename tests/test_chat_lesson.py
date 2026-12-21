"""Replay, contextual references, data-only validation and user-initiated proposals."""

import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from test_chat import URL, send, start, write
from test_chat import client as client

from backend.ai.responses import Outcome, Usage
from backend.chat.content import annotation, payload, safe_block, teaching_overview_language, verify
from backend.chat.lesson import Lesson, pipeline
from backend.chat.proposals import proposal
from scripts.chat_trace import capture, confirmation


def test_interactive_lesson_roundtrip(client):
    path = start(client)
    data = {"text": "CI/CD hoạt động thế nào? Cho mình thử khi một bài kiểm thử bị lỗi."}
    run = send(client, path, data["text"], key="lesson1")
    assert run["status"] == "completed"
    assert send(client, path, data["text"], key="lesson1") == run
    url = URL + path + "/messages"
    last = client.get(url).json()["items"][-1]
    block = last["blocks"][0]
    assert block == pipeline().block()
    assert capture(client, last, [])["render_blocks"] == [block]
    assert client.get(url).json()["items"][-1]["blocks"] == [block]
    assert client.get("/api/user/usage").json()["total"] == 1
    marker = dict(
        kind="message_block", message_id=last["id"], revision=1, block_id="lesson", value="workers_9"
    )
    req = dict(text="Vì sao?", annotations=[marker], parent_message_id=last["id"])
    assert write(client, path + "/turns", req).status_code == 422
    marker["value"] = "workers_4"
    assert (
        send(client, path, "Vì sao?", annotations=[marker], parent_message_id=last["id"])["status"]
        == "completed"
    )


def test_lesson_semantics():
    item = pipeline()
    assert [item.chart.duration(n) for n in (1, 2, 4, 8)] == [26, 14, 8, 5]
    assert item.quiz.answers[item.quiz.correct].label == "Integration Test"
    assert item.levels[item.quiz.review_level].label == "Integration Test"
    b = item.block()
    for value, part in [
        ("flow_entry_ok", item.entry),
        ("flow_entry_2", "E2E ✕"),
        ("flow_1_ok", "Cho phép duyệt"),
        ("flow_1_2", "E2E ✕"),
        ("tier_0", "Unit Test"),
        ("workers_8", "5 min"),
        ("quiz_open", item.quiz.hint),
        ("quiz_1", "Integration Test"),
    ]:
        assert part in annotation(b, SimpleNamespace(value=value, start=None, end=None))
    for value in [
        1,
        "flow_6_1",
        "flow_entry_4",
        "flow_2_4",
        "tier_3",
        "workers_0",
        "quiz_3",
        "tier_<script>",
    ]:
        with pytest.raises(HTTPException):
            item.quote(value)
    b["data"]["chart"]["jobs"] = 99
    assert safe_block(b)["kind"] == "text"
    obj = item.model_dump()
    obj["quiz"]["correct"] = 5
    with pytest.raises(ValueError):
        Lesson.model_validate(obj)
    obj = item.model_dump()
    obj["levels"][0]["text"] = "<iframe>"
    with pytest.raises(ValueError):
        Lesson.model_validate(obj)


def test_generated_lesson_and_scope():
    obj = pipeline().model_dump()
    obj["title"] = "Thực hành kiểm tra bản dịch"
    body = json.dumps(dict(route="direct", text="Bài học", lesson=obj, citations=[], next_action="teach"))
    assert verify(body, {}, False, None)[1][0]["title"] == obj["title"]
    assert verify(body, {}, True, None)[0] == "insufficient_evidence"
    for scoped, images in [(True, []), (False, [{"position": 1}]), (False, [])]:
        s = json.loads(payload("test", dict(scoped=scoped, images=images, sources={})))["text"]["format"][
            "schema"
        ]
        assert ("lesson" in s["properties"]) == (not scoped and not images)


def test_bound_feedback_cannot_be_substituted(client, monkeypatch):
    chat = client.app.state.chat

    def draft(*args):
        raw = dict(
            route="direct",
            text="Bản nháp thử nghiệm",
            citations=[],
            next_action="draft_feedback",
            arguments={},
        )
        return Outcome(Usage(20, 15, 0), json.dumps(raw))

    monkeypatch.setattr(chat.provider, "answer", draft)
    path = start(client)
    send(client, path, "Thử một bản nháp")
    msg = client.get(URL + path + "/messages").json()["items"][-1]
    prop = msg["proposal"]
    assert prop["feedback"]["text"] == msg["text"]
    history = client.get(URL + path + "/messages").json()
    route, turn = confirmation(history, "draft_feedback")
    assert "/api/" + route == URL + path + "/turns"
    with pytest.raises(ValueError):
        confirmation(history, "calculate")
    tampered = dict(turn, feedback=dict(category="idea", text="Other"))
    for bad in [tampered, dict(turn, proposal_revision=99)]:
        assert write(client, path + "/turns", bad).status_code == 409
    text = turn.pop("text")
    r = send(client, path, key="bound", question=text, **turn)
    assert r["status"] == "awaiting_approval" and r["approval"]["text"] == prop["feedback"]["text"]
    assert send(client, path, key="bound", question=text, **turn) == r
    assert client.get("/api/user/usage").json()["total"] == 1
    assert (
        write(
            client,
            "/runs/" + r["run_id"] + "/decisions",
            dict(action_id=r["approval"]["action_id"], revision=r["approval"]["revision"], decision="reject"),
        ).json()["status"]
        == "cancelled"
    )
    assert write(client, path + "/turns", dict(turn, text="Old proposal")).status_code == 409
    with pytest.raises(ValueError):
        confirmation(client.get(URL + path + "/messages").json(), "draft_feedback")


def test_per_block_sources(client):
    from test_chat import add, fixture

    versions = [
        add(client, dict(client.headers), fixture.pdf_bytes(text=f"Leaf color is {color}."), key=color)
        for color in ("green", "red")
    ]
    path = start(client)
    send(client, path, "Leaf color", scope=dict(type="document_versions", ids=versions))
    item = client.get(URL + path + "/messages").json()["items"][-1]
    result = capture(client, item, versions)
    assert {ref["document"] for ref in result["refs"]} == {0, 1}
    assert {r["id"] for r in result["refs"]} == {
        key for block in result["render_blocks"] for key in block["citation_ids"]
    }
    item["blocks"][0]["citation_ids"] = ["broken"]
    with pytest.raises(ValueError):
        capture(client, item, versions)


def test_typed_calculator():
    data = dict(
        next_action="calculate",
        arguments=dict(task="simulate_parallel_jobs", numbers=[23, 4, 2, 3], unit="min"),
    )
    assert proposal(data, [dict(kind="text", text="Demo")], 100)["analysis"]["parameters"]["workers"] == 4
    data["arguments"]["numbers"][1] = 12
    assert proposal(data, [dict(kind="text", text="Demo")], 100) is None


def test_query_change_needs_fresh_consent(client, monkeypatch):
    from dataclasses import replace

    import backend.chat.research as research

    chat = client.app.state.chat
    chat.settings = replace(chat.settings, chat_research="fixture")
    calls = []

    async def observe(query, mode):
        calls.append((query, mode))
        return []

    monkeypatch.setattr(research, "search", observe)
    run = send(client, start(client), "Tìm paper", external_search=True, research_query="marine charts")
    route = "/runs/" + run["run_id"]
    before = run["approval"]
    request = dict(action_id=before["action_id"], revision=before["revision"], query="  urban  trees ")

    def revise(data, key="edit-key"):
        return write(client, route + "/research-query", data, key=key, method="PATCH")

    assert revise(dict(request, query="password")).status_code == 422
    updated = revise(request).json()
    after = updated["approval"]
    assert updated["status"] == "awaiting_approval"
    assert after == {**before, "revision": before["revision"] + 1, "query": "urban trees"}
    assert revise(request).json() == updated
    assert revise(dict(request, query="urban climate")).status_code == 409
    assert revise(request, "stale").status_code == 409
    approve = dict(action_id=after["action_id"], revision=before["revision"], decision="approve")
    assert write(client, route + "/decisions", approve).status_code == 409
    assert not calls
    approve["revision"] = after["revision"]
    for _ in range(2):
        assert write(client, route + "/decisions", approve, key="new-consent").json()["status"] == "completed"
    assert calls == [("urban trees", "fixture")]
    assert revise(dict(request, revision=after["revision"]), "late").status_code == 409
    ticket = send(client, start(client), feedback=dict(category="idea", text="Tài liệu"))
    route = "/runs/" + ticket["run_id"]
    assert revise(dict(request, action_id=ticket["approval"]["action_id"]), "other").status_code == 409


def practice_data():
    return dict(
        question="Which fraction equals one half?",
        hint="Consider a pizza cut into four equal pieces.",
        answers=[
            dict(label="1/4", explanation="One piece is only a quarter."),
            dict(label="2/4", explanation="Two pieces cover exactly half of the pizza."),
        ],
        correct=1,
    )


def test_inline_practice_contract():
    def render(item, **kwargs):
        raw = dict(route="direct", text="An introduction", next_action="teach", citations=[], lesson=item)
        return verify(json.dumps({**raw, **kwargs}), {}, False, None)[1]

    item = practice_data()
    paragraph, check = render(item)
    assert paragraph["text"] == "An introduction"
    assert check == safe_block(check) and check["kind"] == "quick_check"
    assert item["question"] in check["fallback"] and "2/4" in check["fallback"]
    assert item["answers"][1]["explanation"] not in check["fallback"]
    select = SimpleNamespace(value="check_open", start=None, end=None)
    assert annotation(check, select) == check["fallback"]
    select.value = "check_1"
    assert "Two pieces" in annotation(check, select)
    select.start, select.end = 0, 2
    with pytest.raises(HTTPException):
        annotation(check, select)
    for bad in [
        {"correct": True},
        {"correct": -1},
        {"correct": 2},
        {"hint": " "},
        {"question": "<iframe>"},
        {"answers": [item["answers"][0], dict(item["answers"][1], label=" 1/4 ")]},
        {"answers": [dict(item["answers"][0], explanation="javascript:alert()"), item["answers"][1]]},
        {"unexpected": 0},
    ]:
        assert render({**item, **bad}) == [paragraph]
    assert render(item, route="clarify") == [paragraph]
    assert render(item, next_action="cancel") == [paragraph]
    raw = json.dumps(dict(route="direct", text="An introduction", citations=[], lesson=item))
    assert verify(raw, {}, False, None, allow_lesson=False)[1] == [paragraph]
    assert verify(raw, {}, False, "pyramid")[1] == [paragraph]
    assert verify(raw, {}, True, None)[0] == "insufficient_evidence"
    assert safe_block(dict(check, data=dict(item, correct=9)))["kind"] == "text"


def test_inline_practice_replay_and_quoted_followup(client, monkeypatch):
    chat = client.app.state.chat
    requests = []

    def respond(body, _attempt):
        request = json.loads(body)
        requests.append(json.loads(request["input"]))
        raw = dict(route="direct", text="Consider equivalent fractions.", citations=[], next_action="teach")
        if len(requests) == 1:
            assert "QuickCheck" in request["text"]["format"]["schema"]["$defs"]
            raw["lesson"] = practice_data()
        return Outcome(Usage(40, 30, 0), json.dumps(raw))

    monkeypatch.setattr(chat.provider, "answer", respond)
    path = start(client)
    run = send(client, path, "Teach me fractions and give me a quiz", key="practice1")
    assert run["status"] == "completed"
    assert send(client, path, "Teach me fractions and give me a quiz", key="practice1") == run
    url = URL + path + "/messages"
    last = client.get(url).json()["items"][-1]
    assert [b["kind"] for b in last["blocks"]] == ["text", "quick_check"]
    assert client.get(url).json()["items"][-1] == last
    assert "Two pieces cover" not in last["text"]
    a = dict(kind="message_block", message_id=last["id"], revision=1, block_id="check")
    for bad in ["quiz_1", "check_2", "check_-1", "check_00", 1]:
        data = dict(text="Why?", parent_message_id=last["id"], annotations=[dict(a, value=bad)])
        assert write(client, path + "/turns", data).status_code == 422
    assert len(requests) == client.get("/api/user/usage").json()["total"] == 1
    follow = send(client, path, "Why?", parent_message_id=last["id"], annotations=[dict(a, value="check_1")])
    assert follow["status"] == "completed" and len(requests) == 2
    quoted = requests[1]["quotes"][0]["quote"]
    assert "2/4" in quoted and "Two pieces" in quoted and "One piece" not in quoted
    assert len(requests[1]["history"]) == 2
    assert "Two pieces" not in requests[1]["history"][-1]["text"]


def test_cloze_cites_both_passages_and_uses_exact_translation():
    from backend.chat.practice import build_check

    originals = {"a": "The first layer uses wool.", "b": "The second layer uses cotton."}
    vi = {"a": "Lớp đầu tiên sử dụng sợi len.", "b": "Lớp thứ hai sử dụng sợi bông."}
    hits = {k: dict(excerpt=v) for k, v in originals.items()}
    exercise = dict(source="b", answer="sợi bông", options=["sợi len", "sợi bông"])
    raw = dict(
        route="sources",
        citations=["b"],
        practice=exercise,
        text="ignore",
        reading="translated",
        language="vi",
        next_action="teach",
    )
    state, blocks = verify(json.dumps(raw), hits, True, None, translations=vi)
    assert state == "completed" and len(blocks) == 2
    block = blocks[1]
    assert block == safe_block(block) == build_check(exercise, vi, False)
    assert block["citation_ids"] == ["b", "a"]
    assert block["data"]["question"].endswith("“Lớp thứ hai sử dụng ____.”")
    assert block["data"]["correct"] == 1
    for i, k in enumerate(["a", "b"]):
        assert vi[k] in annotation(block, SimpleNamespace(start=None, end=None, value=f"check_{i}"))
    for changes in (
        dict(source="x"),
        dict(answer="len"),
        dict(answer="sợi"),
        dict(options=["sợi bông", "silk"]),
        dict(options=["sợi bông", "sợi bông"]),
        dict(options=["sợi bông", "thứ hai"]),
    ):
        with pytest.raises(ValueError):
            build_check(dict(exercise, **changes), vi, False)
    assert verify(json.dumps(raw), hits, True, None)[1][0]["text"] == originals["b"]
    assert (
        verify(json.dumps(raw), hits, True, None, translations=vi, allow_lesson=False)[1][0]["text"]
        == vi["b"]
    )
    assert (
        verify(json.dumps(dict(raw, citations=["a"])), hits, True, None, translations=vi)[1][0]["text"]
        == vi["a"]
    )
    assert verify(json.dumps(dict(raw, citations=["z"])), hits, True, None)[0] == "failed"
    assert safe_block(dict(block, citation_ids=["b", "b"]))["kind"] == "text"


def test_pdf_practice_grant_recheck(client, monkeypatch):
    from test_chat import add, fixture
    from test_day03_library_backend import grant
    from test_day04_ingestion_backend import login

    v = add(
        client,
        dict(client.headers),
        fixture.pdf_bytes(text="Visitors arrive on Monday. Staff arrive on Tuesday."),
    )
    grant(client, "document_version", v)
    client.headers.update(login(client, "usr_lan"))

    def reply(body, _attempt):
        data = json.loads(json.loads(body)["input"])
        source = next(k for k, s in data["sources"].items() if "Visitors" in s)
        raw = dict(
            route="sources",
            language="en",
            text="",
            citations=[source],
            reading="extract",
            next_action="teach",
            practice=dict(source=source, answer="Monday", options=["Tuesday", "Monday"]),
        )
        return Outcome(Usage(80, 40, 0), json.dumps(raw))

    monkeypatch.setattr(client.app.state.chat.provider, "answer", reply)
    path = start(client)
    turn = send(
        client,
        path,
        "Quiz on when visitors and staff arrive",
        scope=dict(type="document", document_version_id=v),
    )
    assert turn["status"] == "completed"
    msg = client.get(URL + path + "/messages").json()["items"][-1]
    assert msg["blocks"][-1]["kind"] == "quick_check"
    assert len(msg["citations"]) == 2
    routes = [URL + f"/messages/{msg['id']}/citations/" + r["id"] for r in msg["citations"]]
    assert all(client.get(route).json()["document_version_id"] == v for route in routes)
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE resource_access_grants SET revoked_at=1 WHERE id='g_test'")
    for route in [URL + path + "/messages", *routes]:
        assert client.get(route).status_code == 404


def test_changed_chart_jobs_are_recomputed_on_server():
    from backend.chat.content import Diagram

    block = Diagram(
        kind="parameter_chart",
        title="Parallel packaging",
        jobs=22,
        workers=2,
        minutes_per_job=3,
        startup_minutes=7,
        items=[],
    ).block()

    def quote(value):
        return annotation(block, SimpleNamespace(start=None, end=None, value=value))

    assert "40 min" in quote(2)
    assert "19 min" in quote("jobs_14_workers_4")
    assert "final batch: 2" in quote("jobs_14_workers_4")
    assert "10000" in quote("jobs_10000_workers_8")
    for value in (
        "jobs_0_workers_4",
        "jobs_10001_workers_4",
        "jobs_12_workers_9",
        "jobs_-1_workers_2",
        "jobs_05_workers_3",
        "jobs_12_workers_3_notes",
        True,
    ):
        with pytest.raises(HTTPException):
            quote(value)
    assert block["parameters"]["jobs"] == 22


def test_pending_search_context_expires_and_never_executes(client, monkeypatch):
    chat = client.app.state.chat
    seen = []

    def response(body, attempt):
        req = json.loads(json.loads(body)["input"])
        seen.append(req.get("pending_search"))
        return Outcome(
            Usage(10, 10, 0),
            json.dumps(
                dict(
                    route="direct",
                    next_action="search_consent" if len(seen) == 1 else "answer",
                    text="Research question",
                    citations=[],
                    arguments=dict(query="urban trees"),
                )
            ),
        )

    monkeypatch.setattr(chat.provider, "answer", response)
    path = start(client)
    first = send(client, path, "Propose urban trees")
    second = send(client, path, "What is a confounder?", parent_message_id=first["message_id"])
    assert second["status"] == "completed"
    send(client, path, "Cancel", parent_message_id=second["message_id"])
    assert seen == [None, "urban trees", None]
    with client.app.state.db.connect() as db:
        assert db.execute("SELECT count(*) FROM chat_actions").fetchone()[0] == 0


def test_choice_text_visible_before_selection_and_legacy_markers_are_not_answers():
    item = practice_data()

    def grade(choices):
        raw = dict(
            route="direct",
            text="First think about the denominator.",
            citations=[],
            next_action="teach",
            lesson=choices,
        )
        status, blocks = verify(json.dumps(raw), {}, False, None)
        assert status == "completed"
        return blocks[-1]

    new_choices = [dict(choice_text=a["label"], explanation=a["explanation"]) for a in item["answers"]]
    block = grade(dict(item, answers=new_choices))
    assert (
        block["kind"] == "quick_check"
        and "2/4" in block["fallback"]
        and "Two pieces" not in block["fallback"]
    )
    unanswered = dict(item, answers=[dict(choice_text=c, explanation="Feedback") for c in ("A", "B")])
    assert grade(unanswered)["kind"] == "text"
    assert (
        grade(dict(unanswered, question="A and B are two test groups. Which saw the intervention?"))["kind"]
        == "quick_check"
    )
    assert grade(item) == block
    schema = json.loads(payload("test", dict(scoped=False, sources={}, images=[])))["text"]["format"][
        "schema"
    ]
    assert schema["$defs"]["QuickCheck"]["properties"]["answers"]["items"]["$ref"].endswith("/OfferedChoice")
    assert schema["$defs"]["Quiz"]["properties"]["answers"]["items"]["$ref"].endswith("/Answer")


def test_scoped_vietnamese_teaching_is_bound_to_authorized_complete_sentences():
    source = "Ice melt supplied the stream. The glacier shrank by 5 m."
    hits = {"source": {"excerpt": source}}
    request = json.loads(
        payload("test", dict(scoped=True, sources={"source": source}, images=[], teaching="vi"))
    )
    assert request["text"]["format"]["schema"]["properties"]["teaching_points"]["maxItems"] >= 4
    assert teaching_overview_language("Hãy giải thích đoạn này cho người mới bằng tiếng Việt") == "vi"
    assert teaching_overview_language("Giải thích công thức tính lãi kép") is None

    def response(passage, translation):
        return json.dumps(
            dict(
                route="sources",
                text="unused",
                citations=["source"],
                next_action="teach",
                language="vi",
                teaching_points=[dict(source="source", passage=passage, vietnamese=translation)],
            )
        )

    state, blocks = verify(
        response("Ice melt supplied the stream.", "Nước băng tan chảy vào dòng suối."),
        hits,
        True,
        None,
        teaching="vi",
    )
    assert state == "completed"
    assert blocks[0]["text"] == "Nước băng tan chảy vào dòng suối."
    assert blocks[0]["citation_ids"] == ["source"]
    for passage, translation in (
        ("The glacier shrank by 5 m.", "Sông băng ngắn đi 9 m."),
        ("It melted five years earlier.", "Băng tan sớm hơn năm năm."),
    ):
        state, blocks = verify(response(passage, translation), hits, True, None, teaching="vi")
        assert state == "insufficient_evidence"
        assert not any(block["citation_ids"] for block in blocks)


def test_scoped_process_preserves_order_and_citations():
    query = "Vẽ sơ đồ quy trình và giải thích từng bước."
    hits = {"ref": {"excerpt": "Gấp giấy lọc, đặt phễu, rót nước vào cốc."}}
    data = dict(scoped=True, question=query, images=[], sources={"ref": hits["ref"]["excerpt"]})
    schema = json.loads(payload("test", data))["text"]["format"]["schema"]
    assert "source_process" in schema["required"]
    raw = dict(route="sources", text="", citations=["ref"], language="vi")
    steps = ["Gấp giấy lọc", "đặt phễu", "rót nước vào cốc"]
    state, blocks = verify(
        json.dumps(dict(raw, source_process={"source": "ref", "steps": steps})),
        hits,
        True,
        None,
        question=query,
    )
    assert state == "completed" and blocks[1]["kind"] == "process"
    assert blocks[1]["citation_ids"] == ["ref"] and safe_block(blocks[1]) == blocks[1]
    _, rejected = verify(
        json.dumps(dict(raw, source_process={"source": "ref", "steps": steps[::-1]})),
        hits,
        True,
        None,
        question=query,
    )
    assert all(block["kind"] == "text" for block in rejected)
    assert "chưa xác minh được trình tự" in rejected[-1]["text"]
