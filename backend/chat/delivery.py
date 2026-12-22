"""Track explicit answer components and preserve verified blocks during one repair."""

from typing import Literal

from pydantic import Field

from backend.retrieval.schemas import Strict

from .store import Row


class Target(Strict):
    id: int = Field(ge=1, le=12)
    goal: str = Field(min_length=2, max_length=140)
    format: Literal["claim", "quiz", "diagram", "follow_up", "study_plan", "supplemental"]
    unavailable: bool


def coverage(targets: list[Target], generated: dict[int, int], verified: dict[int, int]) -> list[Row]:
    return [
        dict(id=target.id, format=target.format, unavailable=target.unavailable,
             generated=generated.get(target.id, 0), validated=verified.get(target.id, 0))
        for target in targets
    ]


def missing(report: list[Row]) -> set[int]:
    return {row["id"] for row in report if not row["unavailable"]
            and (not row["validated"] or row["validated"] < row["generated"])}


def combine(previous: list[Row], additions: list[Row]) -> list[Row]:
    result = list(previous)
    keys = {(block["kind"], block["fallback"]) for block in result}
    ids = {block["block_id"] for block in result}
    for number, block in enumerate(additions, 1):
        key = (block["kind"], block["fallback"])
        if key in keys:
            continue
        if block["block_id"] in ids:
            if block["kind"] != "text":
                continue
            block = dict(block, block_id=f"repair-{number}-{block['block_id']}")
        keys.add(key)
        ids.add(block["block_id"])
        result.append(block)
    return result
