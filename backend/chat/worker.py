"""Trusted local dispatcher. No Docker privileges are needed by the web process."""

import argparse
import contextlib
import json
import subprocess
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import uuid4

from psycopg.types.json import Jsonb

from backend.config import WebSettings
from backend.database import LexoraDatabase

from .sandbox import TASKS, validate_output
from .store import event

IMAGE = "lexora-chat-job:1"
PROFILE = [
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--cpus=1",
    "--memory=512m",
    "--memory-swap=512m",
    "--pids-limit=64",
    "--ipc=none",
    "--user=65532:65532",
    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m",
    "--log-driver=none",
]


def run(task: str, parameters: dict[str, Any], cancelled: Callable[[], bool] | None = None) -> dict[str, Any]:
    if task not in TASKS:
        raise ValueError("Unsupported task")
    data = TASKS[task][0].model_validate(parameters).model_dump()
    raw = json.dumps(dict(task=task, parameters=data), allow_nan=False).encode()
    if len(raw) > 12000000:
        raise ValueError("Input too large")
    name = "lexora-chat-" + uuid4().hex
    try:
        command = ["docker", "run", "--pull=never", "--rm", "-i", "--name", name, *PROFILE, IMAGE]
        with (
            subprocess.Popen(
                command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
            ) as result,
            ThreadPoolExecutor(1) as pool,
        ):
            io = pool.submit(result.communicate, raw)
            deadline = time.monotonic() + 30
            try:
                while not io.done():
                    if time.monotonic() >= deadline:
                        return {"error": "SANDBOX_TIMEOUT"}
                    if cancelled and cancelled():
                        return {"error": "SANDBOX_UNAVAILABLE"}
                    try:
                        io.result(timeout=0.2)
                    except TimeoutError:
                        continue
                output, _ = io.result()
            finally:
                if result.poll() is None:
                    result.kill()
        if result.returncode == 137:
            return {"error": "SANDBOX_LIMIT"}
        if result.returncode:
            return {"error": "SANDBOX_UNAVAILABLE"}
        if len(output) > (12000000 if task == "inspect_image" else 2097152):
            return {"error": "SANDBOX_LIMIT"}
        return validate_output(task, json.loads(output), data)
    except subprocess.TimeoutExpired:
        return {"error": "SANDBOX_TIMEOUT"}
    except (OSError, ValueError):
        return {"error": "SANDBOX_UNAVAILABLE"}
    finally:
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=5, check=False)


def process(db: LexoraDatabase) -> bool:
    now = int(time.time())
    with db.transaction() as c:
        c.execute(
            "INSERT INTO chat_job_worker VALUES(true,%s) ON CONFLICT(singleton) DO UPDATE SET heartbeat=EXCLUDED.heartbeat",
            (now,),
        )
        c.execute("DELETE FROM chat_jobs WHERE created_at<=%s", (now - 90,))
        row = c.execute(
            """UPDATE chat_jobs SET state='running' WHERE id=(SELECT id FROM chat_jobs WHERE state='queued'
           AND created_at>%s ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id,task,input""",
            (now - 35,),
        ).fetchone()
        if not row:
            return False
    if row[1] != "inspect_image":
        # Release the job lock before locking its run. Cancellation locks the run first.
        with db.transaction() as c:
            if c.execute(
                "SELECT id FROM chat_runs WHERE id=%s AND state='running' FOR NO KEY UPDATE",
                (row[0],),
            ).fetchone():
                event(c, row[0], "analysis.started")

    def cancelled() -> bool:
        with db.connect() as c:
            return not c.execute(
                "SELECT 1 FROM chat_jobs WHERE id=%s AND state='running'", (row[0],)
            ).fetchone()

    start = time.monotonic()
    try:
        out = run(row[1], row[2], cancelled)
    except (ValueError, TypeError):
        out = {"error": "INVALID_INPUT"}
    with db.transaction() as c:
        c.execute(
            """UPDATE chat_jobs SET state='done',input=NULL,output=%s,elapsed_ms=%s WHERE id=%s AND state='running'""",
            (Jsonb(out), int((time.monotonic() - start) * 1000), row[0]),
        )
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    result = run("compare_metrics", dict(start=120, end=150, unit="giỏ", other_unit="giỏ"))
    if result != dict(delta=30, percent=25, unit="giỏ"):
        raise SystemExit("SANDBOX_UNAVAILABLE")
    if args.self_test:
        print(result)
        return
    settings = WebSettings.from_env()
    if not settings.chat_sandbox:
        raise SystemExit("SANDBOX_DISABLED")
    db = LexoraDatabase(settings.database_url)
    try:
        import psycopg

        with psycopg.connect(settings.database_url, autocommit=True) as leader:
            lock = leader.execute("SELECT pg_try_advisory_lock(726,hashtext(current_schema()))").fetchone()
            if not lock or not lock[0]:
                raise SystemExit("Worker already running")
            try:
                while True:
                    # Different schemas keep separate queues but share one local runtime slot.
                    leader.execute("SELECT pg_advisory_lock(727,1)")
                    try:
                        done = process(db)
                    finally:
                        leader.execute("SELECT pg_advisory_unlock(727,1)")
                    if not done:
                        time.sleep(0.25)
            finally:
                with db.transaction() as c:
                    c.execute("DELETE FROM chat_job_worker")
    finally:
        db.close()


if __name__ == "__main__":
    main()
