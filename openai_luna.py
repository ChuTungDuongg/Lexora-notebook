"""Small, stateless Responses API adapter for the desktop translation worker."""

from __future__ import annotations

import http.client
import json
import time


MODEL = "gpt-6-luna"
_FORMAT = {
    "type": "json_schema",
    "name": "translations",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "translations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"id": {"type": "string"}, "vi": {"type": "string"}},
                    "required": ["id", "vi"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["translations"],
        "additionalProperties": False,
    },
}
_MESSAGES = {
    "invalid_key": "Khóa API OpenAI không hợp lệ. Hãy kiểm tra hoặc thay khóa.",
    "access_denied": "OpenAI từ chối truy cập. Hãy kiểm tra quyền của khóa API và dự án.",
    "model_unavailable": "Dự án OpenAI chưa có quyền dùng GPT-6 Luna hoặc mô hình không khả dụng.",
    "quota": "Đã hết hạn mức API. Hãy kiểm tra số dư và giới hạn chi tiêu của dự án OpenAI.",
    "rate_limit": "OpenAI đang giới hạn số yêu cầu. Vui lòng thử lại sau.",
    "timeout": "Quá thời gian chờ OpenAI phản hồi. Vui lòng thử lại.",
    "network": "Không kết nối được với OpenAI. Hãy kiểm tra kết nối mạng.",
    "server": "Dịch vụ OpenAI tạm thời không khả dụng. Vui lòng thử lại sau.",
    "bad_request": "OpenAI không chấp nhận yêu cầu dịch.",
    "refused": "GPT-6 Luna từ chối dịch nội dung này.",
    "incomplete": "GPT-6 Luna chưa dịch đủ các đoạn trong yêu cầu.",
    "invalid_response": "Bản dịch từ GPT-6 Luna có định dạng không hợp lệ.",
}


class LunaError(Exception):
    """Only display local messages, never upstream error bodies or headers."""

    def __init__(self, code: str, message: str | None = None):
        self.code = code
        super().__init__(message or _MESSAGES.get(code, "Không thể dịch bằng GPT-6 Luna."))


def _unique_object(pairs: list[tuple]) -> dict:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return obj


def _parse(raw: str | bytes) -> dict:
    try:
        obj = json.loads(raw, object_pairs_hook=_unique_object)
    except (ValueError, RecursionError):
        raise LunaError("invalid_response") from None
    if not isinstance(obj, dict):
        raise LunaError("invalid_response")
    return obj


def _translations(response: dict, ids: list[str]) -> dict[str, str]:
    if response.get("status") == "incomplete" or response.get("incomplete_details"):
        raise LunaError("incomplete")
    if response.get("status") != "completed" or response.get("error") is not None:
        raise LunaError("invalid_response")
    output = response.get("output")
    if not isinstance(output, list):
        raise LunaError("invalid_response")
    texts = []
    for item in output:
        if not isinstance(item, dict):
            raise LunaError("invalid_response")
        if item.get("type") == "reasoning":
            continue
        parts = item.get("content")
        if item.get("type") != "message" or not isinstance(parts, list) or not parts:
            raise LunaError("invalid_response")
        if item.get("status", "completed") != "completed":
            raise LunaError("incomplete")
        for part in parts:
            if not isinstance(part, dict):
                raise LunaError("invalid_response")
            if part.get("type") == "refusal":
                raise LunaError("refused")
            if part.get("type") != "output_text" or not isinstance(part.get("text"), str):
                raise LunaError("invalid_response")
            texts.append(part["text"])
    if len(texts) != 1:
        raise LunaError("invalid_response")
    result = _parse(texts[0])
    if set(result) != {"translations"} or not isinstance(result["translations"], list):
        raise LunaError("invalid_response")
    expected = set(ids)
    translated = {}
    for record in result["translations"]:
        if not isinstance(record, dict) or set(record) != {"id", "vi"}:
            raise LunaError("invalid_response")
        key, text = record["id"], record["vi"]
        if not isinstance(key, str) or key not in expected or key in translated:
            raise LunaError("invalid_response")
        if not isinstance(text, str) or not text.strip():
            raise LunaError("invalid_response")
        translated[key] = text.strip()
    if translated.keys() != expected:
        raise LunaError("incomplete")
    return translated


def _error_code(status: int, raw: bytes) -> str:
    try:
        error = _parse(raw).get("error")
    except LunaError:
        error = None
    if isinstance(error, dict):
        if error.get("code") in ("insufficient_quota", "billing_hard_limit_reached") or (
            error.get("type") == "insufficient_quota"
        ):
            return "quota"
        if error.get("code") == "model_not_found":
            return "model_unavailable"
    if status >= 500:
        return "server"
    return {
        401: "invalid_key", 403: "access_denied", 404: "model_unavailable",
        408: "timeout", 429: "rate_limit",
    }.get(status, "bad_request")


class LunaClient:
    def __init__(self, key: str):
        token = key.strip() if isinstance(key, str) else ""
        if not token or not token.isascii() or not token.isprintable() or " " in token:
            raise LunaError("invalid_key")
        self._key = token

    def check(self) -> None:
        """Exercise model access, billing and response parsing using synthetic text."""
        self.request(
            "Translate the English text to Vietnamese, preserving the id in translations.",
            {"id": "check", "text": "Good morning."},
            ["check"],
        )

    def request(self, instructions: str, payload: dict, ids: list[str]) -> dict[str, str]:
        if not ids or not all(isinstance(i, str) and i.strip() for i in ids) or len(set(ids)) != len(ids):
            raise LunaError("bad_request")
        body = json.dumps({
            "model": MODEL,
            "store": False,
            "instructions": instructions,
            "input": json.dumps(payload, ensure_ascii=False),
            "text": {"format": _FORMAT},
        }, ensure_ascii=False).encode("utf-8")
        # Only retry explicit transient HTTP failures, never ambiguous read timeouts.
        for attempt in range(2):
            status, raw, retry_after = self._post(body)
            if status == 200:
                return _translations(_parse(raw), ids)
            code = _error_code(status, raw)
            if attempt or code not in ("rate_limit", "server"):
                raise LunaError(code)
            try:
                delay = float(retry_after or 1)
            except ValueError:
                raise LunaError(code) from None
            if not 0 <= delay <= 10:
                raise LunaError(code)
            time.sleep(max(delay, 1))

    def _post(self, body: bytes) -> tuple[int, bytes, str | None]:
        # HTTPSConnection validates TLS by default and never follows redirects.
        conn = http.client.HTTPSConnection("api.openai.com", timeout=90)
        try:
            conn.request("POST", "/v1/responses", body=body, headers={
                "Authorization": "Bearer " + self._key,
                "Content-Type": "application/json",
            })
            response = conn.getresponse()
            return response.status, response.read(), response.getheader("Retry-After")
        except TimeoutError:
            raise LunaError("timeout") from None
        except (OSError, http.client.HTTPException):
            raise LunaError("network") from None
        finally:
            conn.close()
