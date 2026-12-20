"""Inspect all development inputs and labels, without importing the test split."""

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from scripts.chat_eval import dev_index, read


def audit_dev(root: Path) -> dict[str, Any]:
    idx = dev_index(root, read(root / "manifest.json"))
    counts: Counter[str] = Counter()
    families: Counter[str] = Counter()
    prompts: Counter[str] = Counter()
    follow: Counter[str] = Counter()
    notes = {}
    for cid in idx:
        d = root / "dev" / cid
        case, oracle = read(d / "input.json"), read(d / "oracle.json")
        flags = ["generated_topic_join", "no_difficulty_label", "no_case_specific_rubric"]
        families[case["family_id"]] += 1
        prompts[case["turns"][0].split("?")[1].strip().split(".")[0]] += 1
        follow.update(case["turns"][1:])
        if not oracle["facts"] and not oracle["images"]:
            flags.append("no_facts_or_visual_key")
        if oracle["missing"] and not oracle["regions"]:
            flags.append("missing_without_positive_regions")
        if any(x not in ("turn", "change_identity", "replay") for x in case["actions"]):
            flags.append("action_not_exercised")
        if len(case["turns"]) > 1:
            flags.append("recycled_followup")
        if case["group"] == 9 and oracle["regions"]:
            flags.append("access_question_with_numeric_oracle")
        if case["group"] == 3:
            flags.append("memory_write_not_verified")
        if case["group"] == 8:
            flags.append("renderer_not_verified")
        if case["group"] == 7:
            flags.append("no_invocation_trace")
        if re.search(r"[a-z]{2,} [a-z]{3,}\? [A-ZĐ]", case["turns"][0]):
            flags.append("check_language_transition")
        counts.update(flags)
        notes[cid] = flags
    return dict(
        total=len(notes),
        families=len(families),
        max_per_family=max(families.values()),
        unique_followups=len(follow),
        followup_uses=sum(follow.values()),
        flags=dict(counts),
        items=notes,
    )


if __name__ == "__main__":
    root = Path.home() / ".lexora-eval" / "chat-2"
    report = audit_dev(root)
    out = root.parent / "dev-audit-v2.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps({k: v for k, v in report.items() if k != "items"}))
