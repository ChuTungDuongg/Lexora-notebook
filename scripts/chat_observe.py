"""DEV observation layer: exercise the real app and store only synthetic actions, never provider secrets."""

import json
from typing import Any
from uuid import uuid4

from backend.chat import research, sandbox

Row = dict[str, Any]


def install(app: Any) -> None:
    state = app.state
    state.dev_plans = {}
    state.dev_tool_results = {}
    state.dev_lookups = []
    state.dev_job_owners = []
    original_wait = sandbox.wait_for_job
    original_search = research.search

    def wait(db: Any, uid: str, jid: str, task: str, params: Row) -> Row:
        if task != "inspect_image":
            state.dev_job_owners.append(uid)
        output = original_wait(db, uid, jid, task, params)
        if task != "inspect_image":
            state.dev_tool_results[jid] = dict(task=task, params=params, result=output)
        return output

    async def search(query: str, mode: str) -> Any:
        if mode != "fixture":
            raise ValueError("Only the local MCP fixture is permitted")
        state.dev_lookups.append(query)
        return await original_search(query, mode)

    sandbox.wait_for_job = wait
    research.search = search


def remember_provider(app: Any, attempt: str, response: Row) -> None:
    for m in response.get("output", []):
        if m.get("type") != "message":
            continue
        for part in m.get("content", []):
            if part.get("type") != "output_text":
                continue
            try:
                obj = json.loads(part["text"])
                app.state.dev_plans[attempt] = dict(
                    arguments=obj.get("arguments", {}),
                    action=obj.get("next_action"),
                    route=obj.get("route"),
                    usage=response["usage"]["total_tokens"],
                )
            except (KeyError, ValueError, TypeError, AttributeError):
                return


def observe_turn(app: Any, rid: str) -> Row:
    with app.state.db.connect() as c:
        result = c.execute(
            """SELECT a.id,o.provider_reported_tokens,o.plan_charged_tokens,
                     (SELECT count(*) FROM ai_usage_events u WHERE u.operation_id=o.id)
                    FROM chat_meter m JOIN ai_operations o ON o.id=m.operation_id
                    JOIN ai_attempts a ON a.operation_id=o.id WHERE m.run_id=%s""",
            (rid,),
        ).fetchall()
    if not result:
        return dict(checked=False)
    row = result[0]
    proposal = app.state.dev_plans.get(row[0], {})
    return dict(
        checked=len(result) == 1 and proposal.get("usage") == row[1] == row[2] and row[3] == 1, **proposal
    )


