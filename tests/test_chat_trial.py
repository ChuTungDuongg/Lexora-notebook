"""Offline negative controls for the paired DEV check. No access to actual evaluation folders."""

import json

import pytest

from scripts import chat_pdf_trial as trial


@pytest.fixture
def example(tmp_path, monkeypatch):
    monkeypatch.setattr(trial, "DIR", tmp_path)
    folder = tmp_path / "artificial"
    folder.mkdir()
    snippets = ["Baseline: 30 percent", "Final: 42 percent"]
    truth = dict(
        missing=False,
        regions=[[dict(text=s, page=i + 1)] for i, s in enumerate(snippets)],
        evidence=[dict(document=i, text=s) for i, s in enumerate(snippets)],
    )
    (folder / "oracle.json").write_text(json.dumps(truth), encoding="utf8")
    turn = dict(
        reply="\n".join(snippets + ["Chênh lệch tuyệt đối = 12 điểm phần trăm."]),
        refs=[dict(document=i, page=i + 1, excerpt=s) for i, s in enumerate(snippets)],
    )
    return turn


def measure(turn):
    return trial.measure(
        "artificial",
        dict(turns=[turn]),
        {"artificial": dict(value="12", units=["điểm phần trăm", "percentage points"])},
    )


def test_pair_and_percentage_point_unit(example):
    assert measure(example) == dict(pair=True, delta=True)
    text = example["reply"]
    for wrong in ["12 percent", "12%", "13 điểm phần trăm", "12", "12 percentage points plus 20"]:
        example["reply"] = text.replace("12 điểm phần trăm", wrong)
        assert measure(example) == dict(pair=True, delta=False)
    example["reply"] = text + "\nAbsolute difference = 12 percentage points."
    assert not measure(example)["delta"]


def test_no_credit_for_missing_or_wrong_location(example):
    first, last = example["refs"]
    for bad in (
        [first],
        [last],
        [first, dict(last, page=1)],
        [dict(first, document=1), last],
        [first, last, dict(last, excerpt="New material")],
    ):
        assert measure(dict(example, refs=bad)) == dict(pair=False, delta=False)
    assert measure(dict(example, reply=example["reply"].split("\n")[-1])) == dict(pair=False, delta=False)
