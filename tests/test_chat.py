import json
from dataclasses import replace
from pathlib import Path
from uuid import uuid4

import pymupdf
import pytest
import test_day04_ingestion_backend as fixture
from fastapi.testclient import TestClient
from test_day04_ingestion_backend import login
from test_day06_translation import worker
from test_day08_retrieval import add

from backend.ai.responses import Outcome, Usage
from backend.app import create_web_app
from backend.chat.content import ChatProvider
from backend.config import WebSettings

URL = "/api/chat"


@pytest.fixture
def client():
    settings = replace(WebSettings.from_env(), chat_enabled=True, cookie_secure=False, chat_memory_limit=5)
    with TestClient(create_web_app(settings, seed_dev_data=True)) as client:
        login_headers = login(client)
        client.headers.update(login_headers)
        yield client


def write(client, path, data, key=None, method="POST"):
    return client.request(method, URL + path, json=data, headers={"Idempotency-Key": key or uuid4().hex})


def start(client, **kw):
    r = write(client, "/conversations", kw)
    assert r.status_code == 200, r.text
    return "/conversations/" + r.json()["id"]


def send(client, path, question="Explain a linked list", key=None, **kw):
    r = write(client, path + "/turns", dict(text=question, **kw), key)
    assert r.status_code in (200, 202), r.text
    rid = r.json()["run_id"]
    return client.get(URL + "/runs/" + rid).json()


def test_flow(client):
    path = start(client)
    assert not client.get(URL + "/conversations").json()["items"]
    run = send(client, path, key="test")
    assert run["status"] == "completed", run
    assert run["billing_status"] == "settled"
    assert send(client, path, key="test") == run
    assert write(client, path + "/turns", {"text": "changed"}, "test").status_code == 409
    assert write(client, path + "/turns", {"text": "changed"}).status_code == 409
    assert write(client, path + "/turns", {"text": "q", "reasoning": "high"}).status_code == 422
    assert client.get("/api/user/usage").json()["total"] == 1
    assert client.get("/api/ai/operations/" + run["operation_id"]).status_code == 200
    events = URL + "/runs/" + run["run_id"] + "/events"
    stream = client.get(events)
    assert "run.completed" in stream.text and "linked" not in stream.text
    last = stream.text.strip().split("id: ")[-1].splitlines()[0]
    assert client.get(events, headers={"Last-Event-ID": last}).text == ""
    resumed = client.get(events, params={"live": True}, headers={"Last-Event-ID": last})
    assert resumed.headers["X-Accel-Buffering"] == "no"
    assert resumed.headers["Cache-Control"] == "private, no-store, no-transform"
    assert all(line.startswith(":") for line in resumed.text.splitlines() if line)
    again = send(client, path, "shorter", parent_message_id=run["message_id"])
    assert again["status"] == "completed"
    messages = client.get(URL + path + "/messages").json()
    assert len(messages["items"]) == 4
    assert messages["conversation"]["last_message_id"] == again["message_id"]
    assert client.get(URL + path + "/messages?limit=2").json()["next_cursor"]
    assert client.get(URL + "/conversations").headers["Cache-Control"] == "private, no-store"
    assert (
        write(
            client, path, dict(confirmed=True, revision=messages["conversation"]["revision"]), method="DELETE"
        ).status_code
        == 200
    )
    assert client.get(URL + path).status_code == 404
    assert client.get("/api/user/usage").json()["total"] == 2


def test_feedback(client):
    path = start(client)
    r = send(client, path, feedback={"category": "idea", "text": "Thêm bộ lọc"})
    assert r["status"] == "awaiting_approval", r
    a = r["approval"]
    route = "/runs/" + r["run_id"] + "/decisions"
    data = dict(decision="approve", action_id=a["action_id"], revision=1)
    result = write(client, route, data, "accept").json()
    assert result["status"] == "completed", result
    assert write(client, route, data, "accept").json() == result
    assert write(client, route, data).status_code == 409
    assert client.get("/api/admin/feedback").status_code == 403
    with client.app.state.db.connect() as c:
        assert c.execute("SELECT count(*) FROM chat_feedback").fetchone()[0] == 1
        assert not c.execute("SELECT 1 FROM ai_attempts").fetchone()


def test_memory(client):
    assert write(client, "/preferences", dict(enabled=True, revision=0), method="PATCH").is_success
    a = write(client, "/memory", dict(text=" e\u0301a🥑b ", revision=1), "remember").json()
    assert a["used_chars"] == 4
    assert write(client, "/memory", dict(text="éa🥑b", revision=1), "remember").json() == a
    assert write(client, "/memory", dict(text="c", revision=2)).json()["used_chars"] == 5
    assert (
        write(client, "/memory", dict(text="d", revision=3)).json()["detail"]["code"]
        == "MEMORY_CAPACITY_EXCEEDED"
    )
    assert send(client, start(client))["status"] == "completed"
    assert (
        write(client, "/memory/" + a["items"][0]["id"], dict(revision=3), method="DELETE").json()[
            "used_chars"
        ]
        == 1
    )
    client.headers.update(login(client, "usr_lan"))
    assert not client.get(URL + "/memory").json()["items"]
    assert not client.get(URL + "/conversations").json()["items"]


def test_citation(client):
    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Cobalt pigments appear blue."))
    path = start(client)
    r = send(client, path, "Cobalt pigments", scope=dict(type="document", document_version_id=v))
    assert r["status"] == "completed", r
    updates = client.get(URL + "/runs/" + r["run_id"] + "/events", params={"live": True})
    assert updates.text.index("sources.ready") < updates.text.index("event: progress")
    assert updates.text.index("citation.ready") < updates.text.index("run.completed")
    assert "Cobalt" not in updates.text
    m = client.get(URL + path + "/messages").json()["items"][-1]
    ref = m["citations"][0]["id"]
    source = URL + "/messages/" + m["id"] + "/citations/" + ref
    assert client.get(source).json()["document_version_id"] == v
    eid = write(client, "/evidence", dict(message_id=m["id"], citation_id=ref)).json()["id"]
    q = write(client, "/study", dict(ids=[eid])).json()["questions"][0]
    assert write(client, "/study/" + eid, dict(answer=q["answer"])).json()["passed"]
    client.headers.update(login(client, "usr_lan"))
    for uri in (source, URL + path + "/messages", URL + "/runs/" + r["run_id"]):
        assert client.get(uri).status_code == 404
    assert client.get(URL + "/evidence").json()["items"] == []


def test_mcp(client, monkeypatch):
    import backend.chat.research as research

    chat = client.app.state.chat
    chat.settings = replace(chat.settings, chat_research="fixture")
    calls = []
    call = research.search

    async def spy(keywords, mode):
        calls.append((keywords, mode))
        return await call(keywords, mode)

    monkeypatch.setattr(research, "search", spy)
    for decision in ("reject", "approve"):
        path = start(client)
        r = send(
            client,
            path,
            "Do not transmit this sentence",
            external_search=True,
            research_query="marine charts",
        )
        assert r["status"] == "awaiting_approval" and not calls
        a = r["approval"]
        assert a["query"] == "marine charts"
        route = "/runs/" + r["run_id"] + "/decisions"
        body = dict(decision=decision, action_id=a["action_id"], revision=1)
        assert write(client, route, dict(**body, text="other")).status_code == 422
        decision_route = route + "?background=true" if decision == "approve" else route
        response = write(client, decision_route, body, key=decision)
        if decision == "approve":
            assert response.status_code == 202 and response.json()["status"] == "running"
            result = client.get(URL + "/runs/" + r["run_id"]).json()
        else:
            result = response.json()
        assert result["status"] == ("completed" if decision == "approve" else "cancelled"), result
        assert write(client, decision_route, body, key=decision).json() == result
        updates = client.get(URL + "/runs/" + r["run_id"] + "/events", params={"live": True}).text
        assert "marine charts" not in updates
        assert "approval.required" in updates
        if decision == "approve":
            assert updates.index("approval.required") < updates.index("research.started")
            assert updates.index("research.started") < updates.index("research.completed")
        else:
            assert "research.started" not in updates
    assert calls == [("marine charts", "fixture")]
    assert "10.0000/" in client.get(URL + path + "/messages").json()["items"][-1]["text"]


def test_approval_after_server_restart(client):
    from backend.chat.service import Chat

    path = start(client)
    r = send(client, path, feedback={"category": "bug", "text": "thiếu ảnh"})
    state = client.app.state
    state.chat = Chat(state.ai_gateway, state.retrieval)
    a = r["approval"]
    route = "/runs/" + r["run_id"] + "/decisions"
    data = dict(decision="reject", action_id=a["action_id"], revision=1)
    assert write(client, route, data).json()["status"] == "cancelled"
    with state.db.connect() as c:
        assert not c.execute("SELECT 1 FROM chat_feedback").fetchone()


