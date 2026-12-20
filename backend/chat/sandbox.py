"""API side of the job queue. This module never opens a runtime socket."""

import base64
import hashlib
import struct
import time
from typing import Annotated, Any, Literal

from pydantic import Field, FiniteFloat

from backend.retrieval.schemas import Strict

from .store import Row, fail


class ImageInput(Strict):
    data: str = Field(min_length=1, max_length=11184812)


Unit = Annotated[str, Field(min_length=1, max_length=30, pattern=r"^[\p{L}\p{N}%°./ -]+$")]
Number = Annotated[FiniteFloat, Field(ge=-1e12, le=1e12)]


class Compare(Strict):
    start: Number
    end: Number
    unit: Unit
    other_unit: Unit


class Summary(Strict):
    unit: Unit
    values: list[Number] = Field(min_length=1, max_length=100)


class Parallel(Strict):
    jobs: int = Field(ge=1, le=10000)
    workers: int = Field(ge=1, le=8)
    startup: int = Field(ge=0, le=1440)
    minutes: int = Field(ge=1, le=1440)


class ComparisonJob(Strict):
    task: Literal["compare_metrics"]
    parameters: Compare


class TableJob(Strict):
    task: Literal["summarize_table"]
    parameters: Summary


class SimulationJob(Strict):
    task: Literal["simulate_parallel_jobs"]
    parameters: Parallel


Analysis = Annotated[ComparisonJob | TableJob | SimulationJob, Field(discriminator="task")]


class Raster(Strict):
    data: str = Field(max_length=11184812)
    width: int = Field(gt=0, le=2048)
    height: int = Field(gt=0, le=2048)


class Comparison(Strict):
    delta: FiniteFloat
    percent: FiniteFloat | None
    unit: str


class Duration(Strict):
    minutes: int = Field(ge=1, le=14401440)


class Statistics(Strict):
    count: int = Field(ge=1, le=5000)
    mean: FiniteFloat
    unit: str


class Failure(Strict):
    error: Literal[
        "UNIT_MISMATCH", "INVALID_INPUT", "SANDBOX_TIMEOUT", "SANDBOX_UNAVAILABLE", "SANDBOX_LIMIT"
    ]


TASKS: dict[str, tuple[type[Strict], type[Strict]]] = {
    "inspect_image": (ImageInput, Raster),
    "compare_metrics": (Compare, Comparison),
    "simulate_parallel_jobs": (Parallel, Duration),
    "summarize_table": (Summary, Statistics),
}


def validate_output(task: str, result: Row, params: Row) -> Row:
    if "error" in result:
        return Failure.model_validate(result).model_dump()
    data = TASKS[task][1].model_validate(result).model_dump()
    if "unit" in params and params["unit"] != data.get("unit"):
        raise ValueError
    if task == "compare_metrics" and (
        params["unit"] != params["other_unit"] or (params["start"] == 0) != (data["percent"] is None)
    ):
        raise ValueError
    if task == "summarize_table" and data["count"] != len(params["values"]):
        raise ValueError
    if task == "inspect_image":
        raw = base64.b64decode(data["data"], validate=True)
        if (
            len(raw) > 8388608
            or not raw.startswith(b"\x89PNG\r\n\x1a\n")
            or raw[12:16] != b"IHDR"
            or raw[16:24] != struct.pack(">II", data["width"], data["height"])
        ):
            raise ValueError
    return data


def available(db: Any) -> bool:
    with db.connect() as c:
        return bool(
            c.execute("SELECT 1 FROM chat_job_worker WHERE heartbeat>%s", (int(time.time()) - 40,)).fetchone()
        )


def inspect(db: Any, uid: str, jid: str, raw: bytes) -> tuple[bytes, int, int]:
    from psycopg.types.json import Jsonb

    params = dict(data=base64.b64encode(raw).decode())
    with db.transaction() as c:
        c.execute(
            """INSERT INTO chat_jobs(id,owner_id,task,input,state,created_at) VALUES(%s,%s,'inspect_image',%s,'queued',%s)
            ON CONFLICT(id) DO NOTHING""",
            (jid, uid, Jsonb(params), int(time.time())),
        )
    result = wait_for_job(db, uid, jid, "inspect_image", params)
    return base64.b64decode(result["data"]), result["width"], result["height"]


def wait_for_job(db: Any, uid: str, jid: str, task: str, params: Row) -> Row:
    timeout = time.monotonic() + 36
    while time.monotonic() < timeout:
        with db.connect() as c:
            row = c.execute(
                "SELECT state,output FROM chat_jobs WHERE id=%s AND owner_id=%s AND task=%s", (jid, uid, task)
            ).fetchone()
            if not row or row[0] in ("failed", "cancelled"):
                raise fail("SANDBOX_UNAVAILABLE", 503)
            if row[0] == "done":
                result = validate_output(task, row[1], params)
                if "error" in result:
                    raise fail(result["error"], 422 if result["error"] == "INVALID_INPUT" else 503)
                return result
        time.sleep(0.12)
    with db.transaction() as c:
        c.execute(
            "UPDATE chat_jobs SET state='cancelled',input=NULL,output=NULL WHERE id=%s AND owner_id=%s",
            (jid, uid),
        )
    raise fail("SANDBOX_TIMEOUT", 503)


def fingerprint(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()
