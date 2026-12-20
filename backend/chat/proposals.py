"""Expose inert, typed proposals. Only an explicit user turn can consume one."""

from typing import Any

from .research import keywords
from .schemas import Turn
from .store import Row, fail, one


def proposal(data: Row, blocks: list[Row], now: int) -> Row | None:
    if data.get("route") == "clarify":
        return None
    kind = data.get("next_action")
    args = data.get("arguments")
    if not isinstance(args, dict) or not blocks or any(b["kind"] != "text" for b in blocks):
        return None
    try:
        if kind == "search_consent":
            query = keywords(args["query"])
            if not any(query in b["text"] for b in blocks):
                return None
            return dict(kind=kind, research_query=query, expires_at=now + 600)
        if kind == "draft_feedback":
            body = "\n\n".join(b["text"] for b in blocks)
            if not 1 <= len(body) <= 2000 or not body.strip():
                return None
            return dict(kind=kind, feedback=dict(category="other", text=body), expires_at=now + 600)
        if kind != "calculate" or args.get("query"):
            return None
        task = args["task"]
        nums = args["numbers"]
        if not isinstance(nums, list) or not all(type(x) in (float, int) for x in nums):
            return None
        if task == "compare_metrics" and len(nums) == 2:
            params = dict(start=nums[0], end=nums[1], unit=args["unit"], other_unit=args["unit"])
        elif task == "summarize_table":
            params = dict(values=nums, unit=args["unit"])
        elif task == "simulate_parallel_jobs" and len(nums) == 4 and all(float(n).is_integer() for n in nums):
            if args["unit"].casefold() not in ("min", "minute", "minutes", "phút", "phut"):
                return None
            params = dict(zip(("jobs", "workers", "startup", "minutes"), map(int, nums), strict=True))
        else:
            return None
        turn = Turn.model_validate(
            dict(mode="analysis", text="preview", analysis=dict(task=task, parameters=params))
        )
        assert turn.analysis is not None
        return dict(kind=kind, analysis=turn.analysis.model_dump(), expires_at=now + 600)
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return None


def validate_bound(c: Any, uid: str, cid: str, t: Turn, now: int) -> None:
    if t.proposal_revision is None:
        return
    item = one(
        c,
        """SELECT m.revision,r.coverage->'proposal' AS proposal
            FROM chat_messages m JOIN chat_runs r ON r.id=m.run_id
            WHERE m.id=%s AND m.conversation_id=%s AND m.role='assistant' AND r.owner_id=%s
            AND r.state='completed' AND r.scope->>'type'='none'""",
        (t.parent_message_id, cid, uid),
    )
    prop = item["proposal"]
    if item["revision"] != t.proposal_revision or not prop:
        raise fail("REVISION_CONFLICT", 409)
    if prop["expires_at"] <= now:
        raise fail("PROPOSAL_EXPIRED", 409)
    if t.analysis:
        wanted: Row = dict(kind="calculate", analysis=t.analysis.model_dump())
    elif t.external_search:
        wanted = dict(kind="search_consent", research_query=t.research_query)
    elif t.feedback:
        wanted = dict(kind="draft_feedback", feedback=t.feedback.model_dump())
    else:
        raise fail("INVALID_PROPOSAL", 422)
    if {**wanted, "expires_at": prop["expires_at"]} != prop:
        raise fail("PROPOSAL_CHANGED", 409)
