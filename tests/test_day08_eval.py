import copy
import shutil

import pytest

from backend.retrieval.keywords import direct_terms, expand, fuse, tokens


def test_rc2_expansion_preserves_vietnamese_diacritics():
    for word, wrong in (("tim", "violet"), ("bạn", "sold"), ("gia", "price"),
                        ("đồ", "red"), ("ống", "bees")):
        assert wrong not in expand(tokens(word), preserve_accents=True)
    assert expand(tokens("tím"), preserve_accents=True) == ["violet"]
    assert "wavelength" in expand(tokens("buoc song in a vacuum"), preserve_accents=True)
from scripts.day08_labels import ROOT, load, metrics, validate


def test_metric_contract():
    assert metrics([[["x"]], [["y"]]], [[], ["x"], [], [], [], [], ["y"]]) == dict(
        ranks=[2, 7], first=2, found=1, total=2, recall=0.5, rr=0.5, missing_at_5=[[["y"]]]
    )
    assert metrics([[["a", "b"], ["c"]]], [["a"], ["a", "c"], ["b"]])["ranks"] == [2]
    assert metrics([[["a", "b"]]], [["a"], ["b"]])["first"] == 2
    assert metrics([[["x"]]], [[]] * 10 + [["x"]])["rr"] == 0
    assert metrics([], [])["rr"] is None


def test_frozen(tmp_path):
    items, refs = load()
    assert len(items) == 24 and sum(x["group"] == "N" for x in items) == 6
    for i, k, bad in [
        (0, "id", "D02"),
        (0, "expected_answer", ""),
        (-1, "refusal_reason", ""),
        (1, "groups", [[["wrong"]]]),
        (2, "scope", []),
        (3, "revision", 2),
    ]:
        changed = copy.deepcopy(items)
        changed[i][k] = bad
        with pytest.raises(ValueError):
            validate(changed, refs)
    for k, bad in [("rects", []), ("page", 0)]:
        changed = copy.deepcopy(refs)
        changed[next(iter(refs))][k] = bad
        with pytest.raises(ValueError):
            validate(items, changed)
    shutil.copytree(ROOT, tmp_path / "copy")
    manifest = tmp_path / "copy/manifest.json"
    manifest.write_text(manifest.read_text().replace("ec947", "ec948"))
    with pytest.raises(ValueError):
        load(tmp_path / "copy")


def test_fusion():
    def item(key):
        return dict(
            order=key,
            document_version_id="v",
            page_number=1,
            spans=[dict(block_id=key, source_sentence_id=None)],
        )

    a, b, c = map(item, "abc")
    assert [x["order"] for x in fuse([[a, b, a], [c, b]], 5)] == ["b", "a", "c"]
    query = tokens("nhiệt độ tháng 8 và tháng 9 ở 12.5 mm")
    assert "8" not in direct_terms(query) and "12.5" in direct_terms(query)
    assert {"august", "september"} <= set(expand(query))
    assert tokens("Recall@5 -5 mg 1,500 USD 20%") == ["recall@5", "-5", "mg", "1,500", "usd", "20%"]
