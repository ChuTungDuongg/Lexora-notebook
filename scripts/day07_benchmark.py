"""Run only against a fresh disposable test database with test identities."""

import os
import statistics
import time

import pymupdf


def measure():
    from lexora_web.app import create_web_app
    from lexora_web.ingestion.worker import IngestionWorker
    from lexora_web.translation.worker import TranslationWorker

    if os.getenv("LEXORA_ENV") != "test" or os.getenv("LEXORA_AI_PROVIDER_MODE") != "mock":
        raise RuntimeError("Requires isolated mock test environment")
    state = create_web_app(seed_dev_data=True).state
    user = state.db.get_user_by_id("usr_lan")
    repo = state.ai_gateway.repo
    for n in range(50):
        op, _ = repo.reserve_operation(
            user,
            idempotency_key=str(n),
            operation_type="qa",
            request_fingerprint=str(n),
            model_id="lexora_ai",
            document_id="fixture",
            document_version_id="fixture",
            scope="document",
            estimated_tokens=2,
        )
        repo.release_operation(user.id, op["id"])
    durations = []
    for n in range(3):
        with pymupdf.open() as doc:
            for page_no in range(3):
                page = doc.new_page()
                for i in range(10):
                    page.insert_text((72, 70 + 55 * i), f"Value {n} was {i} mg. See page {page_no + 1}.")
            data = doc.tobytes()
        result = state.ingestion.upload(
            user,
            "nb_lan_econ",
            iter([data]),
            "bench.pdf",
            f"bench-{n}",
            "Benchmark",
            auto_translate=True,
            translation_confirmed=True,
        )
        IngestionWorker(state.db, state.library.storage).run(once=True)
        worker = TranslationWorker(state.db, state.settings, state.ai_gateway)
        start = time.perf_counter()
        assert worker.process_one_job()["status"] == "completed"
        durations.append(time.perf_counter() - start)
    print("mock median ms", statistics.median(durations) * 1000)
    version = result["version_id"]
    print("blocks", len(state.translation.read(user, version)["blocks"]))
    for name, query in [
        ("history", lambda: repo.list_operations(user.id)),
        ("read", lambda: state.translation.read(user, version)),
    ]:
        times = []
        for _ in range(20):
            start = time.perf_counter()
            query()
            times.append(time.perf_counter() - start)
        print(name, "median ms", statistics.median(times) * 1000)


if __name__ == "__main__":
    measure()
