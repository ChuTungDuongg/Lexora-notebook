"""Loopback demo on a disposable *_test schema, stopping with Ctrl+C."""

import os
import sys
import threading
from pathlib import Path

import pymupdf
import uvicorn

from scripts.day07_fixture import make_fixture
from scripts.day08_corpus import corpus


def main() -> None:
    from backend.ingestion.worker import IngestionWorker
    from backend.translation.worker import TranslationWorker

    os.environ["LEXORA_VISION_ENABLED"] = "1"
    with corpus() as (app, client, _):
        path = Path(app.state.library.storage.root) / "repeat.pdf"
        scan = "--scan" in sys.argv
        if scan:
            with pymupdf.open("docs/samples/market-days.pdf") as src, pymupdf.open() as doc:
                page = doc.new_page()
                page.insert_image(page.rect, pixmap=src[0].get_pixmap())
                doc.save(path)
        else:
            make_fixture(path)
        response = client.post(
            "/api/notebooks/nb_minh_science/documents",
            headers={"Idempotency-Key": "demo-07"},
            data={
                "title": "Vision Scan" if scan else "Repeated sentences",
                "auto_translate": "false" if scan else "true",
                "translation_confirmed": "true",
                "translation_context": "information_retrieval",
            },
            files={"file": (path.name, path.read_bytes(), "application/pdf")},
        )
        response.raise_for_status()
        stop = threading.Event()

        def jobs() -> None:
            ingestion = IngestionWorker(app.state.db, app.state.library.storage)
            translation = TranslationWorker(app.state.db, app.state.settings, app.state.ai_gateway)
            while not stop.wait(1):
                ingestion.run(once=True)
                translation.process_one_job()
                app.state.vision.recover()

        worker = threading.Thread(target=jobs)
        worker.start()
        try:
            uvicorn.run(app, host="127.0.0.1", port=18108, access_log=False, lifespan="off")
        finally:
            stop.set()
            worker.join()


if __name__ == "__main__":
    main()
