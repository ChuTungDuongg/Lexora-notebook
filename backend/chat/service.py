"""Durable chat admission, bounded metered dispatch and a separate approval graph."""

import json
import math
import re
import time
from typing import Any, TypedDict

import psycopg
from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from backend.ai.repository import LedgerError
from backend.ai.responses import Outcome
from backend.qa.evidence import digest
from backend.vision.service import budget

from . import agentic, composition, delivery
from .content import (
    PROMPT_VERSION,
    STRUCTURED_OUTPUT,
    ChatProvider,
    calculation,
    image_payload,
    payload,
    plain,
    verify,
    wants_source_process,
)
from .context import build, catalog, reading_task, remember_units, retrieval_continuity, retrieve
from .overview import sections
from .practice import aligned, practice_request
from .proposals import proposal, validate_bound
from .review import aggregate, prepare, reserve_step
from .schemas import LIMITS, RESEARCH_LIMIT, Turn
from .store import ACTIVE, Row, check_sources, claim, complete, conversation, event, fail, new, one

GRAPH = "chat-1"


class State(TypedDict, total=False):
    run_id: str
    route: str
    action_id: str
    decision: str
    phase: str


def live(c: Any, ctx: Any, now: int) -> None:
    if not c.execute(
        """SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=%s AND s.id=%s
        AND s.expires_at>%s AND s.revoked_at IS NULL AND s.permission_version=u.permission_version
        AND u.status='active' AND u.role='user'""",
        (ctx.user.id, ctx.session.id, now),
    ).fetchone():
        raise fail("ACCESS_REVOKED", 403)


def title(text: str) -> str:
    if re.search(r"(?i)https?://|@|\d{6}|password|token\s*[=:]|mật khẩu|api.?key|sk-", text):
        return ""
    words = text.split()
    return " ".join(words[:8])[:80] if len(words) > 2 else ""


def run_row(c: Any, ctx: Any, rid: str, now: int, lock: bool = False) -> Row:
    r = one(
        c,
        "SELECT * FROM chat_runs WHERE id=%s AND owner_id=%s" + (" FOR UPDATE" if lock else ""),
        (rid, ctx.user.id),
    )
    conversation(c, ctx, r["conversation_id"], now)
    return r


def stop(c: Any, gateway: Any, r: Row) -> None:
    if r["state"] not in ACTIVE:
        return
    op_id = r["operation_id"]
    if r["options"].get("analysis"):
        c.execute("DELETE FROM chat_jobs WHERE id=%s AND owner_id=%s", (r["id"], r["owner_id"]))
    now = gateway.now()
    if op_id:
        op = gateway.repo._operation(c, r["owner_id"], op_id)
        if op["status"] == "held":
            gateway.repo._release(c, op, "cancelled_before_dispatch", False, now)
        elif op["status"] in ("dispatched", "unknown"):
            c.execute("UPDATE ai_operations SET cancel_requested_at=%s WHERE id=%s", (now, op_id))
    complete(c, r, now, "cancelled")


