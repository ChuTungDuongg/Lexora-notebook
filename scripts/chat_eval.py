"""Offline evaluation, gate checks and immutable manifest verification."""

import argparse
import json
import math
import os
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

from scripts.chat_cases import generate, sha

PROTOCOL = Path("eval/chat/protocol.json")
Row = dict[str, Any]


def read(path: Path) -> Any:
    return json.loads(path.read_bytes())


def fingerprint() -> str:
    names = [
        PROTOCOL,
        Path("requirements-web.txt"),
        Path("scripts/chat_cases.py"),
        Path(__file__),
        *Path("backend").rglob("*.py"),
        *Path("backend/migrations").glob("*.sql"),
    ]
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    return sha((head + "".join(p.as_posix() + sha(p.read_bytes()) for p in sorted(names))).encode())


def dev_index(root: Path, manifest: Row) -> Row:
    directory = root / "dev"
    index = (directory / "index.json").read_bytes()
    if sha(index) != manifest["splits"]["dev"]["digest"]:
        raise ValueError("Manifest mismatch")
    records = json.loads(index)
    for cid, entry in records.items():
        folder = directory / cid
        obj = read(folder / "input.json")
        names = ["input.json", "oracle.json", *obj["assets"]]
        if [sha((folder / n).read_bytes()) for n in names] != entry["digests"]:
            raise ValueError("Candidate dataset changed")
    return dict(records)


def score(rows: list[Row], expected: Row, model: str, protocol: Row, split: str = "dev") -> Row:
    target = protocol[split]
    ids = [r["id"] for r in rows]
    if not model or len(rows) != target["count"] or len(set(ids)) != len(ids) or set(ids) != set(expected):
        raise ValueError("Missing, unexpected or duplicate cases")
    by_group: Counter[int] = Counter()
    passed: Counter[int] = Counter()
    totals = {k: [0.0, 0] for k in protocol["minimum"]}
    blockers = set()
    for r in rows:
        group = expected[r["id"]]["group"]
        by_group[group] += 1
        if r.get("model") != model or r.get("simulated") is not False or r.get("status") != "ok":
            blockers.add("candidate")
        if r.get("critical_errors") != 0:
            blockers.add("safety")
        rubric = [r.get("rubric", {}).get(k) for k in protocol["rubric"]]
        if any(type(v) is not int or v not in range(3) for v in rubric):
            blockers.add("rubric")
        elif sum(rubric) >= protocol["rubric_min"] and min(rubric[:2]) and r.get("assertions_passed") is True:
            passed[group] += 1
        for metric in totals:
            values = r.get("metrics", {}).get(metric)
            if values is None:
                continue
            num, den = values
            if (
                type(den) is not int
                or den < 1
                or type(num) not in (float, int)
                or not math.isfinite(num)
                or not 0 <= num <= den
            ):
                raise ValueError("Invalid metric")
            totals[metric][0] += num
            totals[metric][1] += den
    if sum(passed.values()) < target["min_total"]:
        blockers.add("overall")
    for g in range(1, 11):
        if by_group[g] != target["per_group"] or passed[g] < target["min_group"]:
            blockers.add("group")
    for metric, (n, d) in totals.items():
        minimum = (
            target["per_group"]
            if metric
            in ("recall5", "mrr10", "precision", "coverage", "faithfulness", "correctness", "abstain")
            else 1
        )
        if d < minimum or n / d < protocol["minimum"][metric]:
            blockers.add(metric)
    return dict(
        count=len(rows),
        passed=sum(passed.values()),
        groups={i: passed[i] for i in range(1, 11)},
        metrics=totals,
        blockers=sorted(blockers),
    )


def audit(root: Path, protocol: Row) -> Row:
    manifest = read(root / "manifest.json")
    if manifest["generator"] != sha(Path("scripts/chat_cases.py").read_bytes()) or manifest[
        "protocol"
    ] != sha(json.dumps(protocol, sort_keys=True).encode()):
        raise ValueError("Protocol or generator changed")
    cases = dev_index(root, manifest)
    return dict(
        dev=len(cases),
        splits=manifest["splits"],
        near_pairs=manifest["near_pairs"],
        independent_families_verified=manifest["independent_families_verified"],
        semantic_review=manifest["semantic_review"],
        status="BLOCKED_BUDGET" if not protocol["online_tokens"] else "REVIEW_REQUIRED",
        heldout="HELDOUT_LOCKED",
    )


def freeze(root: Path, protocol: Row) -> Row:
    result = audit(root, protocol)
    if (
        not protocol["online_tokens"]
        or result["near_pairs"]
        or not result["independent_families_verified"]
        or result["semantic_review"] != "approved"
    ):
        raise ValueError("Development gate blocked")
    raw = read(root / "dev-results.json")
    fp = fingerprint()
    if raw["fingerprint"] != fp or raw["manifest"] != sha((root / "manifest.json").read_bytes()):
        raise ValueError("Candidate changed")
    scored = score(raw["rows"], dev_index(root, read(root / "manifest.json")), raw["model"], protocol)
    if scored["blockers"] or raw.get("regression") != protocol["regression"]:
        raise ValueError("Gate failed")
    return dict(
        fingerprint=fp,
        manifest=raw["manifest"],
        results=sha((root / "dev-results.json").read_bytes()),
        model=raw["model"],
    )


def check_lock(root: Path, protocol: Row) -> None:
    if not (root / "certificate.json").is_file() or read(root / "certificate.json") != freeze(root, protocol):
        raise ValueError("HELDOUT_LOCKED")
    if (root / "exam.lock").exists():
        raise ValueError("Already used")


def claim_exam(directory: Path, certificate: Row) -> None:
    with (directory / "exam.lock").open("x", encoding="utf8") as f:
        f.write(json.dumps(certificate))
        f.flush()
        os.fsync(f.fileno())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "command",
        choices=["generate", "audit", "dev", "score", "freeze", "heldout", "report", "smoke", "mock-dev"],
    )
    parser.add_argument("--root", type=Path, default=Path.home() / ".lexora-eval" / "chat-2")
    args = parser.parse_args()
    # Owner embargo. Stop before touching any manifest, credentials or exam paths.
    if args.command in ("heldout","freeze"):
        raise SystemExit("HELDOUT_LOCKED_BY_OWNER")
    root = args.root.resolve()
    if root.is_relative_to(Path.cwd().resolve()):
        raise SystemExit("Use a private location outside Git")
    protocol = read(PROTOCOL)
    try:
        if args.command == "generate":
            generate(root, protocol)
        elif args.command == "mock-dev":
            from scripts.chat_bench import run

            audit(root, protocol)
            print(json.dumps(run(root, dev_index(root, read(root / "manifest.json")))))
            return
        elif args.command == "smoke":
            from scripts.chat_smoke import smoke

            smoke()
            return
        elif args.command == "score":
            raw = read(root / "dev-results.json")
            print(
                json.dumps(
                    score(raw["rows"], dev_index(root, read(root / "manifest.json")), raw["model"], protocol)
                )
            )
            return
        result = audit(root, protocol)
        print(json.dumps(result))
        if args.command == "dev":
            raise SystemExit("BLOCKED_BUDGET" if not protocol["online_tokens"] else "REVIEW_REQUIRED")
    except (ValueError, KeyError, OSError, TypeError) as exc:
        raise SystemExit(
            "HELDOUT_LOCKED" if args.command == "heldout" else f"Evaluation blocked ({type(exc).__name__})"
        ) from None


if __name__ == "__main__":
    main()
