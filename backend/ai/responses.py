"""One bounded, non-retrying server-side Responses transport."""

import http.client
from dataclasses import dataclass
from typing import Literal

ProviderIssue = Literal["OUTPUT_TRUNCATED", "STRUCTURED_OUTPUT_INVALID", "PROVIDER_ERROR"]


@dataclass(frozen=True)
class Usage:
    input: int
    output: int
    cached: int | None = None
    image: int | None = None

    def __post_init__(self) -> None:
        if any(type(x) is not int or x < 0 or x > 100_000_000 for x in (self.input, self.output)):
            raise ValueError("Invalid usage")
        if any(
            x is not None and (type(x) is not int or not 0 <= x <= self.input)
            for x in (self.cached, self.image)
        ):
            raise ValueError("Invalid usage details")


@dataclass(frozen=True)
class Outcome:
    usage: Usage | None
    output: str = ""
    rejected: bool = False
    issue: ProviderIssue | None = None


def post_response(key: str, body: bytes, request_id: str) -> tuple[int, bytes]:
    conn = http.client.HTTPSConnection("api.openai.com", timeout=90)
    try:
        conn.request(
            "POST",
            "/v1/responses",
            body,
            {
                "Authorization": "Bearer " + key,
                "Content-Type": "application/json",
                "Idempotency-Key": request_id,
            },
        )
        response = conn.getresponse()
        return response.status, response.read(8 * 1024 * 1024)
    finally:
        conn.close()
