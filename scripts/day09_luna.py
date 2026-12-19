"""Opt-in local Market Days demo. Credentials are entered on this machine only."""

import http.client
import json
import os
import socket
import time
from dataclasses import replace
from typing import Any

from backend.ai.policy import resolve_model_spec
from backend.qa.evidence import error
from backend.qa.provider import Provider
from backend.qa.schemas import Question
from backend.qa.service import Questions

MODEL = resolve_model_spec("lexora_ai").model
CAP = 15000
CALLS = 3
KEY_NAME = "LEXORA_SERVER_LUNA_API_KEY"


def verify(key: str) -> str | None:
    if not key or not key.isascii() or any(ord(ch) < 33 or ord(ch) > 126 for ch in key):
        return "Khóa trống hoặc sai định dạng."
    conn = http.client.HTTPSConnection("api.openai.com", timeout=12)
    try:
        conn.request("GET", "/v1/models/" + MODEL, headers={"Authorization": "Bearer " + key})
        response = conn.getresponse()
        if response.status != 200:
            return {
                401: "Khóa không hợp lệ hoặc đã hết hạn.",
                403: "Khóa thiếu quyền xem model.",
                404: "Dự án chưa có quyền dùng Luna.",
            }.get(response.status, "Không kiểm tra được Luna. HTTP " + str(response.status))
        if json.loads(response.read(65536)).get("id") != MODEL:
            return "Mã model trả về không trùng cấu hình."
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        return "Không kết nối được tới OpenAI."
    finally:
        conn.close()
    return None


def prompt() -> str | None:
    import tkinter as tk
    from tkinter import messagebox, simpledialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    print("WAITING_FOR_LOCAL_KEY", flush=True)
    try:
        while True:
            value = simpledialog.askstring(
                "Lexora · API key",
                "Nhập OpenAI API key để kiểm tra quyền dùng " + MODEL + ".\n"
                "Chỉ dùng trong phiên này. Không lưu khóa vào tệp.\n"
                "Võ Lan · Market Days · tối đa 3 lượt, 15.000 token.\n"
                "Chỉ khi bạn hỏi trên Web mới gửi dữ liệu PDF mẫu.",
                show="*",
                parent=root,
            )
            if value is None:
                return None
            key = value.strip()
            failure = verify(key)
            if not failure:
                print("MODEL_VERIFIED", flush=True)
                return key
            print("MODEL_CHECK_FAILED", failure, flush=True)
            if not messagebox.askretrycancel("Lexora · API key", failure, parent=root):
                return None
    finally:
        root.destroy()


class MarketDemo(Questions):
    def ask(self, ctx: Any, q: Question, key: str) -> dict[str, Any]:
        if ctx.user.id != "usr_lan" or q.document_version_id != "ver_lan_market_v1":
            raise error("DEMO_MARKET_DAYS_ONLY", 403)
        return super().ask(ctx, q, key)


def enable(app: Any) -> None:
    qa = MarketDemo(app.state.ai_gateway, app.state.retrieval)
    qa.settings = replace(
        qa.settings,
        ai_provider_mode="luna",
        ai_luna_model_id=MODEL,
        ai_luna_model_verified=True,
        ai_online_budget_tokens=CAP,
    )
    qa.provider = Provider(qa.db, qa.settings)
    qa.max_online_requests = CALLS
    app.state.qa = qa


def main() -> None:
    import argparse

    from scripts.day09_demo import serve

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18119)
    args = parser.parse_args()
    key = prompt()
    if not key:
        print("CANCELLED", flush=True)
        return
    # Leave the running mock untouched until verification succeeds.
    for _ in range(600):
        with socket.socket() as sock:
            sock.settimeout(0.5)
            if sock.connect_ex(("127.0.0.1", args.port)) != 0:
                break
        time.sleep(1)
    else:
        raise SystemExit("Port still in use. No paid request sent.")

    def activate(app: Any) -> None:
        os.environ[KEY_NAME] = key
        enable(app)

    try:
        serve(args.port, empty=True, configure=activate)
    finally:
        os.environ.pop(KEY_NAME, None)


if __name__ == "__main__":
    main()
