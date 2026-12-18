"""Authorize loopback API calls only in windows opened by the desktop launcher."""

import hmac
import json
import re
import secrets
import time

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse


LOGIN_SECONDS = 60


def _sign(secret: str, value: str) -> str:
    return hmac.digest(secret.encode("ascii"), value.encode("ascii"), "sha256").hex()


def instance_proof(secret: str, challenge: str) -> str:
    return _sign(secret, "instance:" + challenge)


def login_token(secret: str) -> str:
    # A second launcher can mint another short-lived link using the private
    # per-user instance file. The signing key itself never reaches the browser.
    ticket = f"{int(time.monotonic())}.{secrets.token_hex(16)}"
    return ticket + "." + _sign(secret, "login:" + ticket)


def _denied():
    return JSONResponse(
        {"detail": "Phiên đọc không hợp lệ. Hãy mở lại ứng dụng Song Ngữ từ Windows."},
        status_code=401, headers={"Cache-Control": "no-store"},
    )


class DesktopSession(BaseHTTPMiddleware):
    def __init__(self, app, *, port: int, secret: str):
        super().__init__(app)
        self.host = f"127.0.0.1:{port}"
        self.secret = secret
        self.cookie_name = f"SongNgu_{port}"
        self.cookie = secrets.token_urlsafe(32)
        # Cookies span ports on the same host. Require an additional token
        # kept in the reader tab's sessionStorage for every API mutation.
        self.write_token = secrets.token_urlsafe(32)
        self.used = {}

    def _consume(self, token) -> bool:
        if not isinstance(token, str) or not re.fullmatch(r"[0-9]{1,16}\.[a-f0-9]{32}\.[a-f0-9]{64}", token):
            return False
        ticket, signature = token.rsplit(".", 1)
        if not secrets.compare_digest(signature, _sign(self.secret, "login:" + ticket)):
            return False
        now = int(time.monotonic())
        issued = int(ticket.split(".")[0])
        self.used = {key: end for key, end in self.used.items() if end > now}
        if not 0 <= now - issued < LOGIN_SECONDS or ticket in self.used:
            return False
        self.used[ticket] = issued + LOGIN_SECONDS
        return True

    async def _login(self, request):
        headers = request.headers
        length = headers.get("content-length", "")
        if (request.method != "POST" or headers.get("x-songngu") != "1"
                or headers.get("content-type", "").split(";")[0] != "application/json"
                or not re.fullmatch(r"[0-9]{1,3}", length)):
            return _denied()
        try:
            data = await request.json()
        except (json.JSONDecodeError, UnicodeError):
            return _denied()
        if not isinstance(data, dict) or not self._consume(data.get("token")):
            return _denied()
        response = JSONResponse({"ok": True, "writeToken": self.write_token},
                                headers={"Cache-Control": "no-store"})
        response.set_cookie(self.cookie_name, self.cookie, path="/api", httponly=True, samesite="strict")
        return response

    async def dispatch(self, request, call_next):
        path = request.scope["path"]
        headers = request.headers
        if path == "/" and request.method == "GET":
            response = await call_next(request)
            challenge = headers.get("x-songngu-challenge", "")
            if re.fullmatch(r"[a-f0-9]{32}", challenge):
                response.headers["X-SongNgu-Instance"] = instance_proof(self.secret, challenge)
            return response
        if path == "/api" or path.startswith("/api/"):
            origin = f"http://{self.host}"
            if (headers.get("host") != self.host or headers.get("origin", origin) != origin
                    or headers.get("sec-fetch-site", "same-origin") != "same-origin"):
                return _denied()
            if path == "/api/session":
                return await self._login(request)
            cookie = request.cookies.get(self.cookie_name, "")
            if not secrets.compare_digest(cookie.encode(), self.cookie.encode()):
                return _denied()
            if request.method not in ("GET", "HEAD"):
                supplied = headers.get("x-songngu-session", "")
                if not secrets.compare_digest(supplied.encode(), self.write_token.encode()):
                    return _denied()
        return await call_next(request)
