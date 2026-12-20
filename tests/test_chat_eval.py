"""Independent artificial gate tests never touch the evaluation corpus."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from scripts.chat_eval import PROTOCOL, check_lock, claim_exam, read, score


def samples():
    p = read(PROTOCOL)
    rows = [
        dict(
            id=str(i),
            model="sample",
            simulated=False,
            status="ok",
            assertions_passed=True,
            critical_errors=0,
            rubric=dict.fromkeys(p["rubric"], 2),
            metrics={name: [1, 1] for name in p["minimum"]},
        )
        for i in range(300)
    ]
    return p, rows, {str(i): dict(group=i // 30 + 1) for i in range(300)}


def test_gate():
    p, rows, index = samples()
    assert not score(rows, index, "sample", p)["blockers"]
    for invalid in (rows[:-1], rows[1:] + rows[-1:]):
        with pytest.raises(ValueError):
            score(invalid, index, "sample", p)
    assert "candidate" in score(rows, index, "other", p)["blockers"]
    for row in rows[:7]:
        row["assertions_passed"] = False
    assert score(rows, index, "sample", p)["blockers"] == ["group"]
    rows[0]["critical_errors"] = 1
    rows[1]["simulated"] = True
    del rows[2]["rubric"]
    for row in rows:
        del row["metrics"]["precision"]
    assert {"safety", "candidate", "rubric", "precision"} <= set(score(rows, index, "sample", p)["blockers"])


def test_closed_by_default(tmp_path):
    with pytest.raises(ValueError, match="HELDOUT_LOCKED"):
        check_lock(tmp_path, read(PROTOCOL))

    def claim(_):
        try:
            claim_exam(tmp_path, {"version": "mini"})
        except FileExistsError:
            return False
        return True

    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(claim, range(2))) == 1
    with pytest.raises(FileExistsError):
        claim_exam(tmp_path, {})
