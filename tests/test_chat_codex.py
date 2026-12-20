"""Local evaluator safeguards only. No candidate-quality claims."""

from contextlib import contextmanager

import pytest

from scripts import chat_codex_cli as cli
from scripts import chat_codex_judge as judge


@pytest.mark.parametrize(
    "auth,allowed,credits,remaining",
    [
        ("apiKey", True, False, 80),
        ("chatgpt", None, False, 80),
        ("chatgpt", False, False, 100),
        ("chatgpt", True, True, 65),
        ("chatgpt", True, False, 5),
        ("chatgpt", True, False, 8),
    ],
)
def test_guard_precedes_thread(monkeypatch, auth, allowed, credits, remaining):
    def send(method, params, i):
        if method == "account/read":
            return {"account": {"type": auth}}
        assert method == "account/rateLimits/read"
        return dict(
            ordinaryUsageAllowed=allowed,
            rateLimits=dict(
                primary=dict(usedPercent=100 - remaining, windowDurationMins=300, resetsAt=1),
                secondary=dict(usedPercent=0),
                credits=dict(hasCredits=credits, unlimited=False),
            ),
        )

    @contextmanager
    def fake():
        yield send, None, None

    monkeypatch.setattr(cli, "session", fake)
    with pytest.raises(cli.Pause):
        cli.examine([dict(id=str(i)) for i in range(5)], {})


def test_blind_packet_excludes_provider_and_review(tmp_path, monkeypatch):
    monkeypatch.setattr(judge, "LOCKED", tmp_path)
    folder = tmp_path / "synthetic"
    folder.mkdir()
    judge.save(folder / "input.json", dict(turns=["Một cộng một?"]))
    judge.save(folder / "oracle.json", dict(facts=["2"]))
    judge.save(
        tmp_path / "synthetic.json",
        dict(
            turns=[dict(reply="Luna 2", observed=dict(usage=900))],
            model="gpt-6-luna",
            prior="do not disclose",
            score=7,
        ),
    )
    payload = judge.packet("synthetic", tmp_path)
    assert payload["dialogue"][0]["actual"] == "[anonymous] 2"
    assert not any(word in str(payload) for word in ("Luna", "gpt-", "usage", "prior", "score"))


def test_pause_no_verdict(tmp_path, monkeypatch):
    def denied(cases, record):
        raise cli.Pause("reserve")

    monkeypatch.setattr(judge, "examine", denied)
    with pytest.raises(cli.Pause):
        judge.batch(tmp_path, "first", {str(i): {} for i in range(5)})
    assert not (tmp_path / "first.json").exists()
    assert len(list(tmp_path.glob("first-pause-*.json"))) == 1
