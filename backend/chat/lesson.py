"""Data-only interactive lesson format, with server-verified selection anchors."""

import re
from typing import Annotated, Any, Literal, Self

from pydantic import Field, model_validator

from backend.retrieval.schemas import Strict

from .store import fail

Row = dict[str, Any]
Label = Annotated[str, Field(min_length=1, max_length=75)]
ChoiceText = Annotated[str, Field(min_length=1, max_length=240)]
Body = Annotated[str, Field(min_length=1, max_length=420)]
Index = Annotated[int, Field(ge=0, le=5, strict=True)]


def study_position(data: Row) -> tuple[int, int] | None:
    position = data.pop("lesson_index", None)
    total = data.pop("lesson_total", None)
    if position is total is None:
        return None
    if type(position) is not int or type(total) is not int or not 1 <= position <= total <= 8 or total == 1:
        raise ValueError("Invalid practice position")
    return position, total


def study_sources(ids: Any) -> list[str]:
    if (
        not isinstance(ids, list)
        or len(ids) > 6
        or not all(isinstance(i, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,160}", i) for i in ids)
        or len(set(ids)) != len(ids)
    ):
        raise ValueError("Invalid study reference")
    return ids


class Concept(Strict):
    label: Label
    text: Body
    example: Body


class Answer(Strict):
    label: ChoiceText
    explanation: Body


class OfferedChoice(Strict):
    choice_text: ChoiceText = Field(
        description="A short, complete choice. Include every requested part. Never a positional letter or number."
    )
    explanation: Body = Field(
        description="Feedback shown only after selection. Explain why this choice works or fails."
    )


class QuickCheck(Strict):
    """One self-check embedded in the same turn as the teaching text."""

    question: Body
    hint: Body
    answers: list[Answer] = Field(min_length=2, max_length=6)
    correct: Index

    @model_validator(mode="after")
    def validate_choices(self) -> Self:
        labels = {" ".join(a.label.split()).casefold() for a in self.answers}
        if self.correct >= len(self.answers) or len(labels) != len(self.answers) or "" in labels:
            raise ValueError("Invalid answers")
        parts = [self.question, self.hint, *(a.explanation for a in self.answers), *labels]
        if not all(p.strip() for p in parts) or any(
            re.search(r"[<>]|(?:javascript|data|file|https?):|[\x00-\x08\x0b-\x1f]", p, re.I) for p in parts
        ):
            raise ValueError("Expected plain text")
        return self

    @classmethod
    def from_response(cls, raw: Row) -> Self:
        answers = raw.get("answers")
        if isinstance(answers, list) and any(isinstance(a, dict) and "choice_text" in a for a in answers):
            choices = [OfferedChoice.model_validate(a) for a in answers]
            raw = dict(raw, answers=[dict(label=a.choice_text, explanation=a.explanation) for a in choices])
        return cls.model_validate(raw)

    def missing_choice_text(self) -> bool:
        # A real set of named alternatives may be defined in the question itself.
        labels = [a.label.strip().upper().rstrip(".)") for a in self.answers]
        if labels != [chr(65 + i) for i in range(len(labels))]:
            return False
        return not all(re.search(rf"(?<!\w){letter}(?!\w)", self.question) for letter in labels)

    def block(
        self,
        *,
        sources: list[str] | None = None,
        position: tuple[int, int] | None = None,
        mode: Literal["mcq", "cloze"] | None = None,
    ) -> Row:
        # The transcript and the next turn contain the question, not its solution.
        options = [f"{chr(65 + i)}. {a.label}" for i, a in enumerate(self.answers)]
        data = self.model_dump()
        if mode is not None:
            data["mode"] = mode
        if position:
            data.update(lesson_index=position[0], lesson_total=position[1])
        return dict(
            block_id=f"check_{position[0]}" if position else "check",
            kind="quick_check",
            schema_version=1,
            origin="source" if sources else "illustration",
            data=data,
            citation_ids=sources or [],
            fallback="\n".join([self.question, *options]),
        )

    @classmethod
    def from_block(cls, b: Row) -> Self:
        data = dict(b["data"])
        mode = data.pop("mode", None)
        if mode not in (None, "mcq", "cloze"):
            raise ValueError("Invalid practice mode")
        position = study_position(data)
        obj = cls.model_validate(data)
        if obj.block(sources=study_sources(b["citation_ids"]), mode=mode, position=position) != b:
            raise ValueError("Corrupt check")
        return obj

    def quote(self, value: Any) -> str:
        if value == "check_open":
            return str(self.block()["fallback"])
        if isinstance(value, str) and (match := re.fullmatch(r"check_([0-5])", value)):
            i = int(match[1])
            if i < len(self.answers):
                answer = self.answers[i]
                return f"{self.question} · {chr(65 + i)}. {answer.label} — {answer.explanation}"
        raise fail("INVALID_SELECTION", 422)


class Flashcard(Strict):
    front: Body
    back: Body
    hint: Body
    explanation: Body

    @model_validator(mode="after")
    def validate_text(self) -> Self:
        parts = (self.front, self.back, self.hint, self.explanation)
        if not all(p.strip() for p in parts) or any(
            re.search(r"[<>]|(?:javascript|data|file|https?):|[\x00-\x08\x0b-\x1f]", p, re.I) for p in parts
        ):
            raise ValueError("Expected plain text")
        return self

    def block(self, *, sources: list[str], position: tuple[int, int] | None = None) -> Row:
        data = self.model_dump()
        if position:
            data.update(lesson_index=position[0], lesson_total=position[1])
        return dict(
            block_id=f"card_{position[0] if position else 1}",
            kind="flashcard",
            schema_version=1,
            origin="source",
            data=data,
            citation_ids=sources,
            fallback=self.front,
        )

    @classmethod
    def from_block(cls, block: Row) -> Self:
        data = dict(block["data"])
        position = study_position(data)
        sources = study_sources(block["citation_ids"])
        card = cls.model_validate(data)
        if not sources or card.block(sources=sources, position=position) != block:
            raise ValueError("Corrupt flashcard")
        return card

    def quote(self, value: Any) -> str:
        if value == "card_front":
            return self.front
        if value in ("card_revealed", "card_again", "card_known"):
            return f"{self.front} · {self.back} — {self.explanation}"
        raise fail("INVALID_SELECTION", 422)


class Quiz(QuickCheck):
    review_level: Index


class Chart(Strict):
    jobs: int = Field(ge=1, le=10000, strict=True)
    minutes_per_job: int = Field(ge=1, le=1440, strict=True)
    startup_minutes: int = Field(ge=0, le=1440, strict=True)
    workers: int = Field(ge=1, le=8, strict=True)

    def duration(self, n: int) -> int:
        return self.startup_minutes + ((self.jobs + n - 1) // n) * self.minutes_per_job


class Lesson(Strict):
    title: Body
    intro: Body
    flow_title: Label
    pyramid_title: Label
    chart_title: Label
    entry: Label
    blocked: Label
    allowed: Label
    after: Body
    steps: list[Concept] = Field(min_length=2, max_length=6)
    levels: list[Concept] = Field(min_length=2, max_length=6)
    chart: Chart
    quiz: Quiz

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.quiz.review_level >= len(self.levels):
            raise ValueError("Invalid lesson target")
        for labels in ([x.label.strip().casefold() for x in group] for group in (self.steps, self.levels)):
            if not all(labels) or len(labels) != len(set(labels)):
                raise ValueError("Duplicate label")
        if re.search(r"[<>]|(?:javascript|data|file|https?):|\x00", self.model_dump_json(), re.I):
            raise ValueError("Plain text required")
        return self

    def block(self) -> Row:
        lines = [self.title, self.intro, self.flow_title, self.entry]
        lines.extend(f"{s.label} — {s.text} ({s.example})" for s in self.steps)
        lines.extend([self.blocked, self.allowed, self.after, self.pyramid_title])
        lines.extend(f"{s.label} — {s.text} ({s.example})" for s in self.levels)
        lines.extend(
            [
                self.chart_title,
                " · ".join(f"{n} worker = {self.chart.duration(n)} min" for n in range(1, 9)),
                self.quiz.question,
                " / ".join(a.label for a in self.quiz.answers),
            ]
        )
        return dict(
            block_id="lesson",
            kind="interactive_lesson",
            schema_version=1,
            origin="illustration",
            title=self.title,
            data=self.model_dump(exclude={"title"}),
            citation_ids=[],
            fallback="\n".join(lines),
        )

    def quote(self, value: Any) -> str:
        if not isinstance(value, str):
            raise fail("INVALID_SELECTION", 422)
        if match := re.fullmatch(r"flow_(entry|[0-5])_(ok|[0-5])", value):
            i = None if match[1] == "entry" else int(match[1])
            failed = None if match[2] == "ok" else int(match[2])
            if (i is None or i < len(self.steps)) and (failed is None or failed < len(self.steps)):
                result = self.allowed if failed is None else f"{self.steps[failed].label} ✕ · {self.blocked}"
                if i is None:
                    return f"{self.flow_title} · {self.entry} · {result}"
                step = self.steps[i]
                return f"{self.flow_title} · {step.label} — {step.text} {step.example} · {result}"
        if match := re.fullmatch(r"tier_([0-5])", value):
            i = int(match[1])
            if i < len(self.levels):
                level = self.levels[i]
                return f"{self.pyramid_title} · {level.label} — {level.text} {level.example}"
        if match := re.fullmatch(r"workers_([1-8])", value):
            n = int(match[1])
            c = self.chart
            return f"{self.chart_title} · {n} worker · {c.startup_minutes} + ⌈{c.jobs}/{n}⌉ × {c.minutes_per_job} = {c.duration(n)} min"
        if value == "quiz_open":
            return self.quiz.question + " " + self.quiz.hint
        if match := re.fullmatch(r"quiz_([0-5])", value):
            i = int(match[1])
            if i < len(self.quiz.answers):
                a = self.quiz.answers[i]
                return f"{self.quiz.question} · {a.label} — {a.explanation}"
        raise fail("INVALID_SELECTION", 422)

    @classmethod
    def from_block(cls, b: Row) -> Self:
        obj = cls.model_validate({"title": b["title"], **b["data"]})
        if obj.block() != b:
            raise ValueError("Corrupt lesson")
        return obj


def pipeline() -> Lesson:
    """An authored lesson based on the supplied Lexora example, not live CI status."""
    steps = [
        Concept(
            label="Unit Test",
            text="Kiểm tra riêng một hàm hoặc một quy tắc. Tách các dịch vụ khác ra để dễ tìm lỗi.",
            example="Tài khoản có 1.000 token, dùng 300 thì phải còn 700.",
        ),
        Concept(
            label="Integration Test",
            text="Kiểm tra các thành phần khi phối hợp với nhau. Từng hàm đúng vẫn có thể ghi sai dữ liệu khi ghép lại.",
            example="Gửi lại cùng yêu cầu dịch đến API. PostgreSQL chỉ được ghi một lần trừ token.",
        ),
        Concept(
            label="E2E",
            text="Thử toàn bộ hành trình như một người dùng thật, từ giao diện đến dữ liệu được lưu.",
            example="Đăng nhập, tải PDF, xác nhận dịch và bấm vào câu dịch để tìm đúng câu gốc.",
        ),
        Concept(
            label="Build Check",
            text="Thử tạo bản dựng từ mã nguồn và các phụ thuộc đã khai báo.",
            example="Phát hiện thư viện mà máy lập trình viên có nhưng máy dựng bản phát hành không có.",
        ),
    ]
    return Lesson(
        title="Khi nào một thay đổi được phép triển khai?",
        intro="Trong ví dụ này, cả bốn kiểm tra phải đạt trước khi nhóm có thể duyệt và gộp mã. Hãy thử gây lỗi ở một bước rồi quan sát đường đi tiếp theo.",
        flow_title="Quy trình CI/CD",
        pyramid_title="Tháp kiểm thử",
        chart_title="Thời gian CI theo số worker",
        entry="Mở Pull Request",
        blocked="Chặn gộp mã",
        allowed="Cho phép duyệt",
        after="Sau khi duyệt và gộp, quy trình phát hành có thể bắt đầu.",
        steps=steps,
        levels=steps[:3],
        chart=Chart(jobs=24, minutes_per_job=1, startup_minutes=2, workers=2),
        quiz=Quiz(
            question="Cần kiểm tra API và PostgreSQL phối hợp ra sao khi gửi lại cùng một yêu cầu. Chọn cách kiểm thử sát nhất.",
            hint="Xác định những thành phần nào cần chạy cùng nhau.",
            correct=1,
            review_level=1,
            answers=[
                Answer(
                    label="Unit Test",
                    explanation="Một hàm riêng lẻ chưa kiểm tra được kết nối thật với cơ sở dữ liệu.",
                ),
                Answer(
                    label="Integration Test",
                    explanation="Đúng rồi. Cho API ghi vào cơ sở dữ liệu thử và kiểm tra hai lần gửi cùng mã chỉ tạo một bút toán.",
                ),
                Answer(
                    label="E2E",
                    explanation="Thử cả giao diện cũng có thể phát hiện lỗi, nhưng bài này chỉ cần API và cơ sở dữ liệu.",
                ),
            ],
        ),
    )


def demo_requested(text: str) -> bool:
    return bool(
        re.search(r"\bci\s*[/ -]?\s*cd\b|\bcontinuous integration\b|\btích hợp liên tục\b", text, re.I)
    )


def use_offered_choices(schema: Row) -> None:
    schema["$defs"]["OfferedChoice"] = OfferedChoice.model_json_schema()
    schema["$defs"]["QuickCheck"]["properties"]["answers"]["items"] = {"$ref": "#/$defs/OfferedChoice"}


def include_schema(schema: Row, props: Row) -> None:
    for model in (QuickCheck, Lesson):
        definition = model.model_json_schema()
        schema["$defs"].update(definition.pop("$defs"))
        schema["$defs"][model.__name__] = definition
    use_offered_choices(schema)
    props["lesson"] = {
        "anyOf": [
            {"type": "null"},
            {"$ref": "#/$defs/QuickCheck"},
            {"type": "string", "enum": ["ci_pipeline"]},
            {"$ref": "#/$defs/Lesson"},
        ]
    }
    schema["required"].append("lesson")
