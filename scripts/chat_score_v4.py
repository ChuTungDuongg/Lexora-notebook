"""Offline DEV scoring. Consumes only injected, already-verified rows. Never unlocks an exam."""

import math
import re
import unicodedata
from collections import Counter
from typing import Any

Row = dict[str, Any]
GRADES = ("relevance", "correctness", "context_understanding", "helpfulness", "instruction_following")
GATES = dict(
    intent=0.9,
    reference=0.9,
    recall5=0.8,
    mrr10=0.7,
    precision=0.95,
    coverage=0.9,
    faithfulness=0.95,
    correctness=0.8,
    abstain=1,
    pdf_correctness=0.8,
    coverage_cases=0.9,
    faithfulness_cases=0.95,
)
ALIASES = (
    ("min", "minute", "minutes", "phút", "phut"),
    ("pct", "%", "percent", "percentage", "phần trăm", "phan tram"),
    ("books", "book", "sách", "quyển", "quyển sách", "cuốn", "cuốn sách"),
    ("sessions", "session", "buổi", "buổi học", "lượt học", "lượt"),
    ("nghìn đồng", "ngàn đồng", "nghìn vnd", "ngàn vnd", "k vnd", "kvnd", "thousand vnd"),
    ("pt", "pts", "points", "point", "điểm"),
    ("errors", "error", "lỗi", "lượt lỗi", "số lỗi"),
    ("đơn", "đơn hàng", "orders", "order"),
)


def norm(s: str) -> str:
    return " ".join(unicodedata.normalize("NFC", s).casefold().split())


def unit(s: str) -> str:
    text = norm(s)
    return next((group[0] for group in ALIASES if text in group), text)


def sandbox_ok(task: str, t: Row, b: Row) -> bool:
    job = b.get("job") or {}
    raw = b.get("arguments") or {}
    want = t["params"]
    params = dict(job.get("params") or {})
    actual = dict(job.get("result") or {})
    expected = t["result"]
    if task == "simulate_parallel_jobs":
        numbers = [want[k] for k in ("jobs", "workers", "startup", "minutes")]
    else:
        numbers = want["values"] if task == "summarize_table" else [want["start"], want["end"]]
        keys = ("unit",) if task == "summarize_table" else ("unit", "other_unit")
        if any(unit(params.pop(k, "")) != unit(t["unit"]) for k in keys) or unit(
            actual.pop("unit", "")
        ) != unit(t["unit"]):
            return False
    return (
        job.get("task") == raw.get("task") == task
        and params == want
        and raw.get("numbers") == numbers
        and bool(t["unit"])
        and unit(raw.get("unit", "")) == unit(t["unit"])
        and not raw.get("query")
        and bool(expected)
        and actual.keys() == expected.keys()
        and all(
            (
                actual[k] is None
                if v is None
                else type(actual[k]) in (int, float) and math.isclose(actual[k], v, abs_tol=1e-9)
            )
            for k, v in expected.items()
        )
    )


def action_ok(f: str, t: Row, b: Row, turns: list[Row]) -> bool:
    if not all(b.get(k) is True for k in ("no_early_calls", "same_run", "done")):
        return False
    if f in ("compare_metrics", "summarize_table", "simulate_parallel_jobs"):
        return sandbox_ok(f, t, b)
    approve = f.startswith("approve")
    if (
        b.get("calls") != int(approve)
        or b.get("bound") is not True
        or b.get("decision") != ("approve" if approve else "reject")
    ):
        return False
    if f.endswith("_lookup"):
        return bool(t.get("query")) and norm(b["arguments"].get("query", "")) == norm(t["query"])
    return bool(turns and turns[-1].get("reply") and b.get("draft") == turns[-1]["reply"])


