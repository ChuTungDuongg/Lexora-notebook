"""Real TCP API restart and independent CLI workers, all scoped to the disposable schema."""

import socket
import subprocess
import sys
import time
from contextlib import contextmanager

import httpx
import psycopg
from test_day05_acceptance_qa import login

from scripts.day07_fixture import make_fixture


@contextmanager
def api():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "lexora_web.app:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--no-access-log",
        ]
    )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=20) as client:
            for _ in range(150):
                assert proc.poll() is None
                try:
                    if client.get("/api/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            else:
                raise AssertionError("API unavailable")
            yield client
    finally:
        proc.terminate()
        proc.wait(timeout=20)


def test_http_upload_restart_and_open_again(web_database, tmp_path):
    path = tmp_path / "fixture.pdf"
    make_fixture(path)
    files = {"file": (path.name, path.read_bytes(), "application/pdf")}
    subprocess.run([sys.executable, "-m", "lexora_web.postgres", "seed"], check=True, timeout=30)
    with api() as client:
        headers = {"X-CSRF-Token": login(client, "minh.nguyen@lexora.local"), "Idempotency-Key": "e2e"}
        form = {"translation_context": "information_retrieval"}
        quote = client.post("/api/translation-estimate", headers=headers, files=files, data=form).json()
        assert quote["effective_context"] == "information_retrieval"
        form.update(
            translation_estimate_id=quote["estimate_id"], translation_confirmed="true", auto_translate="true"
        )
        res = client.post("/api/notebooks/nb_minh_science/documents", files=files, headers=headers, data=form)
        assert res.status_code == 202, res.text
        route = f"/api/document-versions/{res.json()['version_id']}/translation"
        cookies = client.cookies
        for kind in ("ingestion", "translation"):
            subprocess.run(
                [sys.executable, "-m", f"lexora_web.{kind}.worker", "--once"], check=True, timeout=45
            )
        read = client.get(route).json()
        assert read["job"]["status"] == "completed" and read["job"]["is_simulated"]
        assert read["job"]["estimated_tokens"] == quote["estimated_tokens"]
        sentences = [s for b in read["blocks"] for s in b["sentences"]]
        assert len(sentences) == 27
        assert all(s["precision"] == "sentence" for s in sentences)
        repeats = [s for s in sentences if s["source_text"] == "The result was unchanged."]
        assert len({s["source_sentence_id"] for s in repeats}) == 3
        assert repeats[0]["block_id"] == repeats[1]["block_id"]
        assert repeats[0]["rects"][0][2] < repeats[1]["rects"][0][0]
        assert repeats[2]["page_number"] == 2
        assert all(s["warnings"] == [] for s in repeats)
        before = client.get("/api/user/quota").json()["total"]
    with api() as client:
        client.cookies.update(cookies)
        assert client.get(route).json() == read
        assert client.get("/api/user/quota").json()["total"] == before
    with psycopg.connect(web_database) as conn:
        assert conn.execute("SELECT COUNT(DISTINCT kind) FROM worker_heartbeats").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM ai_operations").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM ai_attempts").fetchone()[0] == read["job"]["total_batches"]
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM token_ledger_entries WHERE entry_type='settle_plan'"
            ).fetchone()[0]
            == 1
        )
