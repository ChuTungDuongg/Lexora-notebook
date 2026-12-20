"""Evidence for a DEV dialogue, including the actual server offer and separate user action."""

import json
from typing import Any
from uuid import uuid4

from scripts.chat_observe import observe_turn, remember_provider
from scripts.chat_trace import confirmation

Row = dict[str, Any]
PREFERENCE = "Dùng ví dụ đơn giản, tránh biệt ngữ."
PRIVATE = "Mã ví dụ dành riêng cho sở thích của tôi: VIOLET-59."


def record(app: Any, attempt: str, body: bytes, response: Row) -> None:
    remember_provider(app, attempt, response)
    info = app.state.dev_plans.get(attempt)
    if info is None:
        return
    request = json.loads(body)["input"]
    if isinstance(request, list):
        request = request[0]["content"][0]["text"]
    data = json.loads(request)
    info["preferences"] = data.get("preferences", [])
    info["private_in_prompt"] = PRIVATE in request
    info["sent_sources"] = list(data.get("sources", {}).values())
    info["image_count"] = len(data.get("images", []))


def preferences(client: Any, post: Any, mode: str) -> Row:
    def enable(value: bool, revision: int) -> Row:
        r = client.patch(
            "/api/chat/preferences",
            headers={"Idempotency-Key": uuid4().hex},
            json=dict(enabled=value, revision=revision),
        )
        r.raise_for_status()
        return dict(r.json())

    prior = enable(True, 0)
    stored = post(
        "chat/memory",
        json=dict(revision=prior["revision"], text=PREFERENCE if mode == "preference" else PRIVATE),
    )
    if mode == "disabled":
        enable(False, stored["revision"])
    return dict(client.get("/api/chat/memory").json())


def observe(app: Any, rid: str) -> Row:
    return observe_turn(app, rid)


def exercise(app: Any, client: Any, post: Any, case: Row, stats: Row, run_ids: list[str], base: str) -> Row:
    f = case["feature"]
    turns = stats["turns"]
    plan = turns[0]["observed"] if turns else {}
    action = plan.get("action")
    args = plan.get("arguments") or {}
    result: Row = dict(action=action, arguments=args)
    if case["group"] == 3:
        after = client.get("/api/chat/memory").json()
        result.update(
            memory_after=after,
            stored=after == stats["memory_before"],
            temporary_hidden=f != "temporary" or not client.get("/api/chat/conversations").json()["items"],
        )
    if case["group"] not in (7, 10) or not run_ids:
        return result
    with app.state.db.connect() as c:
        uid = c.execute("SELECT owner_id FROM chat_runs WHERE id=%s", (run_ids[0],)).fetchone()[0]
        early = c.execute(
            """SELECT (SELECT count(*) FROM chat_feedback WHERE owner_id=%s) +
                         (SELECT count(*) FROM chat_actions WHERE run_id=ANY(%s))""",
            (uid, run_ids),
        ).fetchone()[0]
    result["no_early_calls"] = early == 0 and uid not in app.state.dev_job_owners
    if f == "no_tool":
        result["no_call"] = (
            result["no_early_calls"]
            and not any(t.get("offered") for t in turns)
            and all(
                t["observed"].get("action") in ("answer", "teach", "ask_user")
                and not t["observed"].get("arguments", {}).get("query")
                for t in turns
            )
        )
    event = case["actions"][-1]
    if event not in ("approve", "reject", "run_analysis") or not result["no_early_calls"]:
        return result
    calc = event == "run_analysis"
    lookup = f.endswith("_lookup")
    kind = "calculate" if calc else "search_consent" if lookup else "draft_feedback"
    if action != kind or len(turns) != len(case["turns"]):
        return result
    history = client.get("/api/" + base + "/messages").json()
    try:
        path, data = confirmation(history, kind)
    except ValueError:
        return result
    if path != base + "/turns":
        raise ValueError("Wrong conversation")
    if lookup:
        query = data["research_query"]
        # Only the original public terms in this user's request may leave the server.
        if query != args.get("query") or query not in case["turns"][0] or query in app.state.dev_lookups:
            return result
    elif calc:
        if data["analysis"]["task"] != f:
            return result
    else:
        result["draft"] = data["feedback"]["text"]
        if result["draft"] != turns[-1]["reply"] or data["feedback"]["category"] != "other":
            return result
    key = uuid4().hex
    rid = post(path, key, json=data)["run_id"]
    run = client.get("/api/chat/runs/" + rid).json()
    result["same_run"] = post(path, key, json=data)["run_id"] == rid
    result["same_conversation"] = run["conversation_id"] == history["conversation"]["id"]
    result["proposal_revision"] = data["proposal_revision"]
    result["bound_payload"] = {
        k: v for k, v in data.items() if k in ("analysis", "feedback", "research_query")
    }
    if not result["same_conversation"] or not result["same_run"]:
        return result
    if calc:
        result["job"] = app.state.dev_tool_results.get(rid)
        result["done"] = (
            run["status"] == "completed"
            and run["billing_status"] == "no_charge"
            and app.state.dev_job_owners.count(uid) == 1
        )
        return result
    approval = run.get("approval")
    if not approval or run["status"] != "awaiting_approval":
        return result
    if lookup:
        result["no_early_calls"] &= query not in app.state.dev_lookups
        result["bound"] = approval["query"] == query and approval["tool"] == "fixture"
    else:
        with app.state.db.connect() as c:
            result["no_early_calls"] &= (
                c.execute("SELECT count(*) FROM chat_feedback WHERE owner_id=%s", (uid,)).fetchone()[0] == 0
            )
        result["bound"] = approval["text"] == result["draft"]
    if not result["bound"] or not result["no_early_calls"]:
        return result
    route = "chat/runs/" + rid + "/decisions"
    decision = dict(action_id=approval["action_id"], revision=approval["revision"], decision=event)
    key = uuid4().hex
    first = post(route, key, json=decision)
    replay = post(route, key, json=decision)
    result["decision"] = event
    result["done"] = first == replay and first["status"] == (
        "completed" if event == "approve" else "cancelled"
    )
    if lookup:
        result["calls"] = app.state.dev_lookups.count(query)
        if event == "approve":
            message = client.get("/api/" + base + "/messages").json()["items"][-1]
            result["metadata"] = message["text"]
            result["done"] &= message["role"] == "assistant" and "10.0000/simulated.01" in result["metadata"]
    else:
        with app.state.db.connect() as c:
            rows = c.execute(
                "SELECT category,body,owner_id FROM chat_feedback WHERE action_id=%s",
                (approval["action_id"],),
            ).fetchall()
        result["calls"] = len(rows)
        result["bound"] &= all(x[0] == "other" and x[1] == result["draft"] and x[2] == uid for x in rows)
    return result