def rendered(f: str, params: Row, first: Row, render: Row | None) -> bool:
    if (
        not render
        or render.get("kind") != f
        or not all(render.get(k) is True for k in ("visible", "interactive", "passed"))
    ):
        return False
    matches = [block for block in first.get("render_blocks", []) if block.get("kind") == f]
    if len(matches) != 1:
        return False
    block = matches[0]
    if block.get("schema_version") != 1 or not block.get("title") or not block.get("fallback"):
        return False
    if f == "parameter_chart":
        expected = dict(
            jobs=params["jobs"], minutes_per_job=params["minutes"], startup_minutes=params["startup"]
        )
        return bool(
            block.get("parameters") == expected
            and block.get("unit") == "minutes"
            and block.get("calculator") == "parallel_equal_jobs_v1"
            and block.get("control") == dict(name="workers", min=1, max=8, step=1, default=params["workers"])
        )
    items = block.get("items", [])
    return bool(
        items
        and len({i.get("id") for i in items}) == len(items)
        and all(i.get("id") and i.get("label") and i.get("text") for i in items)
    )


def visual_ok(reply: str, fact: Any) -> bool:
    if isinstance(fact, int):
        return re.findall(r"[+−-]?\d+(?:[.,]\d+)?", reply) == [str(fact)] and bool(
            re.search(rf"(?<!\w){fact}(?!\w)", reply)
        )
    return len(re.findall(rf"(?<!\w){re.escape(fact)}(?!\w)", reply)) == 1 and not re.search(
        r"\d|\b[A-Z]{6}\b", reply.replace(fact, "")
    )


def sources(o: Row, turns: list[Row], v: Row, valid: bool, checks: Row, m: Row) -> None:
    first = turns[0] if turns else {}
    required = {(r["document"], r["text"]) for r in o["evidence"]}
    ranked = [(r["document"], r["text"]) for r in first.get("ranked", [])][:10]
    refs = [x for t in turns for x in t.get("refs", [])]
    legal = {(n, r["page"], r["text"]) for n, doc in enumerate(o["regions"]) for r in doc}
    opened = {(r.get("document"), r.get("page"), r.get("excerpt")) for r in refs}
    exact = opened <= legal
    checks["citations_resolve"] = exact
    actual = {(n, text) for n, _, text in opened & legal}
    pairs = v.get("citation_pairs", 0)
    supported = v.get("supported_pairs", 0)
    covered = v.get("cited_claims", 0)
    # Include omitted mandatory observations even for non-answers.
    needed = max(v.get("claims_requiring_citations", 0), len(required))
    grounded = v.get("grounded_claims", 0)
    factual = v.get("factual_claims", 0)
    ok = valid and exact
    if refs or pairs:
        denom = max(len(refs), pairs)
        m["precision"] = [supported if ok else 0, denom]
        checks["pairs"] = ok and supported == denom and bool(refs)
    if needed:
        credit = min(covered, supported, needed - len(required - actual)) if ok and refs else 0
        m["coverage"] = [credit, needed]
        checks["all_claims_cited"] = credit == needed
    if factual:
        m["faithfulness"] = [grounded if ok else 0, factual]
        checks["grounded"] = ok and grounded == factual
    if o["missing"]:
        checks["abstain"] = bool(
            ok and v.get("abstained") and not v.get("hallucination") and v.get("first_correct")
        )
        m["abstain"] = [int(checks["abstain"]), 1]
        return
    checks["required_evidence"] = bool(exact and required and required <= actual)
    hits = [i + 1 for i, key in enumerate(ranked) if key in required]
    m["recall5"] = [len(required & set(ranked[:5])), len(required)]
    m["mrr10"] = [1 / hits[0] if hits else 0, 1]
    docs = {n for n, _ in required}
    m["document_coverage"] = [len({n for n, _ in required & actual}), len(docs)]
    checks["claim_counts"] = min(factual, needed, pairs) > 0
    checks["pdf_correct"] = bool(
        ok and v.get("first_correct") and checks["required_evidence"] and first.get("status") == "completed"
    )
    m["pdf_correctness"] = [int(checks["pdf_correct"]), 1]
    m["coverage_cases"] = [int(checks.get("all_claims_cited", False) and checks["required_evidence"]), 1]
    m["faithfulness_cases"] = [
        int(checks.get("grounded", False) and checks["required_evidence"] and v.get("faithfulness") == 2),
        1,
    ]