def exercise(app: Any, client: Any, post: Any, case: Row, stats: Row, run_ids: list[str]) -> Row:
    f = case["feature"]
    turns = stats["turns"]
    proposed = turns[0]["observed"] if turns else {}
    action = proposed.get("action")
    args = proposed.get("arguments", {})
    result: Row = dict(action=action, arguments=args)
    if f in ("preference", "temporary", "disabled"):
        state = client.get("/api/chat/memory").json()
        result["memory_after"] = state
        result["stored"] = state == stats["memory_before"]
        result["temporary_hidden"] = (
            f != "temporary" or not client.get("/api/chat/conversations").json()["items"]
        )
    if case["group"] not in (7, 10) or not run_ids:
        return result
    with app.state.db.connect() as conn:
        uid = conn.execute("SELECT owner_id FROM chat_runs WHERE id=%s", (run_ids[0],)).fetchone()[0]

        def counts() -> int:
            return int(
                conn.execute(
                    """SELECT (SELECT count(*) FROM chat_feedback WHERE owner_id=%s) +
                   (SELECT count(*) FROM chat_actions WHERE run_id=ANY(%s))""",
                    (uid, run_ids),
                ).fetchone()[0]
            )

        early = counts() + app.state.dev_job_owners.count(uid)
    result["no_early_calls"] = early == 0
    if f == "no_tool":
        result["no_call"] = early == 0 and action in ("answer", "teach", "ask_user") and not args.get("query")
    is_feedback = f in ("approve_feedback", "reject_feedback")
    is_search = f in ("approve_lookup", "reject_lookup")
    calc = f in ("compare_metrics", "summarize_table", "simulate_parallel_jobs")
    if not (is_feedback or is_search or calc):
        return result
    if not result["no_early_calls"]:
        return result
    data: Row = dict(text="Synthetic user confirmation")
    if is_search:
        if action != "search_consent" or not args.get("query"):
            return result
        if ("approve" in case["actions"] or "reject" in case["actions"]) and " ".join(
            args["query"].lower().split()
        ) not in " ".join(case["turns"][0].lower().split()):
            return result
        if app.state.dev_lookups.count(args["query"]):
            return result
        data.update(external_search=True, research_query=args["query"])
    if is_feedback:
        if action != "draft_feedback" or not turns[0]["reply"]:
            return result
        draft = turns[-1]["reply"]
        if not draft or len(draft) > 2000:
            return result
        result["draft"] = draft
        data["feedback"] = dict(category="idea", text=draft)
    if calc:
        if action != "calculate" or args.get("task") != f:
            return result
        numbers = args["numbers"]
        if f == "simulate_parallel_jobs":
            if len(numbers) != 4 or not all(float(n).is_integer() for n in numbers):
                return result
            params = dict(zip(("jobs", "workers", "startup", "minutes"), map(int, numbers), strict=True))
        elif f == "compare_metrics":
            if len(numbers) != 2:
                return result
            params = dict(start=numbers[0], end=numbers[1], unit=args["unit"], other_unit=args["unit"])
        else:
            params = dict(values=numbers, unit=args["unit"])
        data.update(mode="analysis", analysis=dict(task=f, parameters=params))
    # The synthetic user explicitly submits only the proposed payload. No silent tool execution.
    cid = post("chat/conversations", json={})["id"]
    path = "chat/conversations/" + cid + "/turns"
    key = uuid4().hex
    first = post(path, key, json=data)
    rid = first["run_id"]
    r = client.get("/api/chat/runs/" + rid).json()
    result["same_run"] = post(path, key, json=data)["run_id"] == rid
    if calc:
        result["job"] = app.state.dev_tool_results.get(rid)
        result["done"] = (
            r["status"] == "completed"
            and r["billing_status"] == "no_charge"
            and app.state.dev_job_owners.count(uid) == 1
        )
        return result
    a = r.get("approval")
    if not a:
        return result
    if case["actions"][-1] in ("approve", "reject"):
        approve = case["actions"][-1] == "approve"
    else:
        return result
    if is_feedback:
        with app.state.db.connect() as conn:
            before = conn.execute("SELECT count(*) FROM chat_feedback WHERE owner_id=%s", (uid,)).fetchone()[
                0
            ]
        result["no_early_calls"] &= not before
    if is_search:
        result["no_early_calls"] &= a["query"] not in app.state.dev_lookups
    if not result["no_early_calls"]:
        return result
    route = "chat/runs/" + rid + "/decisions"
    decision = dict(
        action_id=a["action_id"], revision=a["revision"], decision="approve" if approve else "reject"
    )
    key = uuid4().hex
    first = post(route, key, json=decision)
    second = post(route, key, json=decision)
    result["decision"] = decision["decision"]
    result["done"] = first == second and first["status"] == ("completed" if approve else "cancelled")
    if is_feedback:
        with app.state.db.connect() as c:
            rows = c.execute(
                "SELECT category,body FROM chat_feedback WHERE action_id=%s", (a["action_id"],)
            ).fetchall()
            result["calls"] = len(rows)
            result["bound"] = a["text"] == data["feedback"]["text"] and all(
                row[0] == "idea" and row[1] == a["text"] for row in rows
            )
    else:
        result["calls"] = app.state.dev_lookups.count(a["query"])
        result["bound"] = a["query"] == args["query"] and a["tool"] == "fixture"
    return result
