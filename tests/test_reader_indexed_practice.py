from backend.chat.practice import build_practice, practice_bank


def test_model_selects_five_distinct_exact_source_sentences_without_retyping_them():
    texts = {
        "a": "The first meeting happens in April. The team records its notes on paper.",
        "b": "Only volunteers lead the interviews. A coordinator stores the consent forms.",
        "c": "The project uses a weekly checklist.",
    }
    inputs = [
        ("a", 0, "April", "September"),
        ("a", 1, "paper", "copper"),
        ("b", 0, "volunteers", "managers"),
        ("b", 1, "consent forms", "meeting agendas"),
        ("c", 0, "weekly checklist", "daily survey"),
    ]
    selections = [
        dict(source=key, sentence_index=index, answer=answer, options=[wrong, answer])
        for key, index, answer, wrong in inputs
    ]
    result = build_practice(selections, texts, list(texts), "mcq", 5, True)
    assert len(result) == len({row["block_id"] for row in result}) == 5
    assert [row["data"]["answers"][row["data"]["correct"]]["label"] for row in result] == [
        answer for _, _, answer, _ in inputs
    ]
    selections[-1]["sentence_index"] = 8
    assert len(build_practice(selections, texts, list(texts), "mcq", 5, True)) == 4


def test_quiz_bank_keeps_indices_and_citations_derive_from_authorized_selections():
    texts = {"source": "Overview. Only volunteers lead the interviews."}
    assert practice_bank(texts) == {"source": ["", "Only volunteers lead the interviews."]}
    entries = [
        dict(source="unknown", sentence_index=1, answer="volunteers", options=["volunteers", "managers"]),
        dict(source="source", sentence_index=0, answer="Overview", options=["Overview", "Summary"]),
        dict(source="source", sentence_index=1, answer="volunteers", options=["volunteers", "managers"]),
    ]
    rejected = {}
    result = build_practice(entries, texts, [], "mcq", 1, True, rejections=rejected)
    assert result[0]["citation_ids"] == ["source"]
    assert rejected == {"sentence_index": 1, "sentence_shape": 1}
