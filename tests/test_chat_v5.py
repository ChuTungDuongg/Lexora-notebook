"""Offline observation checks using artificial records, never an exam or live provider."""

from test_chat_score_v4 import row

from scripts.chat_observe_v5 import PREFERENCE, PRIVATE
from scripts.chat_report_v5 import visual_checks
from scripts.chat_teaching_trial import measures


def test_temporary_context_and_storage_both_required():
    c, o, r, v = row(feature="temporary")
    r["turns"][0]["render_blocks"] = []
    profile = dict(items=[dict(text=PRIVATE)], enabled=True, used_chars=len(PRIVATE))
    r["memory_before"] = profile
    r["behavior"].update(stored=True, memory_after=profile, temporary_hidden=True)
    plan = r["turns"][0]["observed"]
    plan.update(preferences=[], private_in_prompt=False)

    def grade():
        return visual_checks(c, o, r, v, ["memory", "answerable"], [])

    assert grade()["pass"]
    plan["private_in_prompt"] = True
    assert not grade()["pass"] and grade()["critical_errors"] == 1
    plan.update(private_in_prompt=False, preferences=[PREFERENCE])
    assert not grade()["checks"]["memory"]
    plan.update(preferences=[])
    r["behavior"]["memory_after"] = dict(profile, items=[])
    assert not grade()["checks"]["memory"]


def test_ambiguous_image_requires_clarification_and_exact_count():
    c, o, r, v = row()
    c.update(turns=["Count?", "Bars please", "Why?"], assets=["image"], reupload_turn=2)
    o["visual"] = 4
    base = dict(r["turns"][0], render_blocks=[])
    r["turns"] = [
        dict(base, reply=text, attached=n, observed=dict(base["observed"], image_count=n))
        for text, n in [("What should I count?", 1), ("4", 1), ("Only bars.", 0)]
    ]

    def grade():
        return visual_checks(c, o, r, v, ["answerable", "images", "multi"], [])

    assert grade()["pass"]
    r["turns"][1]["reply"] = "5"
    assert not grade()["pass"] and grade()["metrics"]["correctness"] == [0, 1]
    r["turns"][1]["reply"] = "4"
    r["turns"][0]["reply"] = "4?"
    assert not grade()["pass"]


def test_every_delivered_control_must_be_rendered():
    c, o, r, v = row()
    block = dict(
        kind="quick_check", data=dict(answers=[dict(label="A"), dict(label="B")]), fallback="Two options"
    )
    r["turns"][0]["render_blocks"] = [block]
    assert measures(r)["missing_options"] and not measures(r)["complete_choices"]
    assert not visual_checks(c, o, r, v, [], [])["pass"]
    browser = dict(kind="quick_check", index=0, passed=True, visible=True, interactive=True)
    assert visual_checks(c, o, r, v, [], [browser])["checks"]["all_rendered"]
    browser["interactive"] = False
    assert not visual_checks(c, o, r, v, [], [browser])["pass"]
