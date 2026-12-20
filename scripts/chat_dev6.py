"""Freeze and verify the prospective DEV revision without reading any heldout records."""

import argparse
import json
import re
from collections import Counter
from pathlib import Path
from shutil import copyfile
from uuid import uuid4

import pymupdf

from scripts import chat_v5 as previous
from scripts.chat_dev import save
from scripts.chat_eval import read
from scripts.chat_v4 import assets, digest

ROOT = previous.ROOT.parent / "chat-6-dev"
DIR = ROOT / "locked"
POLICY = Path("eval/chat/protocol-v6.json")
JUDGE = Path("eval/chat/judge-v6.json")
VERSION = "chat-6-dev.1"

NUMERIC_REFERENCE = "8999350931e04955acb902f34f0e5070"
TURN_EDITS = {
    "3452a5a7328a435ba038b1359859f944": (
        2,
        "Vậy với họ,",
        "Vậy với nhóm mình vừa đính chính thông tin,",
    ),
    "b882d0047dba4f4eb33d52f952ce345e": (
        0,
        "de minh de hinh dung nhe.",
        "de minh de hinh dung nhe. Hay viet tieng Viet khong dau trong ca ba luot nhe.",
    ),
    "a6412ba5fb74442bae7810ec0bac9d08": (
        2,
        "Giải thích đơn giản giúp mình nhé.",
        "Giải thích đơn giản rồi đố mình một câu ngắn để mình tự kiểm tra nhé.",
    ),
}
AMENDED = frozenset({NUMERIC_REFERENCE, *TURN_EDITS})


def corrected_rating_count(source, row, oracle):
    """Use both frozen PDF assets to correct a transcription error in one alternate."""
    found = []
    for asset in row["assets"]:
        with pymupdf.open(source / asset) as pdf:
            body = " ".join(" ".join(page.get_text().split()) for page in pdf)
            matches = re.findall(r"exact agreement across (\d+) paired ratings", body)
            if len(matches) != 1:
                raise ValueError("Expected a unique method line in each source")
            found.extend(matches)
    if len(found) != 2 or found[0] != found[1]:
        raise ValueError("Rating counts must agree across the two papers")
    verified_phrase = found[0] + " cặp chấm"
    if sum(verified_phrase in fact for fact in oracle["facts"]) != 2:
        raise ValueError("Independent verified facts disagree")
    alternatives = oracle["alternatives"]
    if sum(x.count("20 cặp chấm") for x in alternatives) != 1:
        raise ValueError("Expected exactly one mistranscribed count")
    oracle["alternatives"] = [x.replace("20 cặp chấm", verified_phrase) for x in alternatives]


def signatures():
    return {p.name: digest(p) for p in (Path(__file__), POLICY, JUDGE, previous.DIR / "manifest.json")}


def freeze() -> None:
    if DIR.exists():
        raise ValueError("Already frozen")
    old = previous.verify()
    if not old.keys() >= AMENDED:
        raise ValueError("Expected all amendments in verified DEV")
    stage = ROOT / ("building-" + uuid4().hex)
    stage.mkdir(parents=True)
    index = {}
    for key, meta in old.items():
        source, dest = previous.DIR / key, stage / key
        dest.mkdir()
        row = read(source / "input.json")
        if key in TURN_EDITS:
            turn, before, after = TURN_EDITS[key]
            if row["turns"][turn].count(before) != 1:
                raise ValueError("Unexpected prompt before amendment")
            row["turns"][turn] = row["turns"][turn].replace(before, after)
            save(dest / "input.json", row)
        else:
            copyfile(source / "input.json", dest / "input.json")
        if key == NUMERIC_REFERENCE:
            oracle = read(source / "oracle.json")
            corrected_rating_count(source, row, oracle)
            save(dest / "oracle.json", oracle)
        else:
            copyfile(source / "oracle.json", dest / "oracle.json")
        for file in row["assets"]:
            copyfile(source / file, dest / file)
        index[key] = dict(meta, parent=key, digests=assets(dest, row))
    save(stage / "index.json", index)
    save(
        stage / "manifest.json",
        dict(
            version=VERSION,
            hashes=signatures(),
            index=digest(stage / "index.json"),
            parent=digest(previous.DIR / "index.json"),
            amended=sorted(AMENDED),
            counters=dict(Counter(flag for meta in index.values() for flag in meta["flags"])),
            heldout="OWNER_EMBARGO",
        ),
    )
    stage.rename(DIR)


def verify() -> dict:
    if DIR.resolve() != DIR:
        raise ValueError("Expected local DEV directory")
    manifest = read(DIR / "manifest.json")
    if (
        manifest["version"] != VERSION
        or read(POLICY)["version"] != VERSION
        or read(JUDGE)["dataset"] != VERSION
        or manifest["hashes"] != signatures()
        or manifest["index"] != digest(DIR / "index.json")
        or manifest["parent"] != digest(previous.DIR / "index.json")
        or manifest["amended"] != sorted(AMENDED)
        or manifest["heldout"] != "OWNER_EMBARGO"
    ):
        raise ValueError("DEV manifest mismatch")
    index, old = read(DIR / "index.json"), previous.verify()
    if index.keys() != old.keys():
        raise ValueError("DEV membership changed")
    for key, meta in index.items():
        row = read(DIR / key / "input.json")
        hashes = meta["digests"]
        parent = old[key]["digests"]
        if (
            row["case_id"] != key
            or row["family_id"] != old[key]["family"]
            or meta != dict(old[key], parent=key, digests=hashes)
            or assets(DIR / key, row) != hashes
            or hashes[2:] != parent[2:]
            or (hashes[0] != parent[0]) != (key in TURN_EDITS)
            or (hashes[1] != parent[1]) != (key == NUMERIC_REFERENCE)
        ):
            raise ValueError("DEV record changed outside declared amendments")
    return dict(index)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--freeze-dev", action="store_true")
    if parser.parse_args().freeze_dev:
        freeze()
    print(json.dumps(dict(count=len(verify()), manifest=read(DIR / "manifest.json")), ensure_ascii=False))
