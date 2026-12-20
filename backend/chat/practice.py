"""Source-anchored cloze practice. The model selects spans, never supplies the answer key."""

import json
import re
from typing import Any

from pydantic import Field

from backend.retrieval.schemas import Identifier, Strict

from .lesson import Answer, Label, QuickCheck

Row = dict[str, Any]


class Exercise(Strict):
    source: Identifier
    answer: Label
    options: list[Label] = Field(min_length=2, max_length=6)


def aligned(c: Any, uid: str, hits: dict[str, Row]) -> dict[str, str]:
    """Use only the reader's completed unedited translations for exact authorized sentences."""
    eligible = {}
    for key, hit in hits.items():
        spans = hit.get("spans", [])
        if len(spans) == 1 and spans[0].get("source_sentence_id"):
            span = spans[0]
            eligible[key] = (
                hit["document_version_id"],
                span["block_id"],
                span["source_sentence_id"],
                hit["excerpt"],
            )
    if not eligible:
        return {}
    rows = c.execute(
        """SELECT DISTINCT ON (t.block_id) j.document_version_id, t.block_id, t.sentences_json
        FROM translated_blocks t JOIN translation_jobs j ON t.job_id=j.id
        WHERE j.owner_id=%s AND t.block_id=ANY(%s) AND j.target_language='vi'
        AND j.status='completed' AND j.is_simulated=0 AND t.edited_at IS NULL
        ORDER BY t.block_id,j.created_seq DESC""",
        (uid, list({x[1] for x in eligible.values()})),
    ).fetchall()
    lookup = {}
    for version, block, sentences in rows:
        for item in json.loads(sentences):
            if (
                item.get("document_version_id") == version
                and item.get("block_id") == block
                and not item.get("warnings")
                and 0 < len(item.get("target_text", "")) <= 1200
            ):
                lookup[version, block, item["source_sentence_id"], item["source_text"]] = item["target_text"]
    return {key: lookup[x] for key, x in eligible.items() if x in lookup}


def pattern(value: str) -> re.Pattern[str]:
    return re.compile(r"(?<!\w)" + re.escape(value) + r"(?!\w)", re.I)


def build_check(raw: Row, passages: dict[str, str], english: bool) -> Row:
    spec = Exercise.model_validate(raw)
    key = spec.source
    line = passages.get(key, "")
    if not 20 <= len(line) <= 310 or not line.isprintable():
        raise ValueError("Expected a short authorized sentence")
    phrase = spec.answer.strip()
    matches = list(pattern(phrase).finditer(line))
    if len(matches) != 1 or not phrase or len(line) - len(phrase) < 12:
        raise ValueError("Ambiguous target")
    gap = matches[0]
    prompt = line[: gap.start()] + "____" + line[gap.end() :]
    labels = [x.strip() for x in spec.options]
    correct = [i for i, label in enumerate(labels) if label.casefold() == phrase.casefold()]
    if len(correct) != 1:
        raise ValueError("Missing or duplicate answer")
    choices = []
    refs = [key]
    for i, label in enumerate(labels):
        if i != correct[0] and (
            pattern(label).search(line)
            or phrase.casefold() in label.casefold()
            or label.casefold() in phrase.casefold()
        ):
            raise ValueError("Unverified or ambiguous distractor")
        if i == correct[0]:
            feedback = f"The full sentence reads “{line}”" if english else f"Câu đầy đủ là “{line}”"
        else:
            others = [
                (k, s)
                for k, s in passages.items()
                if k != key
                and pattern(label).search(s)
                and 12 <= len(s) <= 310
                and s.isprintable()
                and not pattern(phrase).search(s)
            ]
            if not others:
                raise ValueError("Distractor must have independent evidence")
            other, excerpt = min(others, key=lambda pair: len(pair[1]))
            if other not in refs:
                refs.append(other)
            feedback = (
                f"Compare the context of “{label}” in this sentence. “{excerpt}”"
                if english
                else f"Thử đối chiếu ngữ cảnh của “{label}” trong câu này. “{excerpt}”"
            )
        choices.append(Answer(label=label, explanation=feedback))
    intro = (
        "Which phrase completes this quote?" if english else "Cụm nào điền đúng vào chỗ trống theo tài liệu?"
    )
    hint = (
        "Look at the context on either side of the gap."
        if english
        else "Đọc cả hai vế để xác định điều câu này đang mô tả."
    )
    return QuickCheck(question=f"{intro}\n“{prompt}”", hint=hint, answers=choices, correct=correct[0]).block(
        sources=refs
    )
