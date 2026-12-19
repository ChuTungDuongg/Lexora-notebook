"""Local mock API and both workers. No dev data or external requests."""

import argparse
import hashlib
import os
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

import uvicorn
from fastapi.testclient import TestClient

from scripts.day07_fixture import make_fixture
from scripts.day08_corpus import isolated, populate


def index_samples(c: Any) -> None:
    """Seed fixtures predate extraction. Only enqueue known, unchanged sample PDFs."""
    for version, path, suffix in (
        ("ver_lan_market_v1", "docs/samples/market-days.pdf", b""),
        ("ver_minh_light_v1", "sample.pdf", b""),
        ("ver_minh_light_v2", "sample.pdf", b"\n% lexora-revision-v2\n"),
    ):
        expected = hashlib.sha256(Path(path).read_bytes() + suffix).hexdigest()
        now = int(time.time())
        c.execute(
            """INSERT INTO ingestion_jobs
            (id,owner_id,document_version_id,status,total_pages,created_at,updated_at)
            SELECT %s,v.owner_id,v.id,'queued',v.page_count,%s,%s FROM document_versions v
            WHERE v.id=%s AND v.content_hash=%s AND v.status='ready' AND NOT EXISTS
            (SELECT FROM document_pages p WHERE p.document_version_id=v.id)
            ON CONFLICT (document_version_id) DO NOTHING""",
            ("job_" + uuid.uuid4().hex, now, now, version, expected),
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--empty", action="store_true")
    parser.add_argument("--port", type=int, default=18119)
    args = parser.parse_args()
    serve(args.port, args.empty)


def serve(port: int, empty: bool, configure: Callable[[Any], None] | None = None) -> None:
    os.environ.update(LEXORA_VISION_ENABLED="0", LEXORA_APP_BASE_URL="http://127.0.0.1:3109")
    with isolated():
        from backend.app import create_web_app
        from backend.ingestion.worker import IngestionWorker
        from backend.translation.worker import TranslationWorker

        subprocess.run([sys.executable, "-m", "backend.postgres", "migrate"], check=True)
        app = create_web_app(seed_dev_data=True)
        with TestClient(app) as client:
            if not empty:
                populate(app, client)
                path = Path(app.state.library.storage.root) / "repeat.pdf"
                make_fixture(path)
                client.post(
                    "/api/notebooks/nb_minh_science/documents",
                    headers={"Idempotency-Key": "repeat"},
                    data={
                        "title": "Repeated sentences",
                        "auto_translate": "true",
                        "translation_confirmed": "true",
                    },
                    files={"file": (path.name, path.read_bytes(), "application/pdf")},
                ).raise_for_status()
            ingestion = IngestionWorker(app.state.db, app.state.library.storage)
            translation = TranslationWorker(app.state.db, app.state.settings, app.state.ai_gateway)
            with app.state.db.transaction() as c:
                index_samples(c)
            if configure:
                configure(app)
            stop = threading.Event()

            def jobs() -> None:
                while not stop.wait(0.5):
                    ingestion.process_one_job()
                    translation.process_one_job()
                    app.state.qa.recover()

            worker = threading.Thread(target=jobs)
            worker.start()
            try:
                uvicorn.run(app, host="127.0.0.1", port=port, access_log=False, lifespan="off")
            finally:
                stop.set()
                worker.join()


if __name__ == "__main__":
    main()
