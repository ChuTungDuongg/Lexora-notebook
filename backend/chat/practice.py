"""Source-anchored cloze practice. The model selects spans, never supplies the answer key."""

import json
import re
from typing import Any, Literal

from pydantic import Field

from backend.retrieval.keywords import fold
from backend.retrieval.schemas import Identifier, Strict
from backend.translation.sentences import split_sentences

from .lesson import Answer, Flashcard, Label, QuickCheck

Row = dict[str, Any]
PracticeMode = Literal["mcq", "cloze", "flashcard"]
MAX_EXERCISES = 8
_NUMBER_WORDS = {
    "mot": 1,
    "hai": 2,
    "ba": 3,
    "bon": 4,
    "nam": 5,
    "sau": 6,
    "bay": 7,
    "tam": 8,
    "chin": 9,
    "muoi": 10,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}
_COUNT = re.compile(
    r"\b(\d{1,4}|" + "|".join(_NUMBER_WORDS) + r")\s+"
    r"(?:(?:multiple[- ]choice|practice|fill[- ]in[- ]the[- ]blank)\s+)?"
    r"(?:cau|the(?: lat)?|questions?|quizzes|items?|flash\s*cards?|exercises?)\b"
)


def practice_request(question: str) -> tuple[PracticeMode, int] | None:
    text = fold(question)
    if re.search(
        r"\b(?:no quiz|without (?:a )?quiz|(?:do not|don't) (?:give|make|create) .*?quiz|"
        r"(?:dung|khong can) (?:tao|lam|cho).*?(?:quiz|trac nghiem|the lat))\b",
        text,
    ):
        return None
    if not re.search(
        r"\b(?:quiz(?:zes)?|trac nghiem|dien khuyet|dien vao cho trong|tu dien|the lat|"
        r"flash\s*cards?|cau (?:kiem tra|hoi on tap|hoi chon dap an)|"
        r"do (?:toi|minh|em)|hoi (?:toi|minh|em) .{0,24} cau|"
        r"practice (?:questions?|exercises?)|multiple[- ]choice questions?|fill[- ]in[- ]the[- ]blank|"
        r"ask me (?:one|two|three|four|five|six|seven|eight|\d+) questions?)\b",
        text,
    ):
        return None
    mode: PracticeMode = "mcq"
    if re.search(r"\b(?:the lat|flash\s*cards?)\b", text):
        mode = "flashcard"
    elif re.search(r"\b(?:dien khuyet|dien vao cho trong|tu dien|fill[- ]in[- ]the[- ]blank)\b", text):
        mode = "cloze"
    match = _COUNT.search(text)
    if match:
        token = match[1]
        count = int(token) if token.isdecimal() else _NUMBER_WORDS[token]
        return (mode, count) if count else None
    return mode, 3 if mode == "flashcard" else 1


class Exercise(Strict):
    source: Identifier
    answer: Label
    options: list[Label] = Field(min_length=2, max_length=6)


class StudyItem(Strict):
    source: Identifier
    sentence: str = Field(min_length=20, max_length=310)
    answer: Label
    options: list[Label] = Field(max_length=6)


class IndexedStudyItem(Strict):
    source: Identifier
    sentence_index: int = Field(ge=0)
    answer: Label
    options: list[Label] = Field(max_length=6)


def practice_sentences(text: str) -> list[str]:
    line = " ".join(text.split())
    return [line[start:end] for start, end in split_sentences(line)]


def eligible_sentence(line: str) -> bool:
    return 20 <= len(line) <= 310 and line.rstrip('”’")]').endswith((".", "!", "?", "。", "！", "？"))


def practice_bank(passages: dict[str, str]) -> dict[str, list[str]]:
    return {
        key: [line if eligible_sentence(line) else "" for line in practice_sentences(text)]
        for key, text in passages.items()
    }


