from types import SimpleNamespace

import pytest

from scripts import reader_eval as runner
from scripts.reader_eval_runtime import validate_partial


def test_partial_case_accepts_only_a_settled_failed_prefix_and_never_invents_a_second_call():
    _, cases, _, _, _ = runner.suite()
    case = cases["R1-T10"]
    plan = dict(kind="live_reader", fingerprint="fp", provenance=dict(model="gpt-6-luna", prompt="p"))
    active = dict(case_id=case.id, fingerprint="fp")
    row = dict(
        conversation_id="chat",
        run_id="run",
        turn_id="user",
        body=case.turns[0].query,
        state="failed",
        model="gpt-6-luna",
        prompt_version="p",
        is_simulated=0,
        ledger_status="settled",
        attempt_status="settled",
        idempotent_run="run",
        final_usage=1,
        settled_tokens=45,
        verified_tokens=45,
        input_tokens=30,
        output_tokens=15,
        attempt_id="attempt",
        operation_id="op",
    )
    first = SimpleNamespace(run_id="run", turn_id="user", conversation_id="chat", status="failed")
    second = SimpleNamespace(index=2, run_id=None, turn_id="turn_2", status="error")
    obs = SimpleNamespace(kind="live_reader", fingerprint="fp", turns=[first, second])
    submitted = [dict(conversation="chat", prompt_digest=runner.fingerprint(case.turns[0].query))]
    validate_partial(plan, case, active, obs, submitted, [row])
    for changed in (dict(final_usage=0), dict(idempotent_run="other"), dict(verified_tokens=60)):
        with pytest.raises(ValueError, match="finalized usage"):
            validate_partial(plan, case, active, obs, submitted, [row | changed])
    second.run_id = "unreconciled"
    with pytest.raises(ValueError, match="unaccounted"):
        validate_partial(plan, case, active, obs, submitted, [row])
