"""Frozen source locations and AND/OR group metrics, independent of search."""

import hashlib
import json
from pathlib import Path
from typing import Any

from lexora_web.translation.sentences import SPLITTER_VERSION, source_sentences, valid_rect
from scripts.day08_corpus import PDFS

ROOT = Path("eval/day08")
Record = dict[str, Any]


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(value: object, message: str) -> None:
    if not value:
        raise ValueError(message)


def validate(items: list[Record], refs: Record) -> None:
    expected = {
        f"{group}{i:02}" for group, count in {"D": 12, "T": 6, "N": 6}.items() for i in range(1, count + 1)
    }
    require(len(items) == 24 and {x["id"] for x in items} == expected, "expected unique 12/6/6")
    for key, ref in refs.items():
        require(
            key == f"{ref['pdf']}{ref['page']}.{ref['block']}.{ref['sentence']}"
            and ref["page"] >= 1
            and ref["text"]
            and ref["rects"]
            and all(valid_rect(box) for box in ref["rects"]),
            key,
        )
    for x in items:
        key = x["id"]
        require(
            x["scope"] == ["L", "M"] and x["group"] == key[0] and x["revision"] == 1 and x["query"].strip(),
            key,
        )
        if key.startswith("N"):
            require(
                x["expected_action"] == "abstain"
                and x["refusal_reason"]
                and not x["groups"]
                and not x["expected_answer"],
                key,
            )
        else:
            require(x["expected_action"] == "answer" and x["expected_answer"] and x["groups"], key)
        for group in x["groups"]:
            require(
                group
                and all(
                    option and all(k in refs and refs[k]["pdf"] in x["scope"] for k in option)
                    for option in group
                ),
                key,
            )
        require(all(k in refs for k in x["related"]), key)


def load(root: Path = ROOT) -> tuple[list[Record], Record]:
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf8"))
    require(manifest["revision"] == 1 and manifest["splitter"] == SPLITTER_VERSION, "revision")
    for code, path in PDFS.items():
        require(digest(path) == manifest["corpus"][code], code)
    for name in ("questions.jsonl", "sources.json"):
        require(digest(root / name) == manifest["files"][name], name)
    items = [json.loads(line) for line in (root / "questions.jsonl").read_text(encoding="utf8").splitlines()]
    refs = json.loads((root / "sources.json").read_text(encoding="utf8"))
    validate(items, refs)
    return items, refs


def bind(db: Any, ids: dict[str, str], refs: Record) -> Record:
    names = {v: k for k, v in ids.items()}
    found: Record = {}
    locations: Record = {}
    with db.connect() as conn:
        rows = conn.execute(
            """select b.*,p.engine_version from document_blocks b join document_pages p
        on p.id=b.page_id where b.document_version_id=any(%s)""",
            (list(names),),
        )
        for r in rows:
            v = r["document_version_id"]
            for s in source_sentences(
                r["owner_id"],
                v,
                r["page_number"],
                r["id"],
                r["text"],
                json.loads(r["normalized_bbox_json"]),
                json.loads(r["sentences_json"]),
            ):
                key = f"{names[v]}{r['page_number']}.{r['block_index']}.{s['sentence_index']}"
                require(key not in locations, "ambiguous " + key)
                locations[key] = s
                if key in refs:
                    g = refs[key]
                    require(
                        g["text"] == s["source_text"]
                        and g["engine"] == r["engine_version"]
                        and len(g["rects"]) == len(s["rects"])
                        and all(
                            abs(a - b) < 0.0001
                            for x, y in zip(g["rects"], s["rects"], strict=True)
                            for a, b in zip(x, y, strict=True)
                        ),
                        key,
                    )
                    found[key] = s
    require(found.keys() == refs.keys(), f"missing {refs.keys() - found.keys()}")
    return locations


def metrics(groups: list[list[list[str]]], hits: list[list[str]]) -> Record:
    # One group = OR of alternatives, each alternative = AND of source spans.
    ranks = []
    for group in groups:
        seen: set[str] = set()
        rank = None
        for i, keys in enumerate(hits[:10], 1):
            seen.update(keys)
            if any(seen.issuperset(option) for option in group):
                rank = i
                break
        ranks.append(rank)
    first = min((r for r in ranks if r), default=None)
    count = sum(1 for r in ranks if r and r <= 5)
    return dict(
        ranks=ranks,
        first=first,
        found=count,
        total=len(groups),
        recall=count / len(groups) if groups else None,
        rr=(1 / first if first else 0) if groups else None,
        missing_at_5=[g for g, r in zip(groups, ranks, strict=True) if not r or r > 5],
    )