def test_temporary_and_access(client):
    path = start(client, temporary=True)
    result = send(client, path)
    assert not client.get(URL + "/conversations").json()["items"]
    assert client.get(URL + path).json()["title_source"] == "pending"
    client.headers.update(login(client))
    assert client.get(URL + path).status_code == 404
    assert client.get(URL + "/runs/" + result["run_id"]).status_code == 404
    assert (
        client.post(
            URL + "/conversations", json={}, headers={"X-CSRF-Token": "bad", "Idempotency-Key": "bad"}
        ).status_code
        == 403
    )


def test_unknown(client, monkeypatch):
    chat = client.app.state.chat
    calls = []

    def timeout(body, attempt):
        calls.append(attempt)
        raise TimeoutError

    monkeypatch.setattr(chat.provider, "answer", timeout)
    path = start(client)
    r = send(client, path, key="lost")
    assert r["billing_status"] == "unknown" and r["status"] == "failed"
    assert send(client, path, key="lost") == r
    assert len(calls) == 1
    assert r["usage"]["held_tokens"] > 0
    assert len(client.get(URL + path + "/messages").json()["items"]) == 1


def test_chart_annotation_and_no_execution(client):
    import json

    from backend.chat.content import verify

    path = start(client)
    run = send(client, path, visual="parameter_chart")
    mid = run["message_id"]
    for _ in range(20):
        result = client.get(URL + path + "/messages").json()
    chart = result["items"][-1]["blocks"][-1]
    assert chart["kind"] == "parameter_chart"
    for n, value in ((1, 26), (2, 14), (4, 8), (8, 5)):
        assert f"{n} worker = {value}" in chart["fallback"]
    assert client.get("/api/user/usage").json()["total"] == 1
    a = dict(kind="message_block", message_id=mid, revision=1, block_id="visual", value=9)
    assert (
        write(client, path + "/turns", dict(text="why", parent_message_id=mid, annotations=[a])).status_code
        == 422
    )
    assert (
        send(client, path, "why", parent_message_id=mid, annotations=[dict(a, value=4)])["status"]
        == "completed"
    )
    raw = json.dumps(
        dict(
            route="direct",
            text="fallback",
            citations=[],
            diagram=dict(kind="process", title="<script>", items=[]),
        )
    )
    assert verify(raw, {}, False, "process")[1][0]["text"] == "fallback"
    assert len(verify(raw, {}, False, "process")[1]) == 1


def test_locked_memory_and_chat_replay(client):
    from concurrent.futures import ThreadPoolExecutor

    write(client, "/preferences", dict(enabled=True, revision=0), method="PATCH")
    with ThreadPoolExecutor(2) as tasks:
        results = list(
            tasks.map(lambda t: write(client, "/memory", dict(text=t, revision=1)), ("ABCDE", "FGHIJ"))
        )
    assert sorted(r.status_code for r in results) == [200, 409]
    assert client.get(URL + "/memory").json()["used_chars"] == 5
    path = start(client)
    with ThreadPoolExecutor(3) as tasks:
        results = list(
            tasks.map(lambda _: write(client, path + "/turns", dict(text="test"), "shared"), range(3))
        )
    assert len({r.json()["run_id"] for r in results}) == 1
    assert client.get("/api/user/usage").json()["total"] == 1


def test_finops_and_revoke(client):
    from test_day03_library_backend import grant

    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Winter barley cultivation."))
    grant(client, "document_version", v)
    client.headers.update(login(client, "usr_lan"))
    p = start(client)
    owned = send(client, p, "barley", scope=dict(type="owned_library"))
    assert owned["coverage"]["matched"] == 0
    p = start(client)
    run = send(client, p, "barley", scope=dict(type="document_versions", ids=[v]), key="shared")
    mid = run["message_id"]
    m = client.get(URL + p + "/messages").json()["items"][-1]
    ref = m["citations"][0]["id"]
    assert write(client, "/evidence", dict(message_id=mid, citation_id=ref)).is_success
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE resource_access_grants SET revoked_at=1 WHERE id='g_test'")
    for route in (
        p + "/messages",
        "/runs/" + run["run_id"],
        "/runs/" + run["run_id"] + "/events",
        "/evidence",
        "/messages/" + mid + "/citations/" + ref,
    ):
        assert client.get(URL + route).status_code == 404
    assert (
        write(
            client, p + "/turns", dict(text="barley", scope=dict(type="document_versions", ids=[v])), "shared"
        ).status_code
        == 404
    )
    client.headers.update(login(client, "usr_an_admin"))
    metrics = client.get("/api/admin/chat/metrics").json()["items"]
    assert any(row["measured"] == 1 and row["provider_p95_ms"] is not None for row in metrics)
    report = client.get("/api/admin/finops").json()
    for field in ("service_by_plan", "service_breakdown"):
        rows = [x for x in report[field] if x["service"] == "chat"]
        assert len(rows) == 1 and rows[0]["call_count"] == 1
        assert rows[0]["user_charged_tokens"] == run["usage"]["provider_tokens"]


def test_upgrade_chat(web_database):
    import psycopg

    from backend.migrations import REVISIONS, check_schema, migrate

    with psycopg.connect(web_database) as c:
        assert check_schema(c, require_head=False) == 5
        c.execute("INSERT INTO users VALUES('u','i','s','e','user','user','active','free',1,1,1)")
        c.execute("""INSERT INTO ai_operations(id,owner_id,idempotency_key,operation_type,request_fingerprint,
            billing_period,plan_code,model_id,document_id,document_version_id,scope,status,estimated_tokens,created_at,updated_at)
            VALUES('op','u','k','qa','fp','2026-12','free','lexora_ai','d','v','document','settled',30,1,1)""")
    migrate(web_database)
    migrate(web_database)
    with psycopg.connect(web_database) as c:
        assert check_schema(c) == len(REVISIONS)
        assert c.execute("SELECT document_version_id FROM ai_operations WHERE id='op'").fetchone() == ("v",)
        for op in ("qa", "translate", "vision_ocr", "table_extraction", "figure_understanding"):
            with pytest.raises(psycopg.errors.CheckViolation), c.transaction():
                c.execute("UPDATE ai_operations SET operation_type=%s,document_id=NULL", (op,))
        with c.transaction(force_rollback=True):
            c.execute(
                "UPDATE ai_operations SET operation_type='chat',document_id=NULL,document_version_id=NULL"
            )
        assert c.execute("SELECT operation_type FROM ai_operations").fetchone() == ("qa",)


