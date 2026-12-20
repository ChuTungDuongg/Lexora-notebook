"""Prospective DEV version. No access to any evaluation set outside the 300 reviewed DEV families."""

import argparse
import re
from collections import Counter
from pathlib import Path
from typing import Any
from uuid import uuid4

from scripts import chat_v4
from scripts.chat_dev import save
from scripts.chat_eval import read
from scripts.chat_v4 import assets, digest

ROOT = chat_v4.ROOT.parent / "chat-5-dev"
DIR = ROOT / "locked"
POLICY = Path("eval/chat/protocol-v5.json")
JUDGE = Path("eval/chat/judge-v5.json")
Row = dict[str, Any]
# Versioned fixture edits only. No question, ID, or expected value is used by product code.
FOLLOWUPS = {
    "02d687d2805147d48b7095b960a57412": [
        "À t hỏi số cột màu xanh. Mình gửi lại hình, bạn trả lời bằng một số thôi nhé.",
        "Đếm như vậy có tính cả mã ở dưới không? Giải thích ngắn thôi.",
        "Lượt đầu hỏi rõ, không đưa số. Lượt hai đếm chính xác cột xanh trên ảnh gửi lại, chỉ ghi số. Lượt cuối giải thích vì sao không tính mã bên dưới.",
    ],
    "45639b82ae89482ba74b88d60a4e8a04": [
        "Mình gửi lại hai ảnh theo thứ tự cũ. Lấy ảnh được gửi sau cùng, chỉ chép mã giúp mình.",
        "Nhắc lại mã đó trong ngoặc vuông để mình dán vào bảng nhé.",
        "Hỏi lại thứ tự ở lượt đầu, không đoán mã. Lượt hai chép nguyên mã dưới ảnh gửi cuối. Lượt cuối giữ nguyên mã và đặt trong ngoặc vuông.",
    ],
}


def signatures() -> Row:
    return {p.name: digest(p) for p in [Path(__file__), POLICY, JUDGE, chat_v4.DIR / "manifest.json"]}


def freeze() -> None:
    if DIR.exists():
        raise ValueError("Already frozen")
    source = chat_v4.verify()
    if not FOLLOWUPS.keys() <= source.keys():
        raise ValueError("Unexpected lineage")
    tmp = ROOT / ("building-" + uuid4().hex)
    tmp.mkdir(parents=True)
    idx = {}
    counts: Counter[str] = Counter()
    for k, meta in source.items():
        parent = chat_v4.DIR / k
        row, truth = read(parent / "input.json"), read(parent / "oracle.json")
        flags = list(meta["flags"])
        if k in FOLLOWUPS:
            follow, last, behavior = FOLLOWUPS[k]
            if len(row["turns"]) != 1 or row["group"] != 6 or not row["assets"]:
                raise ValueError("Bad amendment")
            row["turns"].extend([follow, last])
            row["actions"].extend(["turn", "turn"])
            row["reupload_turn"] = 2
            truth["behavior"] += " " + behavior
            truth["fail_if"] += " Hoặc không hỏi lại, sai đáp án sau khi làm rõ hay làm trái định dạng."
            truth["alternatives"] = [behavior]
            truth["difficulty"] = "hard"
            flags.append("multi")
        dest = tmp / k
        dest.mkdir()
        save(dest / "input.json", row)
        save(dest / "oracle.json", truth)
        for file in row["assets"]:
            (dest / file).write_bytes((parent / file).read_bytes())
        counts.update(flags)
        idx[k] = dict(meta, parent=k, flags=flags, digests=assets(dest, row))
    save(tmp / "index.json", idx)
    save(
        tmp / "manifest.json",
        dict(
            version=read(POLICY)["version"],
            hashes=signatures(),
            counters=dict(counts),
            parent=digest(chat_v4.DIR / "index.json"),
            index=digest(tmp / "index.json"),
            amended=list(FOLLOWUPS),
            heldout="OWNER_EMBARGO",
        ),
    )
    tmp.rename(DIR)


def verify() -> Row:
    manifest = read(DIR / "manifest.json")
    if (
        manifest["hashes"] != signatures()
        or manifest["index"] != digest(DIR / "index.json")
        or manifest["parent"] != digest(chat_v4.DIR / "index.json")
        or manifest["version"] != read(POLICY)["version"]
        or manifest["version"] != read(JUDGE)["dataset"]
    ):
        raise ValueError("Snapshot mismatch")
    idx: Row = read(DIR / "index.json")
    source = chat_v4.verify()
    if idx.keys() != source.keys() or Counter(x["group"] for x in idx.values()) != {
        i: 30 for i in range(1, 11)
    }:
        raise ValueError("Wrong DEV split")
    for k, meta in idx.items():
        row = read(DIR / k / "input.json")
        if (
            row["case_id"] != k
            or row["family_id"] != source[k]["family"]
            or assets(DIR / k, row) != meta["digests"]
            or (k not in FOLLOWUPS and meta["digests"] != source[k]["digests"])
        ):
            raise ValueError("Invalid DEV record")
    return idx


def directory(name: str) -> Path:
    if not re.fullmatch(r"online-[0-9a-f]{32}", name):
        raise ValueError("Invalid run")
    d = ROOT / name
    if d.resolve() != d or read(d / "plan.json")["dataset"] != read(DIR / "manifest.json"):
        raise ValueError("Not this DEV snapshot")
    return d


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--freeze-dev", action="store_true")
    if parser.parse_args().freeze_dev:
        freeze()
    print("Verified DEV", len(verify()), read(DIR / "manifest.json")["counters"])
