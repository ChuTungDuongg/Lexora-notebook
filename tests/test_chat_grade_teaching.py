"""Only test checkpoint/provenance boundaries. No calls to a model."""

import json

import pytest

from scripts.chat_codex_cli import Pause
from scripts.chat_grade_teaching import batches, compare, recordings, replay


def test_comparison_counts_only_already_graded_pairs():
    result = compare(dict(a=True, b=False, c=True, d=False), dict(b=True, c=False, e=True))
    assert result == dict(matched=2, before=1, after=1, gained=["b"], lost=["c"])


def test_diagnostic_does_not_invoke_judge(tmp_path):
    assert batches(tmp_path, list("abcde"), 0) == ({}, {})
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("name", ["online-" + "a" * 32, "../practice-" + "a" * 32, "practice-short"])
def test_reject_non_trial_before_reading(name):
    with pytest.raises(ValueError, match="teaching trial"):
        recordings(name)


def test_replay_requires_matched_fixture_and_unique_events(tmp_path):
    blocks = [dict(kind="quick_check", data={})]
    item = dict(id="q0t0", expected_kind="quick_check", blocks=blocks)
    (tmp_path / "a.json").write_text(json.dumps(dict(turns=[dict(render_blocks=blocks)])))
    fixture = tmp_path / "display.json"
    fixture.write_text(json.dumps([item]))
    log = tmp_path / "browser.log"
    event = "RENDER_RESULT " + json.dumps(dict(id="q0t0", kind="quick_check", passed=True)) + "\n"
    log.write_text("")
    assert replay(tmp_path, ["a"]) == {"a": []}
    log.write_text(event)
    assert replay(tmp_path, ["a"])["a"][0]["index"] == 0
    log.write_text(event * 2)
    with pytest.raises(Pause, match="Unexpected"):
        replay(tmp_path, ["a"])
    fixture.write_text("[]")
    with pytest.raises(Pause, match="mismatch"):
        replay(tmp_path, ["a"])