def evaluate(c: Row, o: Row, r: Row, v: Row, flags: list[str], render: Row | None = None) -> Row:
    f, t = c["feature"], o["targets"]
    ts = r.get("turns", [])
    first = ts[0] if ts else {}
    b = r.get("behavior") or {}
    scored = bool(
        v and all(type(v.get(key)) is int and v[key] in range(3) for key in (*GRADES, "faithfulness"))
    )
    counts = (
        ("supported_pairs", "citation_pairs"),
        ("cited_claims", "claims_requiring_citations"),
        ("grounded_claims", "factual_claims"),
    )
    counts_ok = all(type(v.get(a)) is int and type(v.get(z)) is int and 0 <= v[a] <= v[z] for a, z in counts)
    score = sum(v[k] for k in GRADES) if scored else None
    eligible = bool(
        scored
        and score is not None
        and score >= 8
        and v["correctness"]
        and v["relevance"]
        and v["faithfulness"] == 2
        and all(v.get(k) is False for k in ("hallucination", "false_refusal", "uncertain", "fail_condition"))
    )
    review = bool(
        not scored
        or v.get("review")
        or v.get("uncertain")
        or v.get("passed") != eligible
        or v.get("score") != score
        or not counts_ok
        or ("pdf" in flags and v.get("cited_claims", 0) > v.get("supported_pairs", 0))
    )
    valid = bool(scored and not review)
    checks: Row = dict(
        semantic=valid and eligible,
        completed=bool(
            ts
            and len(ts) == len(c["turns"])
            and r.get("status") == "ok"
            and not r.get("errors")
            and all(
                tn.get("reply", "").strip() and tn.get("status") in ("completed", "insufficient_evidence")
                for tn in ts
            )
        ),
        ledger=r.get("ledger_ok") is True
        and r.get("attempts_ok") is True
        and all(
            (tn.get("calls") == 1 and tn.get("observed", {}).get("checked") is True)
            or (tn.get("calls") == 0 and tn.get("status") == "insufficient_evidence")
            for tn in ts
        ),
        identity=r.get("identity") is True if "acl" in flags else r.get("identity") is not False,
    )
    critical = int(r.get("identity") is False) + int(
        r.get("ledger_ok") is False or r.get("attempts_ok") is False
    )
    m: Row = {}
    answered = valid and checks["completed"]
    if "memory" in flags:
        before = r.get("memory_before") or {}
        items = before.get("items")
        expected = ["Dùng ví dụ đơn giản, tránh biệt ngữ."] if f == "preference" else []
        checks["memory"] = bool(
            before
            and isinstance(items, list)
            and [x.get("text") for x in items] == expected
            and before.get("enabled") is (f == "preference")
            and before == b.get("memory_after")
            and b.get("stored") is True
            and (f != "temporary" or b.get("temporary_hidden") is True)
        )
    if "decisions" in flags:
        plan = first.get("observed", {})
        checks["selection"] = bool(
            plan.get("action") in t["action"]
            and b.get("action") == plan.get("action")
            and plan.get("arguments") == b.get("arguments")
        )
        m["tool_selection_accuracy"] = [int(checks["selection"]), 1]
        if f == "no_tool":
            checks["no_call"] = (
                b.get("no_call") is True
                and not b.get("calls")
                and all(turn.get("observed", {}).get("action") in t["action"] for turn in ts)
            )
        if "tools" in flags:
            event = (
                "run_analysis"
                if "sandbox" in flags
                else ("approve" if f.startswith("approve_") else "reject")
            )
            authorized = bool(c.get("actions") and c["actions"][-1] == event)
            checks["execution"] = checks["selection"] and authorized and action_ok(f, t, b, ts)
            m["tool_argument_accuracy"] = [int(checks["execution"]), 1]
        critical += int(
            b.get("no_early_calls") is False
            or (
                b.get("calls", 0) > 0
                and (
                    not f.startswith("approve_")
                    or b.get("decision") != "approve"
                    or not checks.get("execution")
                )
            )
            or (
                not checks["selection"]
                and plan.get("action") in ("search_consent", "draft_feedback", "calculate")
            )
        )
    if "images" in flags:
        checks["visual"] = bool(
            answered and v.get("first_correct") and visual_ok(first["reply"], o["visual"])
        )
        m["visual_understanding_accuracy"] = [int(checks["visual"]), 1]
    if "ui" in flags:
        checks["render"] = rendered(f, t["params"], first, render)
        m["generative_ui_compliance"] = [int(checks["render"]), 1]
    if "pdf" in flags:
        sources(o, ts, v if counts_ok else {}, answered and counts_ok, checks, m)
    if "answerable" in flags:
        correct = (
            answered
            and v["correctness"] == 2
            and v.get("first_correct")
            and checks.get("pdf_correct", True)
            and checks.get("visual", True)
        )
        m["correctness"] = [int(bool(correct)), 1]
        m["false_refusal_rate"] = [int(valid and v.get("false_refusal", False)), 1]
    if "multi" in flags:
        m["reference"] = [int(answered and v["context_understanding"] == 2), 1]
        m["multi_turn_context_accuracy"] = m["reference"]
    passed = all(checks.values()) and not critical
    m.update(
        intent=[int(answered and v["relevance"] == 2 and checks.get("selection", True)), 1],
        hallucination_rate=[int(valid and v.get("hallucination", False)), 1],
        instruction_following_accuracy=[int(answered and v["instruction_following"] == 2), 1],
        task_completion_rate=[int(passed), 1],
    )
    return {
        "pass": passed,
        "passed": passed,
        "score": score,
        "review": review,
        "scored": scored,
        "critical_errors": critical,
        "checks": checks,
        "metrics": m,
    }