class Chat:
    def __init__(self, gateway: Any, search: Any) -> None:
        self.gateway, self.search = gateway, search
        self.repo, self.db, self.settings, self.now = gateway.repo, gateway.db, gateway.settings, gateway.now
        self.provider = ChatProvider(self.db, self.settings)

    def budget(self, c: Any, extra: int) -> None:
        budget(c, self.settings.ai_online_budget_tokens, extra)
        committed = c.execute("""SELECT coalesce(sum(CASE WHEN status IN ('settled','released')
            THEN provider_reported_tokens ELSE greatest(estimated_tokens,provider_reported_tokens) END),0)
            FROM ai_operations WHERE is_simulated=0 AND operation_type='chat'""").fetchone()[0]
        if (
            committed + extra > self.settings.chat_online_budget_tokens
            or self.settings.chat_online_budget_tokens <= 0
        ):
            raise fail("CHAT_BUDGET_EXCEEDED", 429)

    def features(self) -> Row:
        from .sandbox import available

        sandbox = self.settings.chat_sandbox and available(self.db)
        images = sandbox and (
            self.settings.ai_provider_mode == "mock"
            or (
                self.settings.chat_image_verified
                and 1 <= self.settings.vision_patch_multiplier <= 10
                and self.settings.chat_online_budget_tokens > 0
            )
        )
        return dict(
            memory=True,
            attachments=images,
            external_search=self.settings.chat_research in ("crossref", "fixture"),
            feedback=True,
            interactive=True,
            quick_check_choices=self.settings.chat_reader_rc2 and self.settings.chat_grounded_composition,
            knowledge_scope=self.settings.chat_reader_rc2 and self.settings.chat_grounded_composition,
            agentic_rag=self.settings.chat_agentic_rag and self.settings.chat_reader_rc2
            and self.settings.chat_grounded_composition,
            evidence=True,
            analysis=sandbox,
            temporary=True,
            multi_agent=self.settings.chat_multi_agent,
            read_link=False,
        )

    def accept(self, ctx: Any, cid: str, key: str, t: Turn) -> tuple[str, bytes | None]:
        now = self.now()
        uid = ctx.user.id
        mock = self.settings.ai_provider_mode == "mock"
        values = t.model_dump()
        if t.proposal_revision is None:
            values.pop("proposal_revision")
        if not t.confirm_images:
            values.pop("confirm_images")
        if not t.analysis:
            values.pop("analysis")  # Keep fingerprints of v1.1 requests stable.
        if t.knowledge_scope == "auto":
            values.pop("knowledge_scope")
        path = "turn:" + cid
        with self.db.connect() as c:
            conversation(c, ctx, cid, now)
            existing = c.execute(
                "SELECT resource,fingerprint FROM chat_requests WHERE owner_id=%s AND key=%s", (uid, key)
            ).fetchone()
            if existing:
                if existing[1] != digest([path, values]):
                    raise fail("IDEMPOTENCY_CONFLICT", 409)
                return existing[0], None
        if not mock and not t.analysis and self.settings.chat_online_budget_tokens <= 0:
            raise fail("CHAT_BUDGET_EXCEEDED", 429)
        if t.reasoning is not None:
            raise fail("REASONING_UNSUPPORTED", 422)
        if t.model != "lexora_ai":
            raise fail("MODEL_NOT_ALLOWED", 403)
        if (t.external_search and not self.features()["external_search"]) or (
            t.mode == "multi_agent" and not self.settings.chat_multi_agent
        ):
            raise fail("TOOL_UNAVAILABLE", 503)
        if t.analysis and not self.features()["analysis"]:
            raise fail("SANDBOX_UNAVAILABLE", 503)
        if t.attachment_ids and not self.features()["attachments"]:
            raise fail("IMAGE_UNAVAILABLE", 503)
        if t.attachment_ids and not mock and not t.confirm_images:
            raise fail("IMAGE_CONFIRMATION_REQUIRED", 409)
        if t.knowledge_scope != "auto" and not self.features()["knowledge_scope"]:
            raise fail("KNOWLEDGE_SCOPE_UNAVAILABLE", 422)
        if t.knowledge_scope == "research" and not t.external_search:
            raise fail("RESEARCH_QUERY_REQUIRED", 422)
        process = wants_source_process(t.text, t.visual)
        rc2 = self.settings.chat_reader_rc2 and t.visual in (None, "process", "pyramid")
        compose = (
            self.settings.chat_grounded_composition
            and not mock
            and t.scope.type in ("document", "document_versions", "page", "selection")
            and t.mode == "standard"
            and not (t.attachment_ids or t.feedback or t.analysis or t.external_search)
            and (rc2 or not t.visual and practice_request(t.text) is None and not process)
        )
        if t.knowledge_scope == "documents" and not compose:
            raise fail("DOCUMENT_SCOPE_REQUIRED", 422)
        rc3 = compose and rc2 and self.settings.chat_agentic_rag
        continuity = None
        if compose and rc2 and not rc3 and t.parent_message_id:
            with self.db.connect() as c:
                conv = conversation(c, ctx, cid, now)
                if conv["last_message_id"] == t.parent_message_id and not conv["active_run_id"]:
                    continuity = retrieval_continuity(c, self.search, ctx, cid, t)
        if rc3:
            versions, coverage = catalog(self.search, ctx, t.scope)
            units = retrieve(self.search, ctx, t, rc2=True)[0] if t.scope.selection else []
            coverage.update(
                agent=dict(versions=versions, catalog=agentic.describe(self.search, ctx, t.scope, versions),
                           output=6000),
                reading_task=dict(summary=None, teaching=None),
            )
        else:
            units, coverage = retrieve(
                self.search, ctx, t,
                read_small_page=compose or process and self.settings.chat_grounded_composition,
                read_small_document=compose, rc2=compose and rc2, continuity=continuity,
            )
        if compose:
            coverage["grounded_composition"] = True
            if rc2:
                coverage["reader_rc2"] = True
        with self.db.transaction() as c:
            rid, old = claim(c, ctx, key, path, values, now)
            if old:
                return rid, None
            conv = conversation(c, ctx, cid, now, True)
            if conv["active_run_id"]:
                raise fail("RUN_ACTIVE", 409)
            if conv["last_message_id"] != t.parent_message_id or conv["archived"]:
                raise fail("REVISION_CONFLICT", 409)
            validate_bound(c, uid, cid, t, now)
            if conv["temporary"] and t.feedback:
                raise fail("TEMPORARY_CHAT", 409)
            if t.attachment_ids:
                files = c.execute(
                    """UPDATE chat_attachments SET conversation_id=%s WHERE id=ANY(%s) AND owner_id=%s
                    AND (conversation_id=%s OR (conversation_id IS NULL AND created_at>%s)) RETURNING size""",
                    (cid, t.attachment_ids, uid, cid, now - 3600),
                ).fetchall()
                if len(files) != len(t.attachment_ids):
                    raise fail()
                if sum(row[0] for row in files) > LIMITS["total_bytes"]:
                    raise fail("IMAGE_TOO_LARGE", 413)
            model = "local-calculator" if t.analysis else self.provider.model(t.model, c)
            options = t.model_dump(exclude={"text", "scope", "feedback"})
            c.execute(
                """INSERT INTO chat_runs(id,owner_id,conversation_id,thread_id,model,simulated,state,scope,options,created_at,coverage,graph_version)
                VALUES(%s,%s,%s,%s,%s,%s,'pending',%s,%s,%s,%s,%s)""",
                (
                    rid,
                    uid,
                    cid,
                    new(),
                    model,
                    mock,
                    Jsonb(t.scope.model_dump(exclude_unset=True) or {"type": "none"}),
                    Jsonb(options),
                    now,
                    Jsonb(coverage),
                    GRAPH,
                ),
            )
            mid = new()
            text = t.text or ("Góp ý" if t.feedback else "")
            c.execute(
                """INSERT INTO chat_messages(id,conversation_id,run_id,parent_message_id,role,body,blocks,created_at)
                VALUES(%s,%s,%s,%s,'user',%s,%s,%s)""",
                (mid, cid, rid, t.parent_message_id, text, Jsonb([plain(text)]), now),
            )
            c.execute(
                """UPDATE chat_conversations SET updated_at=%s,revision=revision+1,last_message_id=%s,
                expires_at=CASE WHEN temporary THEN %s ELSE NULL END WHERE id=%s""",
                (now, mid, now + 3600, cid),
            )
            name = title(t.text)
            if name and not conv["temporary"] and conv["title_source"] == "pending" and not t.feedback:
                c.execute(
                    """UPDATE chat_conversations SET title=%s,title_source='fallback',title_version=title_version+1,
                    first_question_id=%s WHERE id=%s AND title_source='pending'""",
                    (name, mid, cid),
                )
            r = run_row(c, ctx, rid, now)
            event(c, rid, "run.started", "conversation.updated")
            if t.analysis:
                return rid, b""
            if t.external_search:
                c.execute(
                    """INSERT INTO chat_actions(id,run_id,kind,payload,expires_at) VALUES(%s,%s,'research',%s,%s)""",
                    (
                        new(),
                        rid,
                        Jsonb(dict(query=t.research_query, tool=self.settings.chat_research)),
                        now + 600,
                    ),
                )
                return rid, b""
            if t.feedback:
                c.execute(
                    """INSERT INTO chat_actions(id,run_id,kind,payload,expires_at) VALUES(%s,%s,'feedback',%s,%s)""",
                    (new(), rid, Jsonb(t.feedback.model_dump()), now + 600),
                )
                return rid, b""
            remember_units(c, self.search, ctx, r, units)
            data, revision = build(c, self.search, ctx, r, self.settings.chat_memory_limit)
            if data.get("summary_sections"):
                summary_context = [
                    sorted(
                        {(data["locations"][key]["document"], data["locations"][key]["page"]) for key in keys}
                    )
                    for keys in data["summary_sections"]
                ]
                c.execute(
                    "UPDATE chat_runs SET coverage=coverage||%s WHERE id=%s",
                    (Jsonb({"summary_context": summary_context}), rid),
                )
            if data["scoped"] and not data["sources"] and not (rc3 or compose and rc2 and t.knowledge_scope == "auto"):
                complete(
                    c,
                    r,
                    now,
                    "insufficient_evidence",
                    [plain("Chưa đủ căn cứ trong phạm vi đã chọn.")],
                    "NO_EVIDENCE",
                )
                return rid, None
            if data["sources"]:
                event(c, rid, "sources.ready")
            if compose and rc2:
                c.execute(
                    "UPDATE chat_runs SET coverage=coverage||%s WHERE id=%s",
                    (Jsonb({"response_diagnostics": {"sent_source_ids": list(data["sources"])}}), rid),
                )
            multi = t.mode == "multi_agent"
            if compose:
                if rc2:
                    data["scope"] = t.scope.type
                    data["knowledge_scope"] = t.knowledge_scope
                if rc3:
                    body = agentic.request(model, data, coverage["agent"]["output"], t.scope.type, coverage["agent"])
                else:
                    practice = practice_request(t.text) if rc2 else None
                    output = STRUCTURED_OUTPUT
                    if practice and practice[1] > 1:
                        output = min(9600, output + 900 * practice[1])
                    body = composition.request(model, data, output, rc2=rc2)
            else:
                body = prepare(model, data) if multi else payload(model, data)
            if len(body) > 64000:
                raise fail("CONTEXT_LIMIT", 422)
            # Reserve the exact server-selected ceiling, including larger structured replies.
            output_limit = json.loads(body)["max_output_tokens"]
            reserve = max(self.settings.ai_default_qa_hold, len(body) + output_limit + 256)
            if t.attachment_ids and not mock:
                ordered = [
                    one(
                        c,
                        "SELECT data,width,height FROM chat_attachments WHERE id=%s AND owner_id=%s AND conversation_id=%s",
                        (aid, uid, cid),
                    )
                    for aid in t.attachment_ids
                ]
                reserve += 512 + sum(
                    max(
                        1024,
                        math.ceil(
                            math.ceil(f["width"] / 32)
                            * math.ceil(f["height"] / 32)
                            * self.settings.vision_patch_multiplier
                        ),
                    )
                    for f in ordered
                )
                if reserve > LIMITS["image_turn_tokens"]:
                    raise fail("CONTEXT_LIMIT", 422)
                body = image_payload(body, [bytes(f["data"]) for f in ordered])
            if multi and reserve > RESEARCH_LIMIT // 3:
                raise fail("CONTEXT_LIMIT", 422)
            if not mock:
                self.budget(c, reserve)
            op, reused = self.repo.reserve_operation(
                ctx.user,
                idempotency_key=key,
                operation_type="chat",
                request_fingerprint=digest([path, values]),
                model_id=t.model,
                document_id=None,
                document_version_id=None,
                scope=t.scope.type,
                estimated_tokens=reserve,
                now=now,
                conn=c,
            )
            if reused:
                raise fail("IDEMPOTENCY_CONFLICT", 409)
            c.execute("UPDATE ai_operations SET is_simulated=%s WHERE id=%s", (int(mock), op["id"]))
            prompt_version = "reader-rc3" if rc3 else "reader-rc2.1.1" if compose and rc2 else PROMPT_VERSION
            c.execute(
                "INSERT INTO chat_meter(operation_id,model,prompt_version,run_id) VALUES(%s,%s,%s,%s)",
                (op["id"], model, "review-1" if multi else prompt_version, rid),
            )
            c.execute(
                "UPDATE chat_runs SET operation_id=%s,memory_revision=%s WHERE id=%s",
                (op["id"], revision, rid),
            )
            return rid, body

    def read(self, ctx: Any, rid: str) -> Row:
        with self.db.connect() as c:
            r = run_row(c, ctx, rid, self.now())
            check_sources(c, self.search, ctx, rid)
            msg = one(
                c, "SELECT id FROM chat_messages WHERE run_id=%s ORDER BY position DESC LIMIT 1", (rid,)
            )
            op = (
                one(
                    c,
                    "SELECT * FROM ai_operations WHERE owner_id=%s AND id=%s",
                    (ctx.user.id, r["operation_id"]),
                )
                if r["operation_id"]
                else {}
            )
            approval = None
            phase = r["coverage"].get("agent")
            clarification = phase.get("clarification") if phase and r["state"] == "awaiting_approval" else None
            if r["state"] == "awaiting_approval" and phase is None:
                a = one(c, "SELECT * FROM chat_actions WHERE run_id=%s", (rid,))
                approval = dict(
                    action_id=a["id"],
                    revision=a["revision"],
                    expires_at=a["expires_at"],
                    kind=a["kind"],
                    **a["payload"],
                )
            billing = op.get("status", "no_charge")
            pending = billing in ("held", "dispatched", "unknown")
            hold = op.get("held_total_tokens", 0)
            return dict(
                run_id=rid,
                conversation_id=r["conversation_id"],
                message_id=msg["id"],
                version=1,
                status=r["state"],
                billing_status=billing,
                reason=r["reason"],
                is_simulated=r["simulated"],
                coverage={k: v for k, v in r["coverage"].items() if k not in ("response_diagnostics", "agent")},
                operation_id=r["operation_id"],
                approval=approval,
                **({"clarification": clarification} if clarification else {}),
                usage=aggregate(c, rid, ctx.user.id)
                if phase is not None or r["options"].get("mode") == "multi_agent"
                else dict(
                    held_tokens=hold if pending else 0,
                    reserved_tokens=hold,
                    provider_tokens=None if pending else op.get("provider_reported_tokens", 0),
                    plan_charged_tokens=None if pending else op.get("plan_charged_tokens", 0),
                    released_tokens=None if pending else op.get("released_tokens", 0),
                ),
            )

    def validate(self, c: Any, ctx: Any, rid: str) -> Row:
        live(c, ctx, self.now())
        r = run_row(c, ctx, rid, self.now(), True)
        if r["state"] not in ACTIVE:
            raise fail("RUN_CLOSED", 409)
        check_sources(c, self.search, ctx, rid)
        if r["operation_id"]:
            pref = c.execute(
                "SELECT revision FROM chat_preferences WHERE owner_id=%s", (ctx.user.id,)
            ).fetchone()
            if (pref[0] if pref else 0) != r["memory_revision"]:
                raise fail("PREFERENCES_CHANGED", 409)
            if (
                r["options"].get("attachment_ids")
                and not r["simulated"]
                and (
                    not r["options"].get("confirm_images")
                    or not self.settings.chat_image_verified
                    or not 1 <= self.settings.vision_patch_multiplier <= 10
                )
            ):
                raise fail("IMAGE_UNAVAILABLE", 503)
            if self.provider.model("lexora_ai", c) != r["model"]:
                raise fail("MODEL_CHANGED", 409)
            if not r["simulated"]:
                self.budget(c, 0)
        return r

    def execute(self, ctx: Any, rid: str, body: bytes, decision: str | None = None) -> None:
        from langgraph.checkpoint.postgres import PostgresSaver
        from langgraph.graph import END, START, StateGraph
        from langgraph.types import Command, interrupt

        approved: list[str] = []

        def stage(n: int) -> Any:
            def run(state: State) -> State:
                nonlocal approved
                original = json.loads(body)
                data = json.loads(original["input"])
                request = body if n == 1 else prepare(original["model"], data, n, approved)
                allowed = set(data["sources"]) if n == 1 else set(approved)
                if n > 1:
                    reserve_step(self, ctx, rid, n, request)
                approved = self.dispatch(ctx, rid, request, n, allowed)
                return {"phase": "next" if approved and n < 3 else "done"}

            return run

        def approve(state: State) -> State:
            result = interrupt(state["action_id"])
            return {"decision": result}

        def research(state: State) -> State:
            import asyncio

            from .research import search

            with self.db.transaction() as c:
                r = self.validate(c, ctx, rid)
                a = one(
                    c,
                    "SELECT * FROM chat_actions WHERE id=%s AND run_id=%s AND kind='research' FOR UPDATE",
                    (state["action_id"], rid),
                )
                if a["decision"] != "approve" or state["decision"] != "approve":
                    complete(c, r, self.now(), "cancelled", reason="REJECTED")
                    return {"phase": "done"}
                mode = a["payload"]["tool"]
                if a["expires_at"] <= self.now() or mode != self.settings.chat_research:
                    raise fail("APPROVAL_EXPIRED", 409)
                if not c.execute(
                    "UPDATE chat_actions SET decision='dispatched' WHERE id=%s AND decision='approve' RETURNING id",
                    (a["id"],),
                ).fetchone():
                    raise fail("APPROVAL_CLOSED", 409)
                event(c, rid, "research.started")
            papers = asyncio.run(search(a["payload"]["query"], mode))
            with self.db.transaction() as c:
                r = self.validate(c, ctx, rid)
                label = "Mô phỏng MCP" if mode == "fixture" else "Crossref"
                blocks = [
                    plain(
                        label + " · Chỉ có thông tin thư mục, chưa kiểm chứng nội dung bài."
                        if papers
                        else label + " · Không tìm thấy kết quả."
                    )
                ]
                blocks.extend(plain(p.title + " · DOI " + p.doi, i) for i, p in enumerate(papers, 2))
                event(c, rid, "research.completed")
                complete(c, r, self.now(), "completed", blocks)
            return {"phase": "done"}

        def ticket(state: State) -> State:
            with self.db.transaction() as c:
                r = self.validate(c, ctx, rid)
                a = one(
                    c,
                    "SELECT * FROM chat_actions WHERE id=%s AND run_id=%s FOR UPDATE",
                    (state["action_id"], rid),
                )
                if a["expires_at"] <= self.now() or a["decision"] != state["decision"]:
                    raise fail("APPROVAL_EXPIRED", 409)
                if state["decision"] == "approve":
                    ticket_id = one(
                        c,
                        """INSERT INTO chat_feedback(id,owner_id,action_id,category,body,created_at)
                        VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(action_id) DO UPDATE SET action_id=EXCLUDED.action_id RETURNING id""",
                        (
                            new(),
                            ctx.user.id,
                            a["id"],
                            a["payload"]["category"],
                            a["payload"]["text"],
                            self.now(),
                        ),
                    )["id"]
                    event(c, rid, "feedback.submitted")
                    complete(
                        c, r, self.now(), "completed", [plain("Đã gửi góp ý. Mã " + ticket_id + " · Đang mở")]
                    )
                else:
                    complete(c, r, self.now(), "cancelled", reason="REJECTED")
            return {"phase": "done"}

        def analyze(state: State) -> State:
            self.analyze(ctx, rid)
            return {"phase": "done"}

        def dispatch(state: State) -> State:
            requested = json.loads(body)
            shape = requested.get("text", {}).get("format", {}).get("name")
            properties = requested.get("text", {}).get("format", {}).get("schema", {}).get("properties", {})
            sent = (
                set(json.loads(requested["input"])["sources"])
                if shape == "grounded_composition" or "practice_items" in properties
                else None
            )
            self.dispatch(ctx, rid, body, allowed=sent)
            return {"phase": "done"}

        try:
            with self.db.transaction() as c:
                r = self.validate(c, ctx, rid)
                action = c.execute("SELECT id,kind FROM chat_actions WHERE run_id=%s", (rid,)).fetchone()
                thread = r["thread_id"]
            if "agent" in r["coverage"]:
                agentic.execute(self, ctx, rid, body, thread, decision == "clarification")
                return
            g = StateGraph(State)
            review = StateGraph(State)
            review.add_node("find_evidence", stage(1))
            review.add_node("critique", stage(2))
            review.add_node("synthesize", stage(3))
            review.add_edge(START, "find_evidence")
            for src, dest in (("find_evidence", "critique"), ("critique", "synthesize")):
                review.add_conditional_edges(src, lambda s: s["phase"], {"next": dest, "done": END})
            review.add_edge("synthesize", END)
            g.add_node("review", review.compile())
            g.add_edge("review", END)
            g.add_node("approve", approve)
            g.add_node("submit", ticket)
            g.add_node("dispatch", dispatch)
            g.add_node("analysis", analyze)
            g.add_edge("analysis", END)
            g.add_conditional_edges(
                START,
                lambda state: state["route"],
                {"approval": "approve", "answer": "dispatch", "analysis": "analysis", "review": "review"},
            )
            g.add_node("research", research)
            g.add_edge("approve", "research" if action and action[1] == "research" else "submit")
            g.add_edge("research", END)
            g.add_edge("dispatch", END)
            g.add_edge("submit", END)
            with PostgresSaver.from_conn_string(self.db.database_url) as saver:
                graph = g.compile(checkpointer=saver)
                start: State | Command[Any] = (
                    Command(resume=decision)
                    if decision
                    else State(
                        run_id=rid,
                        route="approval"
                        if action
                        else "analysis"
                        if r["options"].get("analysis")
                        else "review"
                        if r["options"]["mode"] == "multi_agent"
                        else "answer",
                        action_id=action[0] if action else "",
                    )
                )
                from langsmith import tracing_context

                with tracing_context(enabled=False):
                    graph.invoke(start, {"configurable": {"thread_id": thread}}, durability="sync")
            if action and not decision:
                with self.db.transaction() as c:
                    if c.execute(
                        "UPDATE chat_runs SET state='awaiting_approval' WHERE id=%s AND state='pending' RETURNING id",
                        (rid,),
                    ).fetchone():
                        event(c, rid, "approval.required")
        except Exception as exc:
            code = (
                exc.detail.get("code", "CHAT_ERROR")
                if isinstance(exc, HTTPException) and isinstance(exc.detail, dict)
                else "CHAT_ERROR"
            )
            self.abort(rid, exc.code if isinstance(exc, LedgerError) else code)

    def abort(self, rid: str, code: str) -> None:
        with self.db.transaction() as c:
            row = c.execute("SELECT * FROM chat_runs WHERE id=%s FOR UPDATE", (rid,)).fetchone()
            if not row or row["state"] not in ACTIVE:
                return
            if row["operation_id"]:
                op = self.repo._operation(c, row["owner_id"], row["operation_id"])
                if op["status"] == "held":
                    self.repo._release(c, op, "chat_not_sent", False, self.now())
                elif op["status"] == "dispatched":
                    unknown(c, op["id"], self.now())
            complete(c, dict(row), self.now(), "failed", reason=code)

    def preserve_verified(self, c: Any, row: Row, reason: str) -> None:
        """Finish a repair that failed admission or produced no usable response."""
        phase = dict(row["coverage"]["agent"])
        repair = phase.pop("repair")
        phase.pop("action", None)
        agentic.set_phase(c, row["id"], phase)
        blocks = repair["blocks"]
        diagnostics = dict(row["coverage"].get("response_diagnostics", {}),
                           task_outcome="partial", repair_outcome=reason,
                           delivered_kinds=[block["kind"] for block in blocks])
        c.execute("UPDATE chat_runs SET coverage=coverage||%s WHERE id=%s",
                  (Jsonb({"response_diagnostics": diagnostics}), row["id"]))
        complete(c, dict(row), self.now(), "completed", blocks)

    def analyze(self, ctx: Any, rid: str) -> None:
        from .sandbox import wait_for_job

        with self.db.transaction() as c:
            r = self.validate(c, ctx, rid)
            job = r["options"]["analysis"]
            task, params = job["task"], job["parameters"]
            if not self.settings.chat_sandbox or r["state"] != "pending":
                raise fail("SANDBOX_UNAVAILABLE", 503)
            c.execute("UPDATE chat_runs SET state='running' WHERE id=%s", (rid,))
            c.execute(
                """INSERT INTO chat_jobs(id,owner_id,task,input,state,created_at)
                       VALUES(%s,%s,%s,%s,'queued',%s)""",
                (rid, ctx.user.id, task, Jsonb(params), self.now()),
            )
            event(c, rid, "analysis.queued")
        try:
            result = wait_for_job(self.db, ctx.user.id, rid, task, params)
            blocks = calculation(task, params, result)
            with self.db.transaction() as c:
                r = self.validate(c, ctx, rid)
                c.execute(
                    """UPDATE chat_runs SET elapsed_ms=j.elapsed_ms FROM chat_jobs j
                    WHERE chat_runs.id=j.id AND j.id=%s AND j.owner_id=%s""",
                    (rid, ctx.user.id),
                )
                event(c, rid, "analysis.completed")
                complete(c, r, self.now(), "completed", blocks)
        finally:
            with self.db.transaction() as c:
                c.execute("DELETE FROM chat_jobs WHERE id=%s AND owner_id=%s", (rid, ctx.user.id))

    def dispatch(
        self, ctx: Any, rid: str, body: bytes, step: int = 0, allowed: set[str] | None = None,
        *, agent_step: int | None = None,
    ) -> list[str]:
        with self.db.transaction() as c:
            r = self.validate(c, ctx, rid)
            oid = r["operation_id"]
            attempt = self.repo.mark_dispatched(ctx.user.id, oid, self.now(), conn=c)["id"]
            c.execute("UPDATE chat_runs SET state='running' WHERE id=%s", (rid,))
            if agent_step is None:
                event(c, rid, f"review.step.{step}" if step else "progress")
        start = time.monotonic()
        try:
            with self.db.transaction() as c:
                self.validate(c, ctx, rid)
                if agent_step is not None:
                    event(c, rid, "agent.processing", step_id=agent_step)
        except (HTTPException, LedgerError):
            self.repo.release_operation(
                ctx.user.id,
                oid,
                reason="chat_not_sent",
                allow_from_dispatched_zero_usage=True,
                now=self.now(),
            )
            raise
        try:
            result = self.gateway.answer_question(self.provider, body, attempt)
        except Exception:
            result = Outcome(None, issue="PROVIDER_ERROR")
        elapsed = int((time.monotonic() - start) * 1000)
        output_limit = json.loads(body)["max_output_tokens"]
        try:
            return self.finish(ctx, rid, oid, attempt, result, elapsed, step, allowed, output_limit) or []
        except psycopg.Error:
            return self.finish(ctx, rid, oid, attempt, result, elapsed, step, allowed, output_limit) or []

    def finish(
        self,
        ctx: Any,
        rid: str,
        oid: str,
        attempt: str,
        result: Outcome,
        elapsed: int,
        step: int,
        allowed: set[str] | None,
        output_limit: int | None = None,
    ) -> list[str] | None:
        now = self.now()
        with self.db.transaction() as c:
            row = c.execute(
                "SELECT * FROM chat_runs WHERE id=%s AND operation_id=%s FOR UPDATE", (rid, oid)
            ).fetchone()
            op = self.repo._operation(c, ctx.user.id, oid)
            if op["operation_type"] != "chat" or op["attempts"][0]["id"] != attempt:
                raise fail()
            if op["status"] not in ("dispatched", "unknown"):
                return None
            diagnostics: Row = dict(row["coverage"].get("response_diagnostics", {})) if row else {}
            repair = (row["coverage"].get("agent") or {}).get("repair") if row else None

            def save_diagnostics() -> None:
                if diagnostics:
                    if output_limit is not None:
                        diagnostics["max_output_tokens"] = output_limit
                    c.execute(
                        "UPDATE chat_runs SET coverage=coverage||%s WHERE id=%s",
                        (Jsonb({"response_diagnostics": diagnostics}), rid),
                    )

            def preserve_repair(reason: str) -> bool:
                if not repair:
                    return False
                try:
                    live(c, ctx, now)
                    conversation(c, ctx, row["conversation_id"], now)
                    check_sources(c, self.search, ctx, rid)
                except HTTPException:
                    complete(c, dict(row), now, "failed", reason="SOURCE_CHANGED")
                else:
                    self.preserve_verified(c, row, reason)
                return True

            use = result.usage
            if not use:
                if result.rejected:
                    self.repo._release(c, op, "chat_rejected", True, now)
                else:
                    unknown(c, oid, now)
                if row:
                    diagnostics["category"] = result.issue or "PROVIDER_ERROR"
                    save_diagnostics()
                    reason = "PROVIDER_REJECTED" if result.rejected else "USAGE_UNKNOWN"
                    if row["state"] in ACTIVE and not preserve_repair(reason):
                        complete(c, dict(row), now, "failed", reason=reason)
                return None
            self.repo._record(
                c, op, attempt, "chat_" + attempt, use.input + use.output, False, 1, True, None, None, now
            )
            c.execute(
                "UPDATE ai_operations SET provider_input_tokens=%s,provider_output_tokens=%s WHERE id=%s",
                (use.input, use.output, oid),
            )
            c.execute(
                "UPDATE chat_meter SET cached_tokens=%s,image_tokens=%s,elapsed_ms=%s WHERE operation_id=%s",
                (use.cached, use.image, elapsed, oid),
            )
            if not row or row["state"] not in ACTIVE:
                return None
            if op["cancel_requested_at"]:
                complete(c, dict(row), now, "cancelled")
                return None
            if result.issue:
                diagnostics["category"] = result.issue
                save_diagnostics()
                reason = (
                    "OUTPUT_TRUNCATED"
                    if row["coverage"].get("reader_rc2") and result.issue == "OUTPUT_TRUNCATED"
                    else "INVALID_RESPONSE"
                )
                if not preserve_repair(reason):
                    complete(c, dict(row), now, "failed", reason=reason)
                return None
            try:
                live(c, ctx, now)
                conversation(c, ctx, row["conversation_id"], now)
                hits = check_sources(c, self.search, ctx, rid)
            except HTTPException:
                complete(c, dict(row), now, "failed", reason="SOURCE_CHANGED")
                return None
            if allowed is not None:
                hits = {k: h for k, h in hits.items() if k in allowed}
            if row["coverage"].get("grounded_composition"):
                reader_rc2 = bool(row["coverage"].get("reader_rc2"))
                question = (
                    one(c, "SELECT body FROM chat_messages WHERE run_id=%s AND role='user'", (rid,))["body"]
                    if reader_rc2 else ""
                )
                try:
                    output = result.output
                    phase = row["coverage"].get("agent")
                    verification_started = None
                    verified = {} if repair else diagnostics
                    if phase is not None:
                        step_number = one(c, "SELECT step FROM chat_meter WHERE operation_id=%s", (oid,))["step"]
                        diagnostics.setdefault("agent_sources", {})[str(step_number)] = sorted(hits)
                        actions = agentic.allowed_actions(row["scope"]["type"], phase, step_number)
                        action, output, phase = agentic.take_decision(output, actions, phase)
                        phase.setdefault("decisions", []).append(action)
                        agentic.set_phase(c, rid, phase)
                        if action != "answer":
                            save_diagnostics()
                            return None
                        verification_started = time.monotonic()
                        event(c, rid, "verification.started", step_id=step_number)
                    state, blocks = composition.validate_blocks(
                        output, hits, verified, rc2=reader_rc2,
                        requested_visual=row["options"].get("visual"), question=question,
                        knowledge_scope=("documents" if repair and repair["strict"]
                                         else row["options"].get("knowledge_scope", "auto")),
                        table_refs=phase is not None,
                        repair_targets=[delivery.Target.model_validate(item) for item in repair["targets"]]
                        if repair else None,
                    )
                    if verification_started is not None:
                        event(c, rid, "verification.completed", step_id=step_number,
                              duration_ms=int((time.monotonic() - verification_started) * 1000))
                except ValueError as exc:
                    diagnostics["category"] = (
                        "SCHEMA_VALIDATION_FAILED"
                        if isinstance(exc, ValidationError)
                        and not any(
                            item["type"] == "json_invalid"
                            for item in exc.errors(include_input=False, include_context=False)
                        )
                        else "STRUCTURED_OUTPUT_INVALID"
                    )
                    save_diagnostics()
                    if not preserve_repair("INVALID_RESPONSE"):
                        complete(c, dict(row), now, "failed", reason="INVALID_RESPONSE")
                else:
                    targets = verified.pop("repair_targets", [])
                    if phase and "clarification_answer" in phase:
                        record = phase["clarification_answer"]
                        recap = record["question"]
                        if record["value"]:
                            recap += "\n\nBạn chọn: " + record["value"]
                        if not repair:
                            blocks.insert(0, plain(recap, 0))
                    if repair:
                        additions = verified.get("delivery", [])
                        diagnostics["repair_delivery"] = additions
                        diagnostics["repair_rejections"] = {
                            k: v for k, v in verified.items() if "rejection" in k or k == "invalid_blocks"
                        }
                        if any(item["validated"] for item in additions):
                            blocks = delivery.combine(repair["blocks"], blocks)
                            unresolved = bool(
                                targets or repair["remaining"] or len(blocks) == len(repair["blocks"])
                            )
                            diagnostics["repair_outcome"] = "partial" if unresolved else "recovered"
                            diagnostics["task_outcome"] = "partial" if unresolved else "completed"
                            state = "completed"
                            phase.pop("repair")
                            phase.pop("action", None)
                            agentic.set_phase(c, rid, phase)
                        else:
                            save_diagnostics()
                            self.preserve_verified(c, row, "NO_VALIDATED_ADDITIONS")
                            return None
                    elif targets and phase is not None and state == "completed":
                        partial_quiz = any(block["kind"] == "quick_check" for block in blocks)
                        eligible = [target for target in targets if not (partial_quiz and target["format"] == "quiz")]
                        if eligible and step_number < agentic.MAX_CALLS:
                            phase.update(action="repair", repair=dict(
                                blocks=blocks, targets=eligible,
                                remaining=len(eligible) != len(targets),
                                strict=diagnostics.get("grounding_policy") == "strict",
                            ))
                            agentic.set_phase(c, rid, phase)
                            save_diagnostics()
                            return None
                    if row["coverage"].get("reader_rc2"):
                        diagnostics["delivered_kinds"] = [block["kind"] for block in blocks]
                    save_diagnostics()
                    complete(c, dict(row), now, state, blocks)
                return None
            scoped = row["scope"]["type"] != "none"
            question = (
                one(c, "SELECT body FROM chat_messages WHERE run_id=%s AND role='user'", (rid,))["body"]
                if scoped
                else ""
            )
            task = reading_task(row, question) if not step else {}
            teaching, summary = task.get("teaching"), task.get("summary")
            translations = (
                aligned(
                    c,
                    ctx.user.id,
                    hits,
                    whole_blocks=(
                        summary == "vi"
                        or teaching == "vi"
                        or practice_request(question) is not None
                    ),
                )
                if scoped and not step
                else {}
            )
            state, blocks = verify(
                result.output,
                hits,
                scoped,
                row["options"].get("visual"),
                question=question,
                allow_lesson=not step and not row["options"].get("attachment_ids"),
                translations=translations,
                summary=summary,
                summary_sections=sections(hits, row["coverage"].get("summary_boundaries", {}))
                if summary
                else None,
                teaching=teaching if not row["simulated"] else None,
                order=row["scope"].get("ids") if row["scope"]["type"] == "document_versions" else None,
                diagnostics=diagnostics,
            )
            save_diagnostics()
            if state != "failed" and not step:
                response = json.loads(result.output)
                suggestion = response.get("next_action")
                if suggestion:
                    metadata = dict(next_action=suggestion)
                    if not scoped and state == "completed":
                        offer = proposal(response, blocks, now)
                        if offer and not (
                            offer["kind"] == "draft_feedback"
                            and conversation(c, ctx, row["conversation_id"], now)["temporary"]
                        ):
                            metadata["proposal"] = offer
                    c.execute(
                        "UPDATE chat_runs SET coverage=coverage||%s WHERE id=%s",
                        (Jsonb(metadata), rid),
                    )
            if step in (1, 2) and state == "completed":
                event(c, rid, "usage.updated")
                selected = [key for block in blocks for key in block["citation_ids"]]
                if not selected:
                    complete(
                        c,
                        dict(row),
                        now,
                        "insufficient_evidence",
                        [plain("Chưa đủ căn cứ trong phạm vi đã chọn.")],
                    )
                return selected
            complete(c, dict(row), now, state, blocks, "INVALID_RESPONSE" if state == "failed" else None)
            return None


