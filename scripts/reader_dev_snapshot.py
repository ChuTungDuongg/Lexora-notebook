"""Read-only integrity check for the known DEV snapshot and checkpoint."""

import argparse
import hashlib
import json
import re
from collections import Counter
from contextlib import contextmanager
from pathlib import Path

from scripts import chat_benchmark, chat_dev6, chat_v5
from scripts.chat_v4 import assets, digest

RUN = "round6-68c3001e568a4e598541d42284fdc8d0"


@contextmanager
def historical_line_endings():
    old_manifest = json.loads((chat_v5.DIR / "manifest.json").read_bytes())
    variants = {}
    for file in (chat_v5.POLICY, chat_v5.JUDGE):
        raw = file.read_bytes()
        crlf = raw.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        check = hashlib.sha256(crlf).hexdigest()
        if digest(file) != check == old_manifest["hashes"][file.name]:
            variants[file] = check
    old = [(module, module.digest) for module in (chat_v5, chat_benchmark.base)]
    for module, _ in old:
        module.digest = lambda path: variants[path] if path in variants else digest(path)
    try:
        yield sorted(p.name for p in variants)
    finally:
        for module, function in old:
            module.digest = function


def snapshot():
    root = chat_dev6.DIR
    index = json.loads((root / "index.json").read_bytes())
    manifest = json.loads((root / "manifest.json").read_bytes())
    if (
        root.resolve() != root
        or manifest["heldout"] != "OWNER_EMBARGO"
        or digest(root / "index.json") != manifest["index"]
        or len(index) != 300
        or Counter(x["group"] for x in index.values()) != dict.fromkeys(range(1, 11), 30)
        or not all(re.fullmatch(r"[0-9a-f]{32}", key) for key in index)
    ):
        raise ValueError("DEV manifest mismatch")
    checks = {}
    for key, row in sorted(index.items()):
        directory = root / key
        data = json.loads((directory / "input.json").read_bytes())
        names = ["input.json", "oracle.json", *data["assets"]]
        if any((directory / name).resolve().parent != directory for name in names):
            raise ValueError("DEV asset outside case")
        checks[key] = assets(directory, data)
        if checks[key] != row["digests"] or data["case_id"] != key:
            raise ValueError("DEV case mismatch")

    with historical_line_endings() as verified_variants:
        chat_dev6.verify()

    folder = root.parent / RUN
    plan = json.loads((folder / "plan.json").read_bytes())
    transport = json.loads((folder / "transport.json").read_bytes())
    if plan["dataset"] != manifest or set(plan["ids"]) != index.keys() or len(plan["ids"]) != 300:
        raise ValueError("Checkpoint membership mismatch")
    batch_folder = folder / "blind-6.2"
    if folder.resolve() != folder or batch_folder.resolve() != batch_folder:
        raise ValueError("Unexpected checkpoint location")
    checkpoint = {
        name: digest(folder / name)
        for name in (
            "plan.json",
            "transport.json",
            "display.json",
            "observations.json",
            "candidate-sources.zip",
            "browser.log",
            "resume-pr13.json",
        )
    }
    for key in plan["ids"]:
        name = f"{key}.json"
        checkpoint[name] = digest(folder / name)
    grades = []
    for batch in range(60):
        path = batch_folder / f"batch-{batch:03}.json"
        if not path.is_file():
            break
        record = json.loads(path.read_bytes())
        if record["ids"] != plan["ids"][batch * 5 : (batch + 1) * 5]:
            raise ValueError("Checkpoint batch mismatch")
        checkpoint[path.name] = digest(path)
        grades.extend(record["results"])
    for path in batch_folder.glob("*.json"):
        if re.fullmatch(r"repeat\.json|batch-\d{3}(?:-pause-[0-9a-f]+)?\.json", path.name):
            checkpoint[path.name] = digest(path)
    protocols = {
        path.name: digest(path)
        for path in (chat_dev6.POLICY, chat_dev6.JUDGE, Path("eval/chat/judge-v6.2.json"))
    }
    return dict(
        status="VERIFIED",
        cases=len(index),
        groups=dict(Counter(x["group"] for x in index.values())),
        manifest=digest(root / "manifest.json"),
        index=digest(root / "index.json"),
        assets=hashlib.sha256(json.dumps(checks, sort_keys=True).encode()).hexdigest(),
        protocols=protocols,
        checkpoint=hashlib.sha256(json.dumps(checkpoint, sort_keys=True).encode()).hexdigest(),
        checkpoint_files=len(checkpoint),
        checkout_crlf_verified=verified_variants,
        candidate=plan["candidate"],
        run=RUN,
        inference_complete=transport["complete"],
        judged=len(grades),
        next_batch=f"batch-{len(grades) // 5:03}.json",
        heldout="OWNER_EMBARGO",
    )


def saved_report():
    policy, judge = chat_benchmark.PROFILES["6.2"]
    chat_benchmark.POLICY = Path(f"eval/chat/{policy}.json")
    chat_benchmark.JUDGE_POLICY = Path(f"eval/chat/{judge}.json")
    chat_benchmark.P = json.loads(chat_benchmark.JUDGE_POLICY.read_bytes())
    with historical_line_endings():
        report = chat_benchmark.report(RUN, 0)
    return {
        k: report[k]
        for k in (
            "name",
            "candidate",
            "dataset",
            "rubric",
            "count",
            "judged",
            "semantic",
            "combined",
            "repeated",
            "usage",
        )
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--report", action="store_true", help="Summarize saved grades only; no judgment or inference"
    )
    try:
        print(
            json.dumps(
                saved_report() if parser.parse_args().report else snapshot(), ensure_ascii=False, indent=2
            )
        )
    except (FileNotFoundError, ValueError, KeyError) as exc:
        print(json.dumps(dict(status="UNVERIFIED", reason=str(exc), heldout="OWNER_EMBARGO")))
        raise SystemExit(1) from exc
