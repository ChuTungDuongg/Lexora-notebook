"""Run local synthetic chat, isolated workers and PostgreSQL. No paid model calls."""

import json
import os
import subprocess
import sys
import threading
import time
import unicodedata

import uvicorn
from psycopg.conninfo import conninfo_to_dict

from backend.ai.responses import Outcome, Usage
from backend.app import create_web_app
from backend.chat.content import ChatProvider
from backend.chat.service import recover
from backend.ingestion.worker import IngestionWorker
from backend.migrations import migrate
from backend.translation.worker import TranslationWorker
from scripts.day09_demo import index_samples


class DemoProvider(ChatProvider):
    """Local UI sample only. Real conversations and evaluation use ChatProvider."""

    def answer(self, body: bytes, attempt_id: str) -> Outcome:
        request = json.loads(body)
        if not request["model"].startswith("mock-"):
            raise RuntimeError("Demo is offline only")
        data = json.loads(request["input"])
        question = unicodedata.normalize("NFC", data["question"]).casefold()
        if (
            data["scoped"]
            or data.get("images")
            or data.get("visual")
            or "phân số" not in question
            or not any(word in question for word in ("đố", "luyện", "thực hành", "trắc nghiệm"))
        ):
            return super().answer(body, attempt_id)
        text = (
            "Chia một chiếc bánh thành **4 phần bằng nhau** rồi lấy 1 phần. Bạn vừa lấy **1/4** chiếc bánh. "
            "Số ở dưới cho biết cả chiếc bánh được chia thành bao nhiêu phần bằng nhau. "
            "Số ở trên cho biết bạn đã lấy mấy phần."
        )
        example = dict(
            question="Một thanh sô-cô-la có 8 ô bằng nhau. Bạn ăn 3 ô. Bạn đã ăn bao nhiêu phần thanh sô-cô-la?",
            hint="Đếm tất cả các ô trước, rồi đếm số ô đã ăn.",
            answers=[
                dict(label="5/8", explanation="Đó là phần còn lại. Câu hỏi hỏi phần bạn đã ăn."),
                dict(label="3/8", explanation="Có 8 ô bằng nhau và bạn đã ăn 3 ô, nên phần đã ăn là 3/8."),
                dict(label="8/3", explanation="Bạn đã đảo hai số. Tổng số ô của cả thanh nằm ở dưới."),
            ],
            correct=1,
        )
        raw = json.dumps(
            dict(route="direct", text=text, citations=[], next_action="teach", lesson=example),
            ensure_ascii=False,
        )
        return Outcome(Usage(len(body) // 4, len(raw.encode()) // 4, 0), raw)


def main() -> None:
    url = os.environ["LEXORA_DATABASE_URL"]
    info = conninfo_to_dict(url)
    if info.get("dbname") != "chat_test" or info.get("host") != "127.0.0.1" or info.get("port") != "15426":
        raise SystemExit("Requires local chat_test on port 15426")
    os.environ.update(
        LEXORA_ENV="test",
        LEXORA_COOKIE_SECURE="0",
        LEXORA_AI_PROVIDER_MODE="mock",
        LEXORA_AI_ONLINE_BUDGET_TOKENS="0",
        LEXORA_CHAT_ONLINE_BUDGET_TOKENS="0",
        LEXORA_CHAT_RESEARCH="fixture" if os.getenv("LEXORA_DEMO_MCP_FIXTURE") == "1" else "off",
        LEXORA_APP_BASE_URL="http://127.0.0.1:3126",
        LEXORA_CHAT_ENABLED="1",
        LEXORA_CHAT_MULTI_AGENT="1",
        LEXORA_VISION_ENABLED="0",
        LEXORA_AUTH_MODE="dev_idp",
    )
    migrate(url)
    app = create_web_app(seed_dev_data=True)
    app.state.chat.provider = DemoProvider(app.state.db, app.state.settings)
    ing = IngestionWorker(app.state.db, app.state.library.storage)
    trans = TranslationWorker(app.state.db, app.state.settings, app.state.ai_gateway)
    with app.state.db.transaction() as c:
        index_samples(c)
    stop = threading.Event()

    def jobs() -> None:
        next_recovery = 0.0
        while not stop.wait(0.5):
            ing.process_one_job()
            trans.process_one_job()
            if time.monotonic() >= next_recovery:
                recover(app.state.ai_gateway)
                app.state.qa.recover()
                next_recovery = time.monotonic() + 30

    worker = threading.Thread(target=jobs)
    worker.start()
    sandbox = None
    try:
        if app.state.settings.chat_sandbox:
            sandbox = subprocess.Popen([sys.executable, "-m", "backend.chat.worker"])
        uvicorn.run(app, host="127.0.0.1", port=8126, access_log=False, lifespan="off")
    finally:
        stop.set()
        worker.join()
        if sandbox:
            sandbox.terminate()
            sandbox.wait()
        app.state.db.close()


if __name__ == "__main__":
    main()