def unknown(c: Any, oid: str, now: int) -> None:
    c.execute(
        "UPDATE ai_operations SET status='unknown',updated_at=%s WHERE id=%s AND status='dispatched'",
        (now, oid),
    )
    c.execute("UPDATE ai_attempts SET status='unknown' WHERE operation_id=%s AND status='dispatched'", (oid,))


def recover(gateway: Any) -> None:
    now = gateway.now()
    with gateway.db.transaction() as c:
        for row in c.execute(
            """SELECT r.* FROM chat_runs r LEFT JOIN chat_actions a ON r.id=a.run_id
              WHERE (r.state IN ('pending','running') AND r.created_at<=%s)
              OR (r.state='awaiting_approval' AND a.expires_at<=%s) FOR UPDATE OF r SKIP LOCKED""",
            (now - 180, now),
        ).fetchall():
            if row["operation_id"]:
                op = gateway.repo._operation(c, row["owner_id"], row["operation_id"])
                if op["status"] == "held":
                    gateway.repo._release(c, op, "chat_abandoned", False, now)
                elif op["status"] == "dispatched":
                    unknown(c, op["id"], now)
            complete(c, dict(row), now, "failed", reason="EXPIRED")
        for row in c.execute(
            """SELECT id FROM ai_operations WHERE operation_type='chat' AND status='dispatched'
                AND updated_at<=%s FOR UPDATE SKIP LOCKED""",
            (now - 180,),
        ).fetchall():
            unknown(c, row[0], now)
        c.execute(
            "DELETE FROM chat_attachments WHERE conversation_id IS NULL AND created_at<=%s", (now - 3600,)
        )
        c.execute("DELETE FROM chat_conversations WHERE expires_at<=%s", (now,))
