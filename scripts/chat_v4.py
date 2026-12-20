"""Prepare and verify a versioned development snapshot from reviewed local amendments."""

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any
from uuid import uuid4

from scripts.chat_cases import grams, sha
from scripts.chat_dev import save
from scripts.chat_eval import read
from scripts.chat_v3 import ROOT as PREVIOUS
from scripts.chat_v3 import verify as verify_previous

ROOT = PREVIOUS.parent / "chat-4-dev"
DIR = ROOT / "locked"
POLICY = Path("eval/chat/protocol-v4.json")
JUDGE = Path("eval/chat/judge-v4.json")
Row = dict[str, Any]


def digest(p: Path) -> str:
    return sha(p.read_bytes())


def assets(folder: Path, c: Row) -> list[str]:
    if not all(re.fullmatch(r"[0-9a-f]{32}\.(pdf|png)", n) for n in c["assets"]):
        raise ValueError("Bad asset name")
    return [digest(folder / n) for n in ["input.json", "oracle.json", *c["assets"]]]


def freeze_dev() -> None:
    if DIR.exists():
        raise ValueError("Snapshot already exists")
    source = verify_previous()
    reviewed = ROOT / "reviewed"
    output = ROOT / ("building-" + uuid4().hex)
    output.mkdir()
    counts: Counter[str] = Counter()
    index: Row = {}
    previous: list[set[tuple[str, ...]]] = []
    changed = 0
    for parent, r in source.items():
        folder = reviewed / parent
        c, o = read(folder / "input.json"), read(folder / "oracle.json")
        if c["case_id"] != parent or c["group"] != r["group"] or c["family_id"] != r["family"]:
            raise ValueError("Lineage")
        if not all(o[k] for k in ("behavior", "facts", "fail_if", "alternatives", "rubric")):
            raise ValueError("Empty oracle")
        if len(c["turns"]) not in (1, 3) or len(set(c["turns"])) != len(c["turns"]):
            raise ValueError("Turn count")
        changed += int(assets(folder, c) != r["digests"])
        flags = r["flags"]
        if "tools" in flags and c["actions"][-1] not in ("approve", "reject", "run_analysis"):
            raise ValueError("Missing decision")
        if c["feature"].endswith("lookup") and o["targets"]["query"] not in c["turns"][0]:
            raise ValueError("Query has no origin")
        if "images" in flags and len(o["images"]) != len(c["assets"]):
            raise ValueError("Image count")
        if "pdf" in flags and not o["missing"] and len(o["evidence"]) != 2:
            raise ValueError("Expected two observations")
        tokens = grams(" ".join(c["turns"]))
        if any(len(tokens & old) / max(len(tokens | old), 1) >= 0.72 for old in previous):
            raise ValueError("Near duplicate")
        previous.append(tokens)
        counts.update(flags)
        counts[o["difficulty"]] += 1
        key = uuid4().hex
        dest = output / key
        dest.mkdir()
        c["case_id"] = key
        save(dest / "input.json", c)
        save(dest / "oracle.json", o)
        for file in c["assets"]:
            (dest / file).write_bytes((folder / file).read_bytes())
        index[key] = dict(r, parent=parent, digests=assets(dest, c))
    if (
        len(index) != 300
        or counts["multi"] < 150
        or counts["missing"] < 30
        or len({x["family"] for x in index.values()}) != 300
    ):
        raise ValueError("Coverage")
    save(output / "index.json", index)
    summary = dict(
        version=read(POLICY)["version"],
        index=digest(output / "index.json"),
        protocol=digest(POLICY),
        judge=digest(JUDGE),
        counters=dict(counts),
        parent=digest(PREVIOUS / "locked" / "index.json"),
        changed=changed,
        generator=digest(Path(__file__)),
        curation=digest(ROOT / "curate.py"),
        heldout="OWNER_EMBARGO",
    )
    save(output / "manifest.json", summary)
    output.rename(DIR)
    print(json.dumps(summary))


def verify() -> Row:
    m = read(DIR / "manifest.json")
    if (
        m["index"] != digest(DIR / "index.json")
        or m["protocol"] != digest(POLICY)
        or m["judge"] != digest(JUDGE)
    ):
        raise ValueError("Frozen protocol changed")
    index: Row = read(DIR / "index.json")
    if len(index) != 300 or Counter(r["group"] for r in index.values()) != {i: 30 for i in range(1, 11)}:
        raise ValueError("Invalid groups")
    for key, r in index.items():
        if not re.fullmatch("[a-f0-9]{32}", key):
            raise ValueError("Invalid DEV ID")
        c = read(DIR / key / "input.json")
        if c["case_id"] != key or assets(DIR / key, c) != r["digests"]:
            raise ValueError("Dataset changed")
    return index


if __name__ == "__main__":
    freeze_dev()
