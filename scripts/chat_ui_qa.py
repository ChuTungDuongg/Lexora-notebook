"""Disposable browser QA server. Local demo users, fixed tool proposals and zero paid requests."""

import json
import os
from unittest.mock import patch

from backend.ai.responses import Outcome, Usage
from backend.chat.content import ChatProvider
from scripts.chat_demo import main
from scripts.day08_corpus import isolated

# Explicit synthetic probes for exercising controls. Never installed in the product or scored runs.
PROPOSALS = {
    "QA:compare": ("calculate", {"task": "compare_metrics", "numbers": [75, 90], "unit": "cuốn"}),
    "QA:keywords": ("search_consent", {"query": "urban trees"}),
    "QA:draft": ("draft_feedback", {}),
}
original = ChatProvider.answer


def fixture(self: ChatProvider, body: bytes, attempt_id: str) -> Outcome:
    request = json.loads(body)
    if not request["model"].startswith("mock-"):
        raise RuntimeError("Mock only")
    item = PROPOSALS.get(json.loads(request["input"])["question"])
    if not item:
        return original(self, body, attempt_id)
    action, args = item
    raw = json.dumps(
        dict(
            route="direct", text="Đề xuất thử nghiệm cục bộ", citations=[], next_action=action, arguments=args
        ),
        ensure_ascii=False,
    )
    return Outcome(Usage(len(body) // 4, len(raw.encode()) // 4, 0), raw)


if __name__ == "__main__":
    with isolated(), patch.object(ChatProvider, "answer", fixture):
        os.environ.update(LEXORA_CHAT_SANDBOX="1", LEXORA_DEMO_MCP_FIXTURE="1")
        main()