def test_cancel_during_dispatch(client, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    entered, release = Event(), Event()
    chat = client.app.state.chat
    original = chat.provider.answer

    def blocked(body, attempt):
        entered.set()
        assert release.wait(12)
        return original(body, attempt)

    monkeypatch.setattr(chat.provider, "answer", blocked)
    path = start(client)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(send, client, path)
        try:
            assert entered.wait(10)
            conv = client.get(URL + path).json()
            assert (
                write(
                    client, path + "/turns", {"text": "changed", "parent_message_id": conv["last_message_id"]}
                ).status_code
                == 409
            )
            rid = conv["active_run_id"]
            assert write(client, "/runs/" + rid + "/cancel", {}).json()["status"] == "cancelled"
        finally:
            release.set()
        result = future.result()
    assert result["billing_status"] == "settled" and result["status"] == "cancelled"
    assert len(client.get(URL + path + "/messages").json()["items"]) == 1
    assert client.get("/api/user/usage").json()["total"] == 1


def test_new_scope_and_memory(client, monkeypatch):
    import json

    chat = client.app.state.chat
    original = chat.provider.answer
    inputs = []

    def spy(raw, attempt):
        inputs.append(json.loads(json.loads(raw)["input"]))
        return original(raw, attempt)

    monkeypatch.setattr(chat.provider, "answer", spy)
    write(client, "/preferences", dict(enabled=True, revision=0), method="PATCH")
    write(client, "/memory", dict(revision=1, text="ngắn"))
    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Summer sunflower."))
    path = start(client)
    first = send(client, path, "sunflower", scope=dict(type="document", document_version_id=v))
    assert inputs[0]["sources"] and inputs[0]["preferences"] == ["ngắn"]
    write(client, "/preferences", dict(enabled=False, revision=2), method="PATCH")
    send(client, path, "new subject", parent_message_id=first["message_id"])
    assert not inputs[-1]["preferences"] and not inputs[-1]["sources"] and not inputs[-1]["history"]
    assert write(client, "/memory", dict(revision=3, text="abc")).status_code == 409


def test_revoked_mid_dispatch(client, monkeypatch):
    from test_day03_library_backend import grant

    chat = client.app.state.chat
    original = chat.provider.answer
    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Winter barley."))
    grant(client, "document_version", v)
    client.headers.update(login(client, "usr_lan"))

    def revoked(body, attempt):
        with chat.db.transaction() as c:
            c.execute("UPDATE resource_access_grants SET revoked_at=1 WHERE id='g_test'")
        return original(body, attempt)

    monkeypatch.setattr(chat.provider, "answer", revoked)
    path = start(client)
    r = write(
        client, path + "/turns", dict(text="barley", scope=dict(type="document", document_version_id=v))
    ).json()
    assert client.get(URL + "/runs/" + r["run_id"]).status_code == 404
    with chat.db.connect() as c:
        assert not c.execute("SELECT 1 FROM chat_messages WHERE role='assistant'").fetchone()
        assert c.execute("SELECT state,reason FROM chat_runs").fetchone()["reason"] == "SOURCE_CHANGED"
        assert (
            c.execute("SELECT status FROM ai_operations WHERE id=%s", (r["operation_id"],)).fetchone()[0]
            == "settled"
        )


def test_multi_pdf_selection_and_finance(client):
    versions = [
        add(
            client,
            dict(client.headers),
            fixture.pdf_bytes(text=f"The latitude of {name} is distinct."),
            key=name,
        )
        for name in ("Ambra", "Nora")
    ]
    path = start(client)
    r = send(client, path, "latitude", scope=dict(type="document_versions", ids=versions))
    assert r["coverage"]["included"] == 2
    item = client.get(URL + path + "/messages").json()["items"][-1]
    assert {x["document_version_id"] for x in item["citations"]} == set(versions)
    assert client.get("/api/user/usage").json()["total"] == 1
    ref = item["citations"][0]
    hit = client.get(URL + "/messages/" + item["id"] + "/citations/" + ref["id"]).json()
    span = hit["spans"][0]
    selection = dict(block_id=span["block_id"], source_sentence_id=span["source_sentence_id"])
    scoped = send(
        client,
        start(client),
        "explain",
        scope=dict(type="selection", selection=[selection], document_version_id=hit["document_version_id"]),
    )
    assert scoped["status"] == "completed"


def test_luna_chat_transport_offline(client, monkeypatch):
    """Exercise the non-mock adapter against a local stub, without credentials or HTTP."""
    import json

    chat = client.app.state.chat
    calls = []

    def fake(key, body, attempt):
        request = json.loads(body)
        calls.append((attempt, key == "fixture-only", request["store"], request["model"]))
        prompt = json.loads(request["input"])
        question = prompt["question"]
        if question == "reject":
            return 429, b""
        reply = dict(route="direct", text="Synthetic answer", citations=[], diagram=None)
        if question == "invent":
            reply["citations"] = ["fabricated"]
        if question == "bad schema":
            reply["language"] = "invalid"
        return 200, json.dumps(
            dict(
                model=request["model"],
                status="incomplete" if question == "truncated" else "completed",
                incomplete_details={"reason": "max_output_tokens"} if question == "truncated" else None,
                usage=dict(
                    input_tokens=110,
                    output_tokens=40,
                    total_tokens=150,
                    input_tokens_details=dict(cached_tokens=25),
                ),
                output=[
                    dict(
                        type="message",
                        content=[
                            dict(
                                type="output_text", text="{{" if question == "bad JSON" else json.dumps(reply)
                            )
                        ],
                    )
                ],
            )
        ).encode()

    monkeypatch.setattr(chat.provider, "transport", fake)
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-only")
    chat.settings = chat.provider.settings = replace(
        chat.settings,
        ai_provider_mode="luna",
        ai_luna_model_verified=True,
        ai_luna_model_id="gpt-6-luna",
        ai_online_budget_tokens=100000,
        chat_online_budget_tokens=80000,
    )
    path = start(client)
    first = send(client, path, "hello", key="first")
    assert first["status"] == "completed" and first["usage"]["plan_charged_tokens"] == 150
    assert send(client, path, "hello", key="first") == first
    failed = send(client, start(client), "invent")
    assert failed["reason"] == "INVALID_RESPONSE" and failed["usage"]["provider_tokens"] == 150
    rejected = send(client, start(client), "reject")
    assert rejected["billing_status"] == "released" and rejected["reason"] == "PROVIDER_REJECTED"
    assert rejected["usage"]["plan_charged_tokens"] == 0
    with chat.db.connect() as c:
        meter = c.execute(
            "SELECT cached_tokens FROM chat_meter WHERE operation_id=%s", (first["operation_id"],)
        ).fetchone()
        assert meter[0] == 25
    for question, category in (
        ("truncated", "OUTPUT_TRUNCATED"),
        ("bad JSON", "STRUCTURED_OUTPUT_INVALID"),
        ("bad schema", "SCHEMA_VALIDATION_FAILED"),
    ):
        path = start(client)
        key = "broken-" + category
        outcome = send(client, path, question, key=key)
        assert outcome["reason"] == "INVALID_RESPONSE" and outcome["usage"]["provider_tokens"] == 150
        assert send(client, path, question, key=key) == outcome
        assert "response_diagnostics" not in outcome["coverage"]
        with chat.db.connect() as c:
            details = c.execute(
                "SELECT coverage->'response_diagnostics' FROM chat_runs WHERE id=%s", (outcome["run_id"],)
            ).fetchone()[0]
        assert details == {"category": category, "max_output_tokens": 2800}
    chat.settings = chat.provider.settings = replace(chat.settings, chat_online_budget_tokens=300)
    assert write(client, start(client) + "/turns", dict(text="over cap")).status_code == 429
    assert len(calls) == len({r[0] for r in calls}) == 6
    assert all(r[1:] == (True, False, "gpt-6-luna") for r in calls)


def test_rc2_routes_combined_quiz_and_visual_to_composition(client, monkeypatch):
    chat = client.app.state.chat
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-only")
    version = add(client, dict(client.headers), fixture.pdf_bytes(text="Cold air is denser than warm air."))
    chat.settings = chat.provider.settings = replace(
        chat.settings, ai_provider_mode="luna", ai_luna_model_verified=True, ai_luna_model_id="gpt-6-luna",
        ai_online_budget_tokens=100000, chat_online_budget_tokens=80000, chat_grounded_composition=True,
    )
    formats = []
    ceilings = []

    def answer(body, attempt):
        request = json.loads(body)
        format = request["text"]["format"]
        formats.append(format)
        ceilings.append(request["max_output_tokens"])
        data = json.loads(request["input"])
        assert data["visual"] == "process"
        if "checks" in format["schema"]["properties"]:
            reply = dict(route="answer", language="vi", claims=[], follow_up="", diagram=None,
                         requested_count=5, checks=[])
        else:
            reply = dict(route="insufficient", text="", citations=[], diagram=None)
        return Outcome(Usage(100, 50, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    for enabled in (False, True):
        chat.settings = chat.provider.settings = replace(chat.settings, chat_reader_rc2=enabled)
        run = send(client, start(client), "Tạo 5 câu trắc nghiệm và sơ đồ về không khí.",
                   scope=dict(type="document", document_version_id=version), visual="process")
        assert bool(run["coverage"].get("reader_rc2")) is enabled
    assert "checks" not in formats[0]["schema"]["properties"]
    assert formats[1]["name"] == "grounded_composition"
    assert "checks" in formats[1]["schema"]["properties"]
    assert ceilings[1] > 4800

    calls = []

    def truncated(body, attempt):
        calls.append(attempt)
        return Outcome(Usage(400, 7100, 0), issue="OUTPUT_TRUNCATED")

    monkeypatch.setattr(chat.provider, "answer", truncated)
    path = start(client)
    args = dict(scope=dict(type="document", document_version_id=version), visual="process")
    run = send(client, path, "Create a diagram and five quiz questions.", key="rc2-truncated", **args)
    assert run["status"] == "failed" and run["reason"] == "OUTPUT_TRUNCATED"
    assert [m["role"] for m in client.get(URL + path + "/messages").json()["items"]] == ["user"]
    assert send(client, path, "Create a diagram and five quiz questions.", key="rc2-truncated", **args) == run
    assert len(calls) == 1


def test_rc2_retrieves_with_scoped_parent_goal(client, monkeypatch):
    chat = client.app.state.chat
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-only")
    sentence = "Cold air is denser than warm air."
    version = add(client, dict(client.headers), fixture.pdf_bytes(text=sentence))
    chat.settings = chat.provider.settings = replace(
        chat.settings, ai_provider_mode="luna", ai_luna_model_verified=True, ai_luna_model_id="gpt-6-luna",
        ai_online_budget_tokens=100000, chat_online_budget_tokens=80000, chat_grounded_composition=True,
        chat_reader_rc2=True,
    )
    requests = []
    search = chat.search.search

    def record(ctx, request, **kwargs):
        requests.append(request.query)
        return search(ctx, request, **kwargs)

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        citations = [dict(source=key, quote=sentence) for key, excerpt in data["sources"].items()
                     if sentence in excerpt]
        reply = dict(route="answer", language="en", follow_up="", diagram=None, requested_count=None, checks=[],
                     claims=[dict(kind="fact", support="supported", text=sentence, evidence=citations[:1])])
        return Outcome(Usage(100, 50, 0), json.dumps(reply))

    monkeypatch.setattr(chat.search, "search", record)
    monkeypatch.setattr(chat.provider, "answer", answer)
    path = start(client)
    scope = dict(type="document", document_version_id=version)
    first = send(client, path, "Explain cold air density to a beginner.", scope=scope)
    assert first["status"] == "completed"
    requests.clear()
    second = send(client, path, "Vẽ nó ra đi.", parent_message_id=first["message_id"], scope=scope)
    assert second["status"] == "completed"
    assert requests[0] == "Vẽ nó ra đi."
    assert len(requests) == 2 and "cold air density to a beginner" in requests[1]
    requests.clear()
    send(client, path, "Cho tôi ví dụ khác.", parent_message_id=second["message_id"],
         scope=dict(type="page", document_version_id=version, page_number=1))
    assert requests == ["Cho tôi ví dụ khác."]


@pytest.mark.parametrize("agentic", [False, True], ids=["rc2-rollback", "rc3"])
def test_quiz_submission_is_scoped_persistent_and_meter_free(client, monkeypatch, agentic):
    chat = client.app.state.chat
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-only")
    sentence = "The valve closes when the pressure falls."
    version = add(client, dict(client.headers), fixture.pdf_bytes(text=sentence))
    chat.settings = chat.provider.settings = replace(
        chat.settings, ai_provider_mode="luna", ai_luna_model_verified=True, ai_luna_model_id="gpt-6-luna",
        ai_online_budget_tokens=100000, chat_online_budget_tokens=80000, chat_grounded_composition=True,
        chat_reader_rc2=True, chat_agentic_rag=agentic,
    )
    inputs = []

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        if agentic and not data["sources"]:
            reply = rc3_answer(action="search", read=dict(document=1, query="pressure valve", page=None))
            return Outcome(Usage(100, 50, 0), json.dumps(reply))
        inputs.append(data)
        source = next(key for key, text in data["sources"].items() if sentence in text)
        evidence = [dict(source=source, quote=sentence)]
        checks = [dict(concept="closure", priority="core", evidence=evidence, check=dict(
            question="What happens when the pressure falls?", hint="Think about the valve.",
            answers=[dict(label="It closes", explanation=sentence),
                     dict(label="It opens", explanation="That reverses its action.")], correct=0))]
        if agentic and len(inputs) == 1:
            checks.append(dict(concept="trigger", priority="core", evidence=evidence, check=dict(
                question="Which pressure change triggers the valve?", hint="Consider the direction of change.",
                answers=[dict(label="A pressure drop", explanation=sentence),
                         dict(label="A pressure rise", explanation="That reverses the direction.")], correct=0)))
        fields = dict(route="answer", language="en", follow_up="", diagram=None, requested_count=len(checks),
                      claims=[], checks=checks)
        reply = rc3_answer(**fields) if agentic else fields
        return Outcome(Usage(100, 50, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    scope = dict(type="document", document_version_id=version)
    path = start(client)
    first = send(client, path, "Create a pressure valve quiz.", scope=scope)
    assert first["status"] == "completed"
    assert ("allowed_actions" in inputs[0]) == agentic
    mid = first["message_id"]
    result_path = path + f"/messages/{mid}/quick-check-choices"
    message = client.get(URL + path + "/messages").json()["items"][-1]
    check_blocks = [block for block in message["blocks"] if block["kind"] == "quick_check"]
    assert len(check_blocks) == (2 if agentic else 1)
    block_id = check_blocks[0]["block_id"]
    assert client.get(URL + result_path).json() == {"choices": {}}
    assert write(client, result_path + f"/{block_id}", {"choice": 4}, method="PUT").status_code == 422
    other_path = start(client) + f"/messages/{mid}/quick-check-choices/{block_id}"
    assert write(client, other_path, {"choice": 1}, method="PUT").status_code == 404
    for choice in (1, 1, 0):
        assert write(client, result_path + f"/{block_id}", {"choice": choice}, method="PUT").json() == {
            "choice": 1, "passed": False,
        }
    assert client.get(URL + result_path).json() == {"choices": {block_id: 1}}
    assert len(inputs) == 1
    send(client, path, "Explain my pressure valve mistakes.", scope=scope, parent_message_id=mid)
    assert inputs[0]["quiz_results"] == []
    assert inputs[1]["quiz_results"] == [dict(question="What happens when the pressure falls?", chosen="It opens",
                                            correct=False, feedback="That reverses its action.")]


@pytest.fixture
def rc3_scope(client, monkeypatch):
    chat = client.app.state.chat
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-only")
    sentence = "The valve closes when the pressure falls."
    version = add(client, dict(client.headers), fixture.pdf_bytes(count=2, text=sentence))
    chat.settings = chat.provider.settings = replace(
        chat.settings, ai_provider_mode="luna", ai_luna_model_verified=True, ai_luna_model_id="gpt-6-luna",
        ai_online_budget_tokens=100000, chat_online_budget_tokens=80000, chat_grounded_composition=True,
        chat_reader_rc2=True, chat_agentic_rag=True,
    )
    return dict(type="document", document_version_id=version), sentence


def rc3_answer(**fields):
    return dict(dict(action="answer", read=None, clarification=None, route="answer", language="en",
                     claims=[], follow_up="", diagram=None, requested_count=None, checks=[],
                     grounding="general", supplemental=[], study_plan=None), **fields)


def test_rc3_changes_search_after_no_evidence(client, monkeypatch, rc3_scope):
    scope, sentence = rc3_scope
    chat = client.app.state.chat
    inputs = []

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        inputs.append(data)
        if len(inputs) <= 2:
            query = "unfindable cactus flowers" if len(inputs) == 1 else "pressure valve"
            reply = rc3_answer(action="search", read=dict(document=1, query=query, page=None))
        else:
            citation = next(key for key, excerpt in data["sources"].items() if sentence in excerpt)
            reply = rc3_answer(grounding="strict", claims=[
                dict(kind="fact", support="supported", text=sentence, evidence=[dict(source=citation, quote=sentence)])
            ])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    path = start(client)
    run = send(client, path, "What makes the valve close?", scope=scope, knowledge_scope="documents")
    assert run["status"] == "completed", run
    assert inputs[0]["sources"] == {}
    assert inputs[1]["tool_result"]["status"] == "no_new_evidence"
    assert inputs[2]["allowed_actions"] == ["answer"] and inputs[2]["tool_result"]["new_sources"] == 2
    assert run["usage"]["provider_tokens"] == 300
    assert sentence in client.get(URL + path + "/messages").json()["items"][-1]["text"]
    events = client.get(f"{URL}/runs/{run['run_id']}/events").text
    assert events.count("event: retrieval.started\n") == 2
    assert events.count("event: retrieval.completed\n") == 2
    assert events.index("event: retrieval.started\n") < events.index("event: retrieval.completed\n")
    assert "unfindable cactus flowers" not in events
    all_events = [json.loads(line[6:]) for line in events.splitlines() if line.startswith("data: ")]
    search = [event for event in all_events if event["type"] == "retrieval.completed"]
    assert [(event["step_id"], event["sources_count"]) for event in search] == [(1, 0), (2, 2)]
    assert all(event["timestamp_ms"] > 0 and event["duration_ms"] >= 0 for event in search)
    replay = client.get(f"{URL}/runs/{run['run_id']}/events", headers={"Last-Event-ID": str(search[0]["event_id"])})
    assert [json.loads(line[6:]) for line in replay.text.splitlines() if line.startswith("data: ")] == [
        event for event in all_events if event["event_id"] > search[0]["event_id"]
    ]
    history = client.get(URL + path + "/messages").json()
    assert history["activity"][run["run_id"]] == dict(status="completed", events=all_events)
    assert all("activity_status" not in message and "agentic" not in message for message in history["items"])


def test_rc3_answers_directly_without_retrieval(client, monkeypatch, rc3_scope):
    scope, _ = rc3_scope
    chat = client.app.state.chat

    def unused(*args, **kwargs):
        pytest.fail("A direct answer must not search")

    monkeypatch.setattr(chat.search, "search", unused)
    calls = []

    def answer(body, attempt):
        calls.append(attempt)
        reply = rc3_answer(supplemental=[dict(kind="recommendation", text="Review your notes before rereading.")])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    run = send(client, start(client), "Suggest a way to study.", scope=scope)
    assert run["status"] == "completed" and run["usage"]["provider_tokens"] == 100
    assert len(calls) == 1
    message = client.get(f"{URL}/conversations/{run['conversation_id']}/messages").json()["items"][-1]
    assert message["text"] == "Review your notes before rereading."
    assert "event: retrieval." not in client.get(f"{URL}/runs/{run['run_id']}/events").text


@pytest.mark.parametrize("result", ["recovered", "budget", "invalid"])
def test_rc3_repairs_only_missing_deliverable_and_preserves_output(client, monkeypatch, rc3_scope, result):
    from backend.chat import agentic
    from backend.chat.store import fail

    scope, _ = rc3_scope
    chat = client.app.state.chat
    calls = []
    explanation = "Review how the valve behaves when pressure changes."
    question = "What would you check if the valve stayed open?"

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        calls.append(data)
        if len(calls) == 1:
            reply = rc3_answer(
                requested_outputs=[
                    dict(id=1, goal="Suggest how to review", format="supplemental", unavailable=False),
                    dict(id=2, goal="Ask a question", format="follow_up", unavailable=False),
                ],
                supplemental=[dict(kind="recommendation", text=explanation, deliverable=1)],
            )
        else:
            assert data["allowed_actions"] == ["answer"]
            assert [target["id"] for target in data["repair_targets"]] == [2]
            if result == "invalid":
                return Outcome(Usage(90, 10, 0), "invalid response")
            reply = rc3_answer(follow_up=question, supplemental=[
                dict(kind="recommendation", text="This optional replacement should be ignored.", deliverable=1)
            ])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    def budget_unavailable(*args, **kwargs):
        raise fail("PROVIDER_BUDGET_EXCEEDED", 429)

    monkeypatch.setattr(chat.provider, "answer", answer)
    if result == "budget":
        monkeypatch.setattr(agentic, "reserve_step", budget_unavailable)
    path = start(client)
    run = send(client, path, "Suggest a way to review, and ask me one question.", scope=scope)
    assert run["status"] == "completed", run
    assert len(calls) == (1 if result == "budget" else 2)
    assert run["usage"]["provider_tokens"] == len(calls) * 100
    message = client.get(URL + path + "/messages").json()["items"][-1]
    assert explanation in message["text"] and "optional replacement" not in message["text"]
    assert (question in message["text"]) == (result == "recovered")
    with chat.db.connect() as conn:
        diagnostics = conn.execute(
            "SELECT coverage->'response_diagnostics' FROM chat_runs WHERE id=%s", (run["run_id"],),
        ).fetchone()[0]
    assert diagnostics["task_outcome"] == ("completed" if result == "recovered" else "partial")
    assert "repair_targets" not in diagnostics


@pytest.mark.parametrize("action", ["page", "search_failure"])
def test_rc3_activity_follows_page_read_or_tool_failure(client, monkeypatch, rc3_scope, action):
    scope, sentence = rc3_scope
    chat = client.app.state.chat
    calls = []

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        calls.append(data)
        if len(calls) == 1:
            read = (dict(document=1, query=None, page=2) if action == "page"
                    else dict(document=1, query="private fixture argument", page=None))
            reply = rc3_answer(action="page" if action == "page" else "search", read=read)
        else:
            source = next(key for key, excerpt in data["sources"].items() if sentence in excerpt)
            reply = rc3_answer(grounding="strict", claims=[
                dict(kind="inference", support="supported", text=sentence,
                     evidence=[dict(source=source, quote=sentence)])
            ])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    def failed_search(*args, **kwargs):
        raise RuntimeError("private fixture error")

    monkeypatch.setattr(chat.provider, "answer", answer)
    if action == "search_failure":
        monkeypatch.setattr(chat.search, "search", failed_search)
    path = start(client)
    run = send(client, path, "Help me understand the valve.", scope=scope, knowledge_scope="documents")
    events = client.get(f"{URL}/runs/{run['run_id']}/events").text
    details = {ev["type"]: ev for line in events.splitlines() if line.startswith("data: ")
               for ev in [json.loads(line[6:])]}
    if action == "page":
        assert run["status"] == "completed", run
        assert details["document.reading"]["page_number"] == details["document.read.completed"]["page_number"] == 2
        assert details["document.read.completed"]["sources_count"] == 1
        assert details["verification.completed"]["step_id"] == 2
        assert "retrieval.started" not in details
        assert client.get(URL + path + "/messages").json()["items"][-1]["text"] == sentence
    else:
        assert run["status"] == "failed" and len(calls) == 1
        assert details["tool.failed"]["step_id"] == details["retrieval.started"]["step_id"] == 1
        assert "retrieval.completed" not in details and "private fixture" not in events


def test_rc3_can_cancel_after_live_retrieval_starts(client, monkeypatch, rc3_scope):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    scope, _ = rc3_scope
    chat = client.app.state.chat
    entered, release = Event(), Event()
    original_search = chat.search.search
    calls = []

    def answer(body, attempt):
        calls.append(attempt)
        reply = rc3_answer(action="search", read=dict(document=1, query="pressure valve", page=None))
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    def search(*args, **kwargs):
        entered.set()
        assert release.wait(12)
        return original_search(*args, **kwargs)

    monkeypatch.setattr(chat.provider, "answer", answer)
    monkeypatch.setattr(chat.search, "search", search)
    path = start(client)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(send, client, path, "Search the valve document.", scope=scope)
        try:
            assert entered.wait(10)
            rid = client.get(URL + path).json()["active_run_id"]
            run_path = f"/runs/{rid}"
            activity = client.get(URL + run_path + "/events").text
            assert "event: retrieval.started\n" in activity and "event: retrieval.completed\n" not in activity
            assert write(client, run_path + "/cancel", {}).json()["status"] == "cancelled"
        finally:
            release.set()
        run = future.result()
    assert run["status"] == "cancelled" and run["usage"]["provider_tokens"] == 100 and len(calls) == 1
    activity = client.get(URL + run_path + "/events").text
    assert "event: run.cancelled\n" in activity
    assert "event: retrieval.completed\n" not in activity and "event: tool.failed\n" not in activity


def test_rc3_publishes_only_verified_table_relationships(client, monkeypatch, rc3_scope):
    chat = client.app.state.chat
    market = Path(__file__).resolve().parents[1] / "docs" / "samples" / "market-days.pdf"
    version = add(client, dict(client.headers), market.read_bytes(), key="market")
    inputs = []

    def answer(body, attempt):
        request = json.loads(body)
        data = json.loads(request["input"])
        inputs.append(data)
        if not data["table_source_ids"]:
            reply = rc3_answer(action="search", read=dict(document=1, query="March April baskets sales dollars costs", page=None))
        else:
            rows = {source: data["sources"][source] for source in data["table_source_ids"]}
            march = next(source for source, row in rows.items() if row.startswith("March |"))
            april = next(source for source, row in rows.items() if row.startswith("April |"))
            assert data["table_columns"][march] == data["table_columns"][april] == [1, 2]
            evidence = [dict(source=source, quote=None) for source in (march, april)]
            cost = "The vendor did not record any costs."
            source = next(source for source, text in data["sources"].items() if cost in text)
            reply = rc3_answer(language="vi", grounding="strict", claims=[
                dict(kind="fact", support="supported", text="Tháng 3 là $1,500, tháng 4 là $1,200.",
                     evidence=evidence),
                dict(kind="fact", support="supported", text="", evidence=evidence,
                     cells=[dict(source=march, column=2), dict(source=april, column=2)]),
                *[dict(kind="fact", support="supported", text=text, evidence=evidence,
                       calculation=dict(operation=operation, baseline=dict(source=march, column=2),
                                        comparison=dict(source=april, column=2)))
                  for operation, text in (("difference", "Lợi nhuận tăng $300."),
                                          ("percent_change", "Doanh thu giảm 25%."))],
                dict(kind="limitation", support="supported", text="Tài liệu không ghi chi phí.",
                     evidence=[dict(source=source, quote=cost)]),
            ])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    path = start(client)
    run = send(client, path, "So sánh doanh thu tháng 3 và tháng 4.", knowledge_scope="documents",
               scope=dict(type="document", document_version_id=version))
    assert run["status"] == "completed", json.dumps((run, [data["sources"] for data in inputs]), indent=2)
    assert len(inputs) in (1, 2) and run["usage"]["provider_tokens"] == 100 * len(inputs)
    message = client.get(URL + path + "/messages").json()["items"][-1]
    assert "Tháng 3 là $1,500" not in message["text"]
    assert "Lợi nhuận tăng" not in message["text"] and "Doanh thu giảm" not in message["text"]
    comparison = next(block for block in message["blocks"] if "Sales in dollars" in block["text"])
    assert comparison["text"] == "Sales in dollars · March (1,200) → April (1,500). Thay đổi +300 $, +25 %."
    assert len(comparison["citation_ids"]) == 2
    assert message["text"].count("Sales in dollars") == 1
    assert all(fragment in message["text"] for fragment in ("+300 $", "+25 %", "Tài liệu không ghi chi phí."))


@pytest.mark.parametrize("kind,value,expected", [("choice", "1", "Beginner"), ("text", "I know the basics", "I know the basics"),
                                                ("skip", None, None)])
def test_rc3_clarification_resumes_once(client, monkeypatch, rc3_scope, kind, value, expected):
    scope, _ = rc3_scope
    chat = client.app.state.chat
    inputs = []

    def answer(body, attempt):
        data = json.loads(json.loads(body)["input"])
        inputs.append(data)
        if len(inputs) == 1:
            reply = rc3_answer(action="ask_user", clarification=dict(
                question="What level should I assume?", options=[dict(label="Beginner", recommended=True)],
            ))
        else:
            reply = rc3_answer(supplemental=[dict(kind="recommendation", text="Start with a small example.")])
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    path = start(client)
    first = send(client, path, "Help me prepare.", scope=scope)
    assert first["status"] == "awaiting_approval" and first["approval"] is None, first
    run_path = "/runs/" + first["run_id"]
    assert client.get(URL + run_path).json()["clarification"] == first["clarification"]
    assert len(inputs) == 1 and first["usage"]["held_tokens"] == 0
    choice = dict(clarification_id=first["clarification"]["id"], kind=kind, value=value)
    response = write(client, run_path + "/clarification", choice, "answer-once")
    assert response.status_code == 202, response.text
    run = client.get(URL + run_path).json()
    assert run["status"] == "completed" and run["usage"]["provider_tokens"] == 200, run
    assert "clarification" not in run and "ask_user" not in inputs[1]["allowed_actions"]
    assert inputs[1]["clarification_answer"]["value"] == expected
    assert inputs[0]["scope"] == inputs[1]["scope"] == "document"
    assert write(client, run_path + "/clarification", choice, "answer-once").status_code == 200
    assert write(client, run_path + "/clarification", choice, "answer-again").status_code == 409
    assert len(inputs) == 2
    events = client.get(URL + run_path + "/events").text
    assert events.count("event: clarification.required\n") == 1
    assert events.count("event: clarification.resumed\n") == 1


def test_rc3_cancel_pending_clarification_without_another_charge(client, monkeypatch, rc3_scope):
    scope, _ = rc3_scope
    chat = client.app.state.chat
    calls = []

    def answer(body, attempt):
        calls.append(attempt)
        reply = rc3_answer(action="ask_user", clarification=dict(question="Which aspect matters most?", options=[]))
        return Outcome(Usage(90, 10, 0), json.dumps(reply))

    monkeypatch.setattr(chat.provider, "answer", answer)
    run = send(client, start(client), "Help me prepare.", scope=scope)
    assert run["status"] == "awaiting_approval"
    path = "/runs/" + run["run_id"]
    cancelled = write(client, path + "/cancel", {}).json()
    assert cancelled["status"] == "cancelled" and cancelled["usage"]["provider_tokens"] == 100
    assert "clarification" not in cancelled and len(calls) == 1
    choice = dict(clarification_id=run["clarification"]["id"], kind="text", value="Only the basics")
    assert write(client, path + "/clarification", choice).status_code == 409


def test_analysis_replay_inputs_and_no_charge(client, monkeypatch):
    import time

    from backend.chat import sandbox

    chat = client.app.state.chat
    path = start(client)
    job = dict(task="compare_metrics", parameters=dict(start=120, end=150, unit="giỏ", other_unit="giỏ"))
    body = dict(text="compare", mode="analysis", analysis=job)
    assert write(client, path + "/turns", body).status_code == 503
    chat.settings = replace(chat.settings, chat_sandbox=True)
    with chat.db.transaction() as c:
        c.execute("INSERT INTO chat_job_worker VALUES(true,%s)", (int(time.time()),))
    assert client.get(URL + "/capabilities").json()["features"]["analysis"]
    for bad in [
        dict(body, mode="standard"),
        dict(body, attachment_ids=["invalid"]),
        dict(body, analysis=dict(job, task="not_allowed")),
        dict(body, analysis=dict(job, parameters=dict(job["parameters"], unit="<html>"))),
        dict(body, analysis=dict(job, parameters=dict(job["parameters"], other_unit=""))),
        dict(body, analysis=dict(task="summarize_table", parameters=dict(values=[2] * 101, unit="kg"))),
    ]:
        assert write(client, path + "/turns", bad).status_code == 422

    calls = []

    def fake(db, uid, jid, task, params):
        with db.connect() as c:
            assert c.execute(
                "SELECT 1 FROM chat_jobs WHERE owner_id=%s AND task=%s AND id=%s", (uid, task, jid)
            ).fetchone()
        calls.append(jid)
        if task == "simulate_parallel_jobs":
            return dict(minutes=8)
        if task == "summarize_table":
            return dict(count=2, mean=2.5, unit="kg")
        return dict(delta=30, percent=25, unit="giỏ")

    monkeypatch.setattr(sandbox, "wait_for_job", fake)
    result = send(client, path, "compare", key="job1", mode="analysis", analysis=job)
    assert result["status"] == "completed" and result["billing_status"] == "no_charge"
    assert result["operation_id"] is None
    r = client.get(URL + path + "/messages").json()["items"][-1]
    assert "25%" in r["text"] and "30 giỏ" in r["text"]
    chat.settings = replace(chat.settings, chat_sandbox=False)
    assert send(client, path, "compare", key="job1", mode="analysis", analysis=job) == result
    assert calls == [result["run_id"]]
    chat.settings = replace(chat.settings, chat_sandbox=True)
    for task, params, expected in [
        ("simulate_parallel_jobs", dict(jobs=24, workers=4, startup=2, minutes=1), "8 phút"),
        ("summarize_table", dict(values=[2, 3], unit="kg"), "2.5 kg"),
    ]:
        p = start(client)
        result = send(client, p, task, mode="analysis", analysis=dict(task=task, parameters=params))
        message = client.get(URL + p + "/messages").json()["items"][-1]
        assert result["status"] == "completed" and expected in message["text"]
        if task == "simulate_parallel_jobs":
            assert message["blocks"][1]["control"]["default"] == 4
            assert message["blocks"][1]["initial_minutes"] == dict(startup=2, processing=6, total=8)
    with chat.db.connect() as c:
        assert not c.execute("SELECT 1 FROM chat_jobs").fetchone()
        assert not c.execute("SELECT 1 FROM ai_operations").fetchone()
    assert len(calls) == 3


def test_analysis_cancel_ignores_late_result(client, monkeypatch):
    import time
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from backend.chat import sandbox

    chat = client.app.state.chat
    chat.settings = replace(chat.settings, chat_sandbox=True)
    with chat.db.transaction() as c:
        c.execute("INSERT INTO chat_job_worker VALUES(true,%s)", (int(time.time()),))
    entered, release = Event(), Event()

    def blocked(*args):
        entered.set()
        assert release.wait(12)
        return dict(delta=10, percent=10, unit="kg")

    monkeypatch.setattr(sandbox, "wait_for_job", blocked)
    path = start(client)
    job = dict(task="compare_metrics", parameters=dict(start=100, end=110, unit="kg", other_unit="kg"))
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(send, client, path, "compare", mode="analysis", analysis=job)
        try:
            assert entered.wait(10)
            rid = client.get(URL + path).json()["active_run_id"]
            assert write(client, "/runs/" + rid + "/cancel", {}).json()["status"] == "cancelled"
            with chat.db.connect() as c:
                assert not c.execute("SELECT 1 FROM chat_jobs").fetchone()
        finally:
            release.set()
        assert future.result()["status"] == "cancelled"
    assert len(client.get(URL + path + "/messages").json()["items"]) == 1


def test_research_billing_and_replay(client, monkeypatch):
    import json

    chat = client.app.state.chat
    chat.settings = replace(chat.settings, chat_multi_agent=True)
    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Amber fossils contain inclusions."))
    path = start(client)
    scope = dict(type="document", document_version_id=v)
    calls = []
    original = chat.provider.answer

    def spy(body, attempt):
        payload = json.loads(body)
        calls.append((attempt, json.loads(payload["input"])))
        return original(body, attempt)

    monkeypatch.setattr(chat.provider, "answer", spy)
    assert write(client, path + "/turns", dict(text="fossils", mode="multi_agent")).status_code == 422
    r = send(client, path, "fossils", key="research", scope=scope, mode="multi_agent")
    assert r["status"] == "completed", r
    assert send(client, path, "fossils", key="research", scope=scope, mode="multi_agent") == r
    assert len(calls) == len({a for a, _ in calls}) == 3
    assert not calls[0][1]["proposed"] and calls[1][1]["proposed"]
    assert all("history" not in p and "preferences" not in p for _, p in calls)
    assert len(client.get(URL + path + "/messages").json()["items"]) == 2
    usage = r["usage"]
    assert len(usage["calls"]) == 3
    assert sum(a["provider_tokens"] for a in usage["calls"]) == usage["plan_charged_tokens"]
    ledger = client.get("/api/user/usage").json()
    assert ledger["total"] == 3
    assert sum(o["plan_charged_tokens"] for o in ledger["operations"]) == usage["provider_tokens"]


def test_research_unknown_stops_before_synthesis(client, monkeypatch):
    from backend.ai.responses import Outcome

    chat = client.app.state.chat
    chat.settings = replace(chat.settings, chat_multi_agent=True)
    v = add(client, dict(client.headers), fixture.pdf_bytes(text="Wheat production costs."))
    path = start(client)
    calls = []
    original = chat.provider.answer

    def fail_second(body, attempt):
        calls.append(attempt)
        return original(body, attempt) if len(calls) == 1 else Outcome(None)

    monkeypatch.setattr(chat.provider, "answer", fail_second)
    scope = dict(type="document", document_version_id=v)
    r = send(client, path, "wheat", key="review", scope=scope, mode="multi_agent")
    assert r["status"] == "failed" and r["billing_status"] == "unknown"
    assert send(client, path, "wheat", key="review", scope=scope, mode="multi_agent") == r
    assert len(calls) == 2
    assert [a["billing_status"] for a in r["usage"]["calls"]] == ["settled", "unknown"]
    assert len(client.get(URL + path + "/messages").json()["items"]) == 1


def test_neighbour_evidence_does_not_expand_a_selection(client, monkeypatch, tmp_path):
    import json

    from scripts.chat_cases import pdf

    file = tmp_path / "trial.pdf"
    pdf(file, "seasonal rainfall", "mm", 14.3, 22.1, 1)
    version = add(client, dict(client.headers), file.read_bytes())
    chat = client.app.state.chat
    observed = []
    answer = chat.provider.answer

    def spy(body, attempt):
        observed.append(json.loads(json.loads(body)["input"]))
        return answer(body, attempt)

    monkeypatch.setattr(chat.provider, "answer", spy)
    run = send(
        client, start(client), "seasonal rainfall", scope=dict(type="document", document_version_id=version)
    )
    assert run["status"] == "completed"
    assert any("22.1 mm" in text for text in observed[-1]["sources"].values())
    with chat.db.connect() as c:
        block = c.execute(
            "SELECT id FROM document_blocks WHERE document_version_id=%s ORDER BY block_index LIMIT 1",
            (version,),
        ).fetchone()[0]
    send(
        client,
        start(client),
        "seasonal rainfall",
        scope=dict(type="selection", document_version_id=version, selection=[dict(block_id=block)]),
    )
    assert len(observed[-1]["sources"]) == 1
    assert all("22.1 mm" not in text for text in observed[-1]["sources"].values())


def test_partial_answer_only_releases_supported_content():
    import json

    from backend.chat.content import verify

    raw = json.dumps(dict(route="partial", text="Invented assumption", citations=["ok"]))
    state, blocks = verify(raw, dict(ok=dict(excerpt="12 litres")), True, None)
    assert state == "completed" and blocks[0]["text"] == "12 litres"
    assert not blocks[-1]["citation_ids"] and "chưa có đủ" in blocks[-1]["text"]
    assert verify(raw, {}, True, None)[0] == "failed"


def test_paid_image_consent_and_usage(client, monkeypatch):
    import base64
    import io
    import json
    import time

    from PIL import Image

    chat = client.app.state.chat
    attempts = []

    def fake(key, body, attempt):
        request = json.loads(body)
        images = request["input"][0]["content"][1:]
        attempts.append([base64.b64decode(m["image_url"].split(",")[1]) for m in images])
        answer = json.dumps(dict(route="direct", text="Two synthetic images", citations=[], diagram=None))
        return 200, json.dumps(
            dict(
                model="gpt-6-luna",
                status="completed",
                usage=dict(
                    input_tokens=240,
                    output_tokens=12,
                    total_tokens=252,
                    input_tokens_details=dict(image_tokens=110, cached_tokens=12),
                ),
                output=[dict(type="message", content=[dict(type="output_text", text=answer)])],
            )
        ).encode()

    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "offline-only")
    monkeypatch.setattr(chat.provider, "transport", fake)
    chat.settings = chat.provider.settings = replace(
        chat.settings,
        ai_provider_mode="luna",
        ai_luna_model_verified=True,
        ai_luna_model_id="gpt-6-luna",
        chat_online_budget_tokens=100000,
        ai_online_budget_tokens=100000,
        chat_sandbox=True,
        vision_patch_multiplier=10,
    )
    files = []
    with chat.db.transaction() as c:
        c.execute("INSERT INTO chat_job_worker VALUES(true,%s)", (int(time.time()),))
        for i, color in enumerate(("navy", "olive")):
            im = io.BytesIO()
            Image.new("RGB", (20, 20), color).save(im, "PNG")
            files.append(im.getvalue())
            c.execute(
                "INSERT INTO chat_attachments VALUES(%s,'usr_minh',NULL,%s,20,20,%s,%s)",
                (f"pic{i}", int(time.time()), len(files[i]), files[i]),
            )
    path = start(client)
    body = dict(attachment_ids=["pic1", "pic0"])
    assert write(client, path + "/turns", body).status_code == 503
    chat.settings = chat.provider.settings = replace(chat.settings, chat_image_verified=True)
    assert write(client, path + "/turns", body).status_code == 409
    assert not attempts
    run = send(client, path, "", confirm_images=True, **body)
    assert attempts == [files[::-1]]
    assert run["usage"]["plan_charged_tokens"] == 252
    with chat.db.connect() as c:
        row = c.execute(
            "SELECT image_tokens,cached_tokens FROM chat_meter WHERE operation_id=%s", (run["operation_id"],)
        ).fetchone()
        assert row[0] == 110 and row[1] == 12


def test_chat_limits_and_flags(client):
    chat = client.app.state.chat
    chat.settings = replace(
        chat.settings, ai_provider_mode="luna", ai_online_budget_tokens=99999, chat_online_budget_tokens=0
    )
    assert not client.get(URL + "/capabilities").json()["enabled"]
    path = start(client)
    assert write(client, path + "/turns", dict(text="hello")).status_code == 429
    assert client.get("/api/user/usage").json()["total"] == 0


def test_rename_archive(client):
    path = start(client)
    send(client, path)
    data = client.get(URL + path).json()
    changed = write(
        client, path, dict(revision=data["revision"], title="Mẫu", pinned=True, archived=True), method="PATCH"
    ).json()
    assert changed["updated_at"] == data["updated_at"] and changed["title_source"] == "manual"
    assert not client.get(URL + "/conversations").json()["items"]
    assert client.get(URL + "/conversations?archived=true").json()["items"][0]["title"] == "Mẫu"
    assert (
        write(client, path, dict(revision=data["revision"], title="stale"), method="PATCH").status_code == 409
    )


def test_inventory_over_twenty(client):
    readable = add(client, dict(client.headers), fixture.pdf_bytes(text="Ferns thrive in damp places."))
    with client.app.state.db.connect() as c:
        c.execute("""INSERT INTO documents(id,owner_id,notebook_id,title,original_filename,status,created_at,updated_at)
            SELECT 'inventory'||i,'usr_minh','nb_minh_science','demo','doc.pdf',CASE WHEN i=25 THEN 'failed' ELSE 'ready' END,1,1
            FROM generate_series(1,25) i""")
        c.execute("""INSERT INTO document_versions SELECT 'vi'||i,'usr_minh','inventory'||i,1,'hash'||i,'file'||i,1,100,
            CASE WHEN i=25 THEN 'failed' ELSE 'ready' END,1 FROM generate_series(1,25) i""")
        c.execute("""INSERT INTO document_pages(id,owner_id,document_version_id,page_number,width,height,extraction_status,extracted_at)
              SELECT 'pi'||i,'usr_minh','vi'||i,1,500,500,CASE WHEN i=24 THEN 'needs_ocr' ELSE 'empty' END,1 FROM generate_series(1,24) i""")
    result = send(client, start(client), "Find historical data", scope=dict(type="owned_library"))
    coverage = result["coverage"]
    assert coverage["searched"] >= 24 and coverage["needs_ocr"] >= 1 and coverage["failed"] >= 1
    assert coverage["included"] == 0 and result["billing_status"] == "no_charge"
    path = start(client)
    summary = send(client, path, "Tóm tắt thư viện", scope=dict(type="owned_library"))
    assert summary["status"] == "completed" and summary["coverage"]["ocr_only"] >= 1
    assert "needs_ocr" in summary["coverage"]["warnings"]
    refs = client.get(URL + path + "/messages").json()["items"][-1]["citations"]
    assert {ref["document_version_id"] for ref in refs} == {readable}
    scan = write(
        client,
        start(client) + "/turns",
        dict(text="summary", scope=dict(type="document", document_version_id="vi24")),
    )
    assert scan.status_code == 409 and scan.json()["detail"]["code"] == "NEEDS_OCR"


def test_generic_summary_page_and_long_text(client):
    v = add(client, dict(client.headers), fixture.pdf_bytes(3, text="Frozen lake observations."))
    p = start(client)
    r = send(
        client,
        p,
        "Give an overview of the material.",
        scope=dict(type="page", document_version_id=v, page_number=2),
    )
    assert r["status"] == "completed" and r["coverage"]["sampled"]
    assert {i["page_number"] for i in client.get(URL + p + "/messages").json()["items"][-1]["citations"]} == {
        2
    }
    long_text = "Giải thích rõ. " * 90
    assert send(client, start(client), long_text)["status"] == "completed"
    assert write(client, start(client) + "/turns", dict(text="a" * 8001)).status_code == 422


def test_teaching_request_uses_the_selected_pdf_as_its_topic(client):
    v = add(client, dict(client.headers), fixture.pdf_bytes(5, text="Frozen lake observations."))
    for scope in (
        dict(type="document", document_version_id=v),
        dict(type="page", document_version_id=v, page_number=2),
    ):
        path = start(client)
        result = send(client, path, "Dạy tôi đi", scope=scope)
        assert result["status"] == "completed" and result["coverage"]["sampled"]
        message = client.get(URL + path + "/messages").json()["items"][-1]
        citations = message["citations"]
        assert citations and {ref["document_version_id"] for ref in citations} == {v}
        if scope["type"] == "page":
            assert {ref["page_number"] for ref in citations} == {2}
    unrelated = send(
        client, start(client), "Dạy tôi cách sửa xe đạp", scope=dict(type="document", document_version_id=v)
    )
    assert unrelated["status"] == "insufficient_evidence" and not unrelated["coverage"].get("sampled")


def test_mock_teaching_overview_uses_saved_translation_of_the_whole_block(client):
    original = "The ice melted. Water flowed downstream."
    targets = ["Băng tan.", "Nước chảy về hạ lưu.", "trang 1"]
    translated = " ".join(targets)
    version = add(client, dict(client.headers), fixture.pdf_bytes(text=original), auto=True)
    job = worker(client.app).process_one_job()
    assert job["status"] == "completed"
    with client.app.state.db.connect() as c:
        c.execute("UPDATE translation_jobs SET is_simulated=0 WHERE id=%s", (job["id"],))
        block_id, raw = c.execute(
            "SELECT block_id,sentences_json FROM translated_blocks WHERE job_id=%s", (job["id"],)
        ).fetchone()
        sentences = json.loads(raw)
        for sentence, target in zip(sentences, targets, strict=True):
            sentence.update(target_text=target, warnings=[])
        c.execute(
            "UPDATE translated_blocks SET sentences_json=%s,target_text=%s WHERE job_id=%s AND block_id=%s",
            (json.dumps(sentences), translated, job["id"], block_id),
        )
    scope = dict(type="document", document_version_id=version)
    for question, expected in [("Dạy tôi đi", translated), ("Teach me", f"{original} page 1")]:
        path = start(client)
        assert send(client, path, question, scope=scope)["status"] == "completed"
        message = client.get(URL + path + "/messages").json()["items"][-1]
        assert message["blocks"][0]["text"] == expected
        assert message["citations"][0]["document_version_id"] == version


def test_bounded_document_context_includes_explanation_without_widening_page_scope(client, monkeypatch):
    from backend.chat import service

    explanation = "Subtract the weight of the empty basket to find the weight of its contents."
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((72, 72), "Workshop inventory lists the supplies kept in the store.")
        pdf.new_page().insert_text((72, 72), explanation)
        version = add(client, dict(client.headers), pdf.tobytes())

    retrieve = service.retrieve

    def retrieve_small_document(search, ctx, turn, **options):
        options["read_small_document"] = True
        return retrieve(search, ctx, turn, **options)

    monkeypatch.setattr(service, "retrieve", retrieve_small_document)
    answer = ChatProvider.answer
    captured = {}

    def record(self, body, attempt):
        data = json.loads(json.loads(body)["input"])
        captured.update(data["sources"])
        return answer(self, body, attempt)

    monkeypatch.setattr(ChatProvider, "answer", record)
    for scope, includes_explanation in [
        (dict(type="document", document_version_id=version), True),
        (dict(type="page", document_version_id=version, page_number=1), False),
    ]:
        captured.clear()
        run = send(client, start(client), "What does the inventory list?", scope=scope)
        assert run["status"] == "completed"
        assert bool(run["coverage"].get("small_document_context")) is includes_explanation
        assert any(explanation in passage for passage in captured.values()) is includes_explanation


def test_reader_persists_all_requested_multiple_choice_questions(client, monkeypatch):
    definitions = {
        "A hygrometer is an instrument that measures humidity.": "humidity",
        "A barometer tracks changes in atmospheric pressure.": "atmospheric pressure",
        "An anemometer records the speed of wind.": "wind",
        "A thermometer tracks changes in temperature.": "temperature",
        "A rain gauge collects water to measure precipitation.": "precipitation",
    }
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        for index, definition in enumerate(definitions):
            page.insert_text((72, 72 + index * 30), definition)
        version = add(client, dict(client.headers), pdf.tobytes())

    def answer(self, body, attempt_id):
        request = json.loads(body)
        assert request["max_output_tokens"] > 1600
        data = json.loads(request["input"])
        options = list(definitions.values())
        items = [
            dict(source=source, sentence=passage, answer=definitions[passage], options=options)
            for source, passage in data["sources"].items()
        ]
        reply = dict(
            route="sources",
            text="",
            citations=list(data["sources"]),
            language="en",
            practice_items=items,
        )
        return Outcome(Usage(20, 10, 0), json.dumps(reply))

    monkeypatch.setattr(ChatProvider, "answer", answer)
    path = start(client)
    run = send(
        client,
        path,
        "Make five multiple-choice questions for this page.",
        scope=dict(type="page", document_version_id=version, page_number=1),
    )
    assert run["status"] == "completed", run
    message = client.get(URL + path + "/messages").json()["items"][-1]
    checks = [block for block in message["blocks"] if block["kind"] == "quick_check"]
    assert [block["block_id"] for block in checks] == [f"check_{n}" for n in range(1, 6)]
    assert set(block["data"]["answers"][block["data"]["correct"]]["label"] for block in checks) == set(
        definitions.values()
    )
    assert {c["document_version_id"] for c in message["citations"]} == {version}


def test_reader_summary_prioritizes_body_and_verifies_each_point(client, monkeypatch):
    first = "Lake ice melted earlier in the second year of observation."
    second = "The observations reported changes in timing without establishing their cause."
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((72, 72), "Chapter 3 Field Notes")
        page.insert_text((72, 150), f"{first}\n{second}")
        version = add(client, dict(client.headers), pdf.tobytes())
    captured = {}

    def answer(self, body, attempt_id):
        data = json.loads(json.loads(body)["input"])
        captured.update(data)
        source = next(iter(data["sources"]))
        raw = dict(
            route="sources",
            text="",
            citations=[],
            summary_groups=[
                dict(
                    section=0,
                    evidence=[
                        dict(source="not_authorized", sentences=[0]),
                        dict(source=source, sentences=[0]),
                    ],
                ),
            ],
        )
        return Outcome(Usage(20, 10, 0), json.dumps(raw))

    monkeypatch.setattr(ChatProvider, "answer", answer)
    path = start(client)
    run = send(
        client,
        path,
        "Tóm tắt các ý chính trong tài liệu này kèm trích dẫn.",
        scope=dict(type="document", document_version_id=version),
    )
    assert captured["summary"] == "vi"
    assert next(iter(captured["sources"].values())).startswith(first)
    assert run["status"] == "completed", run
    message = client.get(URL + path + "/messages").json()["items"][-1]
    assert [block["text"] for block in message["blocks"]] == ["Các ý chính từ tài liệu", first]
    assert len(message["citations"]) == 1 and message["citations"][0]["document_version_id"] == version