def aligned(c: Any, uid: str, hits: dict[str, Row], *, whole_blocks: bool = False) -> dict[str, str]:
    """Use only the reader's completed unedited translations of authorized text."""
    eligible = {}
    for key, hit in hits.items():
        spans = hit.get("spans", [])
        if len(spans) == 1 and (
            spans[0].get("source_sentence_id") or whole_blocks and spans[0].get("precision") == "block"
        ):
            span = spans[0]
            eligible[key] = (
                hit["document_version_id"],
                span["block_id"],
                span.get("source_sentence_id"),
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
    full = {}
    for version, block, sentences in rows:
        items = json.loads(sentences)
        approved = [
            item
            for item in items
            if item.get("document_version_id") == version
            and item.get("block_id") == block
            and not item.get("warnings")
            and 0 < len(item.get("target_text", "")) <= 1200
        ]
        for item in approved:
            lookup[version, block, item["source_sentence_id"], item["source_text"]] = item["target_text"]
        if whole_blocks and items and len(approved) == len(items):
            full[version, block] = items
    for version, block, sentence, text in eligible.values():
        items = full.get((version, block))
        if (
            sentence is None
            and items
            and [item["source_text"] for item in items]
            == [text[start:end] for start, end in split_sentences(text)]
        ):
            target = " ".join(item["target_text"] for item in items)
            if len(target) <= 2400:
                lookup[version, block, None, text] = target
    return {key: lookup[x] for key, x in eligible.items() if x in lookup}


def pattern(value: str) -> re.Pattern[str]:
    return re.compile(r"(?<!\w)" + re.escape(value) + r"(?!\w)", re.I)


def gap_in(line: str, phrase: str) -> str:
    if not 20 <= len(line) <= 310 or not line.isprintable():
        raise ValueError("Expected a short authorized sentence")
    matches = list(pattern(phrase).finditer(line))
    if len(matches) != 1 or not phrase or len(line) - len(phrase) < 12:
        raise ValueError("Ambiguous target")
    gap = matches[0]
    return line[: gap.start()] + "____" + line[gap.end() :]


def make_check(
    key: str,
    line: str,
    phrase: str,
    labels: list[str],
    evidence: list[tuple[str, str]],
    english: bool,
    *,
    authored_options: bool = False,
) -> tuple[QuickCheck, list[str]]:
    prompt = gap_in(line, phrase)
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
                for k, s in evidence
                if s != line
                and pattern(label).search(s)
                and 12 <= len(s) <= 310
                and s.isprintable()
                and not pattern(phrase).search(s)
            ]
            if not others and not authored_options:
                raise ValueError("Distractor must have independent evidence")
            if others:
                other, excerpt = min(others, key=lambda pair: len(pair[1]))
                if other not in refs:
                    refs.append(other)
                feedback = (
                    f"Compare the context of “{label}” in this sentence. “{excerpt}”"
                    if english
                    else f"Thử đối chiếu ngữ cảnh của “{label}” trong câu này. “{excerpt}”"
                )
            else:
                feedback = (
                    "This option does not complete the source quote. Try again or inspect the citation."
                    if english
                    else "Phương án này chưa khớp với câu gốc. Bạn có thể thử lại hoặc mở nguồn để đối chiếu."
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
    return QuickCheck(question=f"{intro}\n“{prompt}”", hint=hint, answers=choices, correct=correct[0]), refs


def build_check(raw: Row, passages: dict[str, str], english: bool) -> Row:
    spec = Exercise.model_validate(raw)
    check, refs = make_check(
        spec.source,
        passages.get(spec.source, ""),
        spec.answer.strip(),
        [option.strip() for option in spec.options],
        [(k, text) for k, text in passages.items() if k != spec.source],
        english,
    )
    return check.block(sources=refs)


def build_practice(
    raw: Any,
    passages: dict[str, str],
    keys: list[str],
    mode: PracticeMode,
    count: int,
    english: bool,
    *,
    rejections: dict[str, int] | None = None,
) -> list[Row]:
    if not isinstance(raw, list) or len(raw) > MAX_EXERCISES:
        return []
    sentences = {key: practice_sentences(text) for key, text in passages.items()}
    evidence = [(key, line) for key, lines in sentences.items() for line in lines]
    authorized_sentences = set(evidence)
    prepared: list[tuple[QuickCheck | Flashcard, list[str]]] = []
    used_sentences, used_answers = set(), set()

    def reject(reason: str) -> None:
        if rejections is not None:
            rejections[reason] = rejections.get(reason, 0) + 1

    for entry in raw:
        if len(prepared) >= min(count, MAX_EXERCISES):
            break
        try:
            indexed = isinstance(entry, dict) and "sentence_index" in entry
            if indexed:
                item = IndexedStudyItem.model_validate(entry)
                lines = sentences.get(item.source, [])
                if item.sentence_index >= len(lines):
                    reject("sentence_index")
                    continue
                line = lines[item.sentence_index]
                if not eligible_sentence(line):
                    reject("sentence_shape")
                    continue
            else:
                item = StudyItem.model_validate(entry)
                line = " ".join(item.sentence.split())
            answer = item.answer.strip()
            if (not indexed and item.source not in keys) or (item.source, line) not in authorized_sentences:
                reject("source")
                continue
            if line.casefold() in used_sentences or answer.casefold() in used_answers:
                reject("duplicate")
                continue
            try:
                gap_in(line, answer)
            except ValueError:
                reject("answer_span")
                continue
            if mode == "flashcard":
                if item.options:
                    reject("flashcard_options")
                    continue
                card = Flashcard(
                    front="“" + gap_in(line, answer) + "”",
                    back=answer,
                    hint="Read both sides of the blank." if english else "Đọc ngữ cảnh ở hai bên chỗ trống.",
                    explanation=line,
                )
                prepared.append((card, [item.source]))
            else:
                prepared.append(
                    make_check(
                        item.source,
                        line,
                        answer,
                        [label.strip() for label in item.options],
                        evidence,
                        english,
                        authored_options=indexed,
                    )
                )
            used_sentences.add(line.casefold())
            used_answers.add(answer.casefold())
        except ValueError:
            reject("schema_or_options")
            continue
    blocks = []
    for index, (item, refs) in enumerate(prepared, 1):
        position = (index, len(prepared)) if len(prepared) > 1 else None
        blocks.append(
            item.block(sources=refs, position=position)
            if isinstance(item, Flashcard)
            else item.block(sources=refs, position=position, mode="cloze" if mode == "cloze" else "mcq")
        )
    return blocks
