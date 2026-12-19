"""Run from the repository root with python -m scripts.day08_eval."""

import argparse
import json
import math
import statistics
import subprocess
import time
from pathlib import Path
from typing import Any

from backend.migrations import REVISIONS
from backend.retrieval import queries
from backend.retrieval.schemas import Search
from backend.security import SESSION_COOKIE_NAME, AuthenticatedContext
from scripts.day08_corpus import corpus
from scripts.day08_labels import ROOT, Record, bind, digest, load, metrics, require


def ledger(db: Any) -> tuple[Any, ...]:
    with db.connect() as conn:
        return tuple(
            conn.execute("""SELECT (SELECT count(*) FROM ai_operations),
         (SELECT count(*) FROM token_ledger_entries),(SELECT count(*) FROM translation_jobs),
         (SELECT sum(held_tokens) FROM token_buckets),(SELECT sum(settled_tokens) FROM token_buckets)""").fetchone()
        )


def summary(rows: list[Record]) -> Record:
    valid = [r for r in rows if r["total"]]
    elapsed = sorted(r["ms"] for r in rows)
    table = [r for r in valid if r["id"].startswith("T")]
    stats: Record = dict(
        n=len(rows),
        p50=statistics.median(elapsed),
        p95=elapsed[math.ceil(0.95 * len(elapsed)) - 1],
        complete_table=sum(r["recall"] == 1 for r in table),
        table_total=len(table),
    )
    for key in ("all", "optics", "economics", "D", "T"):
        group = [r for r in valid if key in ("all", r["subject"], r["id"][0])]
        if group:
            stats[key] = dict(
                n=len(group),
                recall=statistics.mean(r["recall"] for r in group),
                mrr=statistics.mean(r["rr"] for r in group),
            )
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", help="single ID such as T01")
    parser.add_argument("--out", type=Path, default=Path("tmp/day08"))
    args = parser.parse_args()
    items, refs = load()
    if args.case:
        items = [x for x in items if x["id"] == args.case]
        require(items, "unknown case")
    out = args.out
    out.mkdir(exist_ok=True, parents=True)
    report: Record = dict(
        sha=subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        manifest=digest(ROOT / "manifest.json"),
        scope=["L", "M"],
        top_k=10,
        revision=REVISIONS[-1][:3],
        context="general",
        branches={},
        translation_coverage="0/2",
        C="NOT_AVAILABLE",
        vector="NOT_AVAILABLE",
        answers="NOT_EVALUATED",
    )
    with corpus() as (app, client, ids):
        db = app.state.db
        ctx = AuthenticatedContext(
            user=db.get_user_by_id("usr_minh"),
            session=db.get_session(client.cookies[SESSION_COOKIE_NAME]),
            active_grants=(),
        )
        locations = bind(db, ids, refs)
        reverse = {s["source_sentence_id"]: key for key, s in locations.items()}
        report["bound"] = len(refs)
        before = client.get("/api/user/quota").json()["total"], ledger(db)
        service = app.state.retrieval
        examples = {}
        for branch in ("A", "B", "D"):
            results = []
            for item in items:
                request = Search.model_validate(
                    {
                        "query": item["query"],
                        "scope": {"type": "document_versions", "ids": list(ids.values())},
                        "top_k": 10,
                    }
                )
                start = time.perf_counter()
                response = service.search(ctx, request, branch)
                ms = round(1000 * (time.perf_counter() - start), 3)
                hits = []
                for hit in response["results"]:
                    first = hit["spans"][0]
                    payload = dict(
                        document_version_id=hit["document_version_id"],
                        block_id=first["block_id"],
                        source_sentence_id=first["source_sentence_id"],
                    )
                    opened = client.post("/api/retrieval/resolve", json=payload)
                    opened.raise_for_status()
                    require(opened.json() == dict(hit, rank=1), item["id"])
                    keys = []
                    for span in hit["spans"]:
                        key = reverse[span["source_sentence_id"]]
                        s = locations[key]
                        require(
                            hit["document_version_id"] == s["document_version_id"]
                            and all(s[k] == v for k, v in span.items()),
                            key,
                        )
                        keys.append(key)
                    hits.append(keys)
                if branch == "D" and item["id"] in ("D01", "D03", "T01"):
                    examples[item["id"]] = dict(
                        request=request.model_dump(), response=dict(response, results=response["results"][:1])
                    )
                score = metrics(item["groups"], hits)
                results.append(
                    dict(
                        id=item["id"],
                        subject=item["subject"],
                        ms=ms,
                        hits=hits,
                        opened=len(hits),
                        status=(
                            "NOT_EVALUATED"
                            if not score["total"]
                            else "PASS"
                            if score["recall"] == 1
                            else "FAIL"
                        ),
                        **score,
                    )
                )
            stats = summary(results)
            report["branches"][branch] = dict(summary=stats, rows=results)
            print(branch, stats)
        with db.connect() as c:
            params = dict(
                versions=list(ids.values()),
                words=["light", "sales", "basket"],
                page=None,
                uid=ctx.user.id,
                sid=ctx.session.id,
                book=None,
                ids=list(ids.values()),
            )
            plans = [
                r[0]
                for query in (queries.ACCESS, queries.SOURCE + queries.LOAD)
                for r in c.execute("EXPLAIN (ANALYZE,BUFFERS) " + query, params)
            ]
            for i, line in enumerate(plans):
                for v in ids.values():
                    line = line.replace(v, "VERSION")
                plans[i] = line.replace(ctx.session.id, "SESSION").replace(ctx.user.id, "ACTOR")
            (out / "explain.txt").write_text("\n".join(plans) + "\n", encoding="utf8")
        require(before == (client.get("/api/user/quota").json()["total"], ledger(db)), "billing")
        require(app.state.ai_gateway.provider.call_count() == 0, "dispatch")
        report.update(ledger_changed=False, dispatches=0)
    for name, value in [("results", report), ("examples", examples)]:
        (out / (name + ".json")).write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
        )
    lines = ["| ID | A | B | D | Recall@5 D |", "|---|---|---|---|---|"]
    for i, item in enumerate(items):
        a, b, d = [branch["rows"][i] for branch in report["branches"].values()]
        lines.append(
            f"| {item['id']} | {a['ranks']} | {b['ranks']} | {d['ranks']} | {d['found']}/{d['total']} |"
            if d["total"]
            else f"| {item['id']} | — | — | — | NOT_EVALUATED |"
        )
    (out / "ranks.md").write_text("\n".join(lines) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
