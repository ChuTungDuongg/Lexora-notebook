"""Reopen every citation over HTTP. Export sample-only evidence for independent review."""

import json
import time
from pathlib import Path
from typing import Any

from scripts.day08_corpus import corpus
from scripts.day08_labels import bind, load, require


def run() -> list[dict[str, Any]]:
    cases, refs = load()
    rows = []
    with corpus() as (app, client, ids):
        db = app.state.db
        positions = bind(db, ids, refs)
        names = {v["source_sentence_id"]: k for k, v in positions.items()}
        base = "/api/qa/answers"
        for case in cases:
            # The demo user opens one PDF before asking. Never send labels or answers.
            version = ids["L" if case["subject"] == "optics" else "M"]
            request = dict(document_version_id=version, prompt=case["query"])
            headers = {"Idempotency-Key": "sample-" + case["id"]}
            start = time.monotonic()
            response = client.post(base, json=request, headers=headers)
            elapsed = round((time.monotonic() - start) * 1000, 2)
            response.raise_for_status()
            answer = response.json()
            require(answer["is_simulated"], "Unexpected online result")
            retry = client.post(base, json=request, headers=headers)
            require(retry.json() == dict(answer, reused=True), "Replay mismatch")
            actual = []
            for citation in answer["citations"]:
                opened = client.get(f"{base}/{answer['answer_id']}/citations/{citation['id']}")
                opened.raise_for_status()
                hit = opened.json()
                require(hit["document_version_id"] == version, "Wrong version")
                group = []
                for span in hit["spans"]:
                    key = names[span["source_sentence_id"]]
                    require(all(positions[key][k] == val for k, val in span.items()), key)
                    group.append(key)
                actual.append(group)
            with db.connect() as c:
                calls = c.execute(
                    "SELECT count(*) FROM ai_attempts WHERE operation_id=%s", (answer["operation_id"],)
                ).fetchone()[0]
            require(calls == int(answer["operation_id"] is not None), "Duplicate dispatch")
            claims = answer["claims"]
            cited = sum(bool(x["citation_ids"]) for x in claims)
            rows.append(
                dict(
                    id=case["id"],
                    subject=case["subject"],
                    expected=case["groups"],
                    sources=actual,
                    authorization="owner",
                    outcome=answer["answer_status"],
                    reason=answer["reason"],
                    claims=[x["text"] for x in claims],
                    cited=cited,
                    dispatches_after_replay=calls,
                    billing=answer["billing_status"],
                    usage=answer["usage"],
                    mock=True,
                    ms=elapsed,
                )
            )
            print(case["id"], answer["answer_status"], actual, [x["text"] for x in claims])
        period = client.get("/api/user/quota").json()["billing_period"]
        require(app.state.ai_gateway.repo.verify_ledger_invariants("usr_minh", period)["valid"], "Ledger")
    return rows


if __name__ == "__main__":
    output = Path("eval/day09")
    output.mkdir(exist_ok=True)
    (output / "mock.json").write_text(
        json.dumps(run(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