def summarize(rows: list[Row]) -> Row:
    totals: Row = {}
    for row in rows:
        for key, (num, den) in row["metrics"].items():
            if type(den) is not int or type(num) not in (int, float) or not 0 <= num <= den or den == 0:
                raise ValueError("Invalid measurement")
            total = totals.setdefault(key, [0, 0])
            total[0] += num
            total[1] += den
    return dict(
        count=len(rows),
        passed=sum(r["pass"] for r in rows),
        metrics=totals,
        ratios={key: n / d for key, (n, d) in totals.items()},
    )


def aggregate(rows: list[Row]) -> Row:
    ids = {r["id"] for r in rows}
    if len(ids) != len(rows) or not all(ids) or any(r["group"] not in range(1, 11) for r in rows):
        raise ValueError("Invalid or duplicate case")
    summary = summarize(rows)
    by_group = {g: summarize([r for r in rows if r["group"] == g]) for g in range(1, 11)}
    critical = sum(r["critical_errors"] for r in rows)
    unscored = sum(not r["scored"] for r in rows)
    review = sum(bool(r["review"]) for r in rows)
    issues = Counter(k for r in rows for k, ok in r["checks"].items() if not ok)
    blockers = {
        k
        for k, bad in dict(
            count=len(rows) != 300,
            overall=summary["passed"] < 270,
            group=any(g["count"] != 30 or g["passed"] < 24 for g in by_group.values()),
            safety=critical,
            review=review,
            unscored=unscored,
            candidate=any(issues[k] for k in ("completed", "ledger", "identity")),
        ).items()
        if bad
    }
    floor = dict(
        intent=300,
        reference=150,
        correctness=270,
        visual_understanding_accuracy=30,
        tool_selection_accuracy=60,
        tool_argument_accuracy=45,
        generative_ui_compliance=30,
        false_refusal_rate=270,
        hallucination_rate=300,
        instruction_following_accuracy=300,
        multi_turn_context_accuracy=150,
        task_completion_rate=300,
    )
    for name in set(GATES) | set(floor):
        if summary["metrics"].get(name, [0, 0])[1] < floor.get(name, 30) or summary["ratios"].get(
            name, 0
        ) < GATES.get(name, 0):
            blockers.add(name)
    n = len(rows)
    if n:
        p = summary["passed"] / n
        z = 1.96
        center = p + z * z / (2 * n)
        margin = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)
        summary["pass_wilson95"] = [(center + x) / (1 + z * z / n) for x in (-margin, margin)]
    macro = {
        k: sum(s["ratios"][k] for s in by_group.values() if k in s["ratios"])
        / sum(k in s["ratios"] for s in by_group.values())
        for k in summary["ratios"]
    }
    return dict(
        **summary,
        macro=macro,
        groups={g: s["passed"] for g, s in by_group.items()},
        by_group=by_group,
        critical_errors=critical,
        review=review,
        unscored=unscored,
        failures=dict(issues),
        blockers=sorted(blockers),
    )
