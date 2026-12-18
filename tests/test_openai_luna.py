import http.client
import json
from unittest.mock import Mock

import pytest

from songngu.translation import openai_luna
from songngu.translation.openai_luna import LunaClient, LunaError


@pytest.fixture(autouse=True)
def transport(monkeypatch):
    factory = Mock()
    monkeypatch.setattr(http.client, "HTTPSConnection", factory)
    monkeypatch.setattr(openai_luna, "time", Mock())
    return factory


def _http(data, status=200, retry_after=None):
    response = Mock(status=status)
    response.read.return_value = data if isinstance(data, bytes) else json.dumps(data).encode()
    response.getheader.return_value = retry_after
    return response


def _result(rows):
    return {
        "status": "completed",
        "output": [
            {"type": "reasoning", "summary": []},
            {"type": "message", "status": "completed", "content": [
                {"type": "output_text", "text": json.dumps({"translations": rows})},
            ]},
        ],
    }


def test_request_format_and_unicode(transport):
    conn = transport.return_value
    conn.getresponse.return_value = _http(_result({"b": " Màu xanh ", "a": "Nhiệt độ"}))
    client = LunaClient(" dummy-token ")
    payload = {"a": "Temperature", "b": "Blue", "context": "nhiệt độ"}
    assert client.request("Translate", payload, ["a", "b"]) == {"a": "Nhiệt độ", "b": "Màu xanh"}
    transport.assert_called_once_with("api.openai.com", timeout=90)
    args, kwargs = conn.request.call_args
    assert args == ("POST", "/v1/responses")
    assert kwargs["headers"]["Authorization"] == "Bearer dummy-token"
    assert kwargs["headers"]["Content-Type"] == "application/json"
    assert b"dummy-token" not in kwargs["body"]
    assert "dummy-token" not in repr(client)
    body = json.loads(kwargs["body"])
    assert body["model"] == "gpt-6-luna" and body["store"] is False
    assert body["instructions"] == "Translate" and json.loads(body["input"]) == payload
    fmt = body["text"]["format"]
    assert fmt["type"] == "json_schema" and fmt["strict"] is True
    assert fmt["schema"]["required"] == ["translations"]
    slots = fmt["schema"]["properties"]["translations"]
    assert slots["type"] == "object" and slots["additionalProperties"] is False
    assert slots["required"] == ["a", "b"]
    assert slots["properties"] == {"a": {"type": "string"}, "b": {"type": "string"}}
    conn.close.assert_called_once()


def test_check_uses_only_synthetic_text(transport):
    conn = transport.return_value
    conn.getresponse.return_value = _http(_result({"check": "Chào buổi sáng."}))
    assert LunaClient("dummy-token").check() is None
    body = json.loads(conn.request.call_args.kwargs["body"])
    assert json.loads(body["input"]) == {"id": "check", "text": "Good morning."}


def test_dense_table_preserves_each_slot_even_with_identical_cells(transport):
    from songngu.translation.medical_pipeline import translate_medical

    conn = transport.return_value
    batches = []
    def response():
        body = json.loads(conn.request.call_args.kwargs["body"])
        ids = [row["id"] for row in json.loads(body["input"])["items"]]
        schema = body["text"]["format"]["schema"]["properties"]["translations"]
        assert schema["required"] == ids == list(schema["properties"])
        assert not schema["additionalProperties"]
        batches.append(ids)
        return _http(_result({key: "Bình thường" for key in reversed(ids)}))

    conn.getresponse.side_effect = response
    blocks = [{"text": "Normal"} for _ in range(100)]
    assert translate_medical(LunaClient("dummy"), blocks, {}) == ["Bình thường"] * 100
    assert [key for batch in batches[::2] for key in batch] == [f"{n}.0" for n in range(100)]
    assert batches[::2] == batches[1::2]


@pytest.mark.parametrize("key", [None, "", " \t", "a\r\nX: test", "a b", "a\x00b", "mã"])
def test_invalid_key_stays_local(key, transport):
    with pytest.raises(LunaError) as caught:
        LunaClient(key)
    assert caught.value.code == "invalid_key"
    transport.assert_not_called()


@pytest.mark.parametrize("ids", [[], [" "], ["a", "a"], [1]])
def test_bad_ids_stay_local(ids, transport):
    with pytest.raises(LunaError) as caught:
        LunaClient("dummy").request("Translate", {}, ids)
    assert caught.value.code == "bad_request"
    transport.assert_not_called()


