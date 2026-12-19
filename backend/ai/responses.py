"""One bounded, non-retrying server-side Responses transport."""

import http.client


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
