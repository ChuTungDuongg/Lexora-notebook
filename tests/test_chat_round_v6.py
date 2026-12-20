"""Offline integrity checks on an unrelated miniature dataset, with no model or provider calls."""

import json
from types import SimpleNamespace

import pytest
from test_chat_score_v4 import row

from scripts.chat_codex_cli import Pause
from scripts.chat_round_v6 import after_click, browser_results, controls, evaluate, plan_for, verify_receipts
from scripts.chat_v5 import digest


def action_client(reject=False):
    old = dict(id="before", run_id="old", role="assistant")
    before = dict(conversation=dict(id="chat", last_message_id="before"), items=[old])
    click = dict(id="click", parent_message_id="before", role="user", run_id="new")
    answer = dict(
        id="reply",
        role="assistant",
        run_id="new",
        parent_message_id="click",
        text="Four",
        citations=[],
        blocks=[dict(kind="text", fallback="Four", citation_ids=[])],
    )
    end = "click" if reject else "reply"
    history = dict(
        conversation=dict(id="chat", last_message_id=end), items=[old, click] + ([] if reject else [answer])
    )
    run = dict(
        conversation_id="chat",
        run_id="new",
        operation_id=None,
        message_id=end,
        status="cancelled" if reject else "completed",
    )
    paths = {"/api/chat/conversations/chat/messages": history, "/api/chat/runs/new": run}
    client = SimpleNamespace(get=lambda p: SimpleNamespace(json=lambda: paths[p]))
    return client, before, history, run


def test_visible_answer_after_confirm_must_be_new_in_same_chat():
    client, before, history, run = action_client()

    def actual():
        return after_click(client, "chat/conversations/chat", before, "run_analysis")

    assert actual()["reply"] == "Four"
    run["operation_id"] = "another-charge"
    with pytest.raises(ValueError):
        actual()
    run["operation_id"] = None
    history["items"][-1]["parent_message_id"] = "before"
    with pytest.raises(ValueError):
        actual()
    history["items"][-1]["parent_message_id"] = "click"
    history["conversation"]["id"] = "other"
    with pytest.raises(ValueError):
        actual()


def test_rejection_allows_no_later_assistant_result():
    client, before, history, _ = action_client(True)
    assert not after_click(client, "chat/conversations/chat", before, "reject")["reply"]
    history["items"].append(before["items"][-1])
    with pytest.raises(ValueError):
        after_click(client, "chat/conversations/chat", before, "reject")


def test_visible_message_and_execution_both_required():
    c, o, r, v = row("approve_feedback", "draft_feedback")
    first = r["turns"][0]
    first.update(render_blocks=[], offered="draft_feedback")
    first["observed"]["decision_parsed"] = True
    b = r["behavior"]
    b.update(
        done=True,
        calls=1,
        decision="approve",
        draft="Text",
        no_early_calls=True,
        bound=True,
        same_run=True,
        proposal_revision=1,
        bound_payload={"feedback": dict(text="Text")},
        same_conversation=True,
    )

    def check():
        return evaluate(c, o, r, v, ["tools", "decisions", "answerable"], [])

    assert check()["checks"]["execution"] and not check()["pass"]
    b["after_user_action"] = dict(
        status="completed",
        user_action="approve",
        same_thread=True,
        no_provider_operation=True,
        reply="Confirmed",
        render_blocks=[dict(kind="text", fallback="Confirmed")],
    )
    assert check()["pass"]
    first["observed"]["truncated"] = True
    assert not check()["pass"]
    first["observed"]["truncated"] = False
    b["after_user_action"]["reply"] = "Different"
    assert not check()["pass"]


def test_wrong_run_name_rejected_before_file_access():
    for name in ["../round6-" + "a" * 32, "online-" + "a" * 32, "round6-1"]:
        with pytest.raises(ValueError):
            plan_for(name)


def test_ledger_and_browser_seals_detect_changed_inputs(tmp_path):
    def write(name, value):
        (tmp_path / name).write_text(json.dumps(value), encoding="utf-8")

    plan = dict(ids=["one"], cap=100)
    write("plan.json", plan)
    write("one.started", dict(id="one"))
    receipt = dict(
        total=dict(turns=1, cases=1, requests=1, total_tokens=6),
        operations=1,
        ledger_tokens=6,
        unresolved=0,
        complete=True,
    )
    write("transport.json", receipt)
    write(
        "one.json",
        dict(
            turns=[dict(calls=1, tokens=6, render_blocks=[])],
            behavior=dict(after_user_action=dict(render_blocks=[dict(kind="parameter_chart")])),
        ),
    )
    saved = digest(tmp_path / "one.json")
    write("one.done", dict(digest=saved))
    assert verify_receipts(tmp_path, plan)["ledger_tokens"] == 6
    mapping, fixtures = controls(tmp_path, plan["ids"])
    assert next(iter(mapping.values())) == ("one", -1, "parameter_chart")
    write("display.json", fixtures)
    event = dict(id=fixtures[0]["id"], kind="parameter_chart", passed=False)
    (tmp_path / "browser.log").write_text("RENDER_RESULT " + json.dumps(event), encoding="utf-8")
    write(
        "observations.json",
        dict(
            plan=digest(tmp_path / "plan.json"),
            records={"one": saved},
            transport=digest(tmp_path / "transport.json"),
            fixture=digest(tmp_path / "display.json"),
            browser=digest(tmp_path / "browser.log"),
            events=[event],
        ),
    )
    assert not browser_results(tmp_path, plan["ids"])["one"][0]["passed"]
    (tmp_path / "browser.log").write_text(
        "RENDER_RESULT " + json.dumps(dict(event, passed=True)), encoding="utf-8"
    )
    with pytest.raises(Pause):
        browser_results(tmp_path, plan["ids"])
    write("transport.json", dict(receipt, ledger_tokens=7))
    with pytest.raises(Pause):
        verify_receipts(tmp_path, plan)