@pytest.mark.parametrize("rows, code", [
    ({}, "incomplete"),
    ({"x": "Mới"}, "invalid_response"),
    ({"a": " \n"}, "invalid_response"),
    ({"a": 220}, "invalid_response"),
    ({"a": "Mới", "b": "Dư"}, "invalid_response"),
    ({"a": {"vi": "Mới"}}, "invalid_response"),
    ([], "invalid_response"),
    ([{"id": "x", "vi": "Mới"}], "invalid_response"),
    ([{"id": "a", "vi": "Mới"}, {"id": "a", "vi": "Mới"}], "invalid_response"),
    ([{"id": "a", "vi": "Mới"}, {"id": "b", "vi": "Mới"}], "invalid_response"),
    ([{"id": "a", "vi": " \n"}], "invalid_response"),
    ([{"id": "a", "vi": 220}], "invalid_response"),
    ([{"id": ["a"], "vi": "Mới"}], "invalid_response"),
    ([{"id": "a", "vi": "Mới", "extra": True}], "invalid_response"),
])
def test_rejects_partial_or_invalid_translations(rows, code, transport):
    transport.return_value.getresponse.return_value = _http(_result(rows))
    with pytest.raises(LunaError) as caught:
        LunaClient("dummy").request("Translate", {"a": "New"}, ["a"])
    assert caught.value.code == code
    transport.assert_called_once()


@pytest.mark.parametrize("mode, code", [
    ("truncated", "incomplete"), ("partial", "incomplete"), ("refusal", "refused"),
    ("invalid", "invalid_response"), ("duplicate", "invalid_response"),
    ("multiple", "invalid_response"), ("non-json", "invalid_response"),
])
def test_rejects_unusable_response(mode, code, transport):
    data = _result({"a": "Mới"})
    message = data["output"][1]
    if mode == "truncated":
        data["status"] = "incomplete"
    elif mode == "partial":
        message["status"] = "incomplete"
    elif mode == "refusal":
        message["content"] = [{"type": "refusal", "refusal": "private text"}]
    elif mode == "invalid":
        message["content"][0]["text"] = "private text"
    elif mode == "duplicate":
        message["content"][0]["text"] = '{"translations":{"a":"New","a":"Mới"}}'
    elif mode == "multiple":
        data["output"].append(message)
    else:
        data = b"private text"
    transport.return_value.getresponse.return_value = _http(data)
    with pytest.raises(LunaError) as caught:
        LunaClient("dummy").request("Translate", {"a": "New"}, ["a"])
    assert caught.value.code == code
    assert "private text" not in str(caught.value)


@pytest.mark.parametrize("status, provider_code, code, attempts", [
    (307, None, "bad_request", 1),
    (400, "model_not_found", "model_unavailable", 1),
    (401, None, "invalid_key", 1),
    (403, None, "access_denied", 1),
    (404, None, "model_unavailable", 1),
    (429, "insufficient_quota", "quota", 1),
    (429, "rate_limit_exceeded", "rate_limit", 2),
    (503, None, "server", 2),
])
def test_http_errors_and_retry_limit(status, provider_code, code, attempts, transport):
    error = {"error": {"code": provider_code, "message": "private-token plus private text"}}
    conn = transport.return_value
    conn.getresponse.return_value = _http(error, status)
    with pytest.raises(LunaError) as caught:
        LunaClient("private-token").check()
    assert caught.value.code == code
    assert "private" not in repr(caught.value)
    assert conn.request.call_count == conn.close.call_count == attempts


def test_retry_after_and_recovery(transport):
    conn = transport.return_value
    conn.getresponse.side_effect = [
        _http(b"", 503, "3"),
        _http(_result({"check": "Chào buổi sáng."})),
        _http(b"", 429, "60"),
    ]
    client = LunaClient("dummy")
    assert client.check() is None
    with pytest.raises(LunaError) as caught:
        client.check()
    assert caught.value.code == "rate_limit"
    assert conn.request.call_count == 3


@pytest.mark.parametrize("exception, code", [
    (TimeoutError, "timeout"), (ConnectionError, "network"), (http.client.HTTPException, "network"),
])
def test_transport_failure_is_sanitized_without_resubmitting(exception, code, transport):
    conn = transport.return_value
    conn.getresponse.side_effect = exception("private data")
    with pytest.raises(LunaError) as caught:
        LunaClient("dummy").check()
    assert caught.value.code == code and "private" not in str(caught.value)
    conn.request.assert_called_once()
    conn.close.assert_called_once()
