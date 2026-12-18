"""Launch the local reader on Windows. Run using pythonw.exe or python.exe."""

import ctypes
import errno
from http.client import HTTPConnection, HTTPException
import msvcrt
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import time

from songngu.desktop_session import DesktopSession, instance_proof, login_token


HOST = "127.0.0.1"
DEFAULT_PORT = 47786
IDLE_SECONDS = 120
STATE = Path(os.environ["LOCALAPPDATA"]) / "SongNgu" / "desktop"
MARKER = STATE / "instance.txt"


def open_reader(port, secret):
    url = f"http://{HOST}:{port}/#session={login_token(secret)}"
    for location in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        if location not in os.environ:
            continue
        edge = Path(os.environ[location]) / "Microsoft/Edge/Application/msedge.exe"
        if edge.is_file():
            try:
                subprocess.Popen([str(edge), f"--app={url}", "--start-maximized"])
                return
            except OSError:
                continue
    try:
        os.startfile(url)
    except OSError:
        # The system launch error can include the URL and one-time ticket.
        raise RuntimeError("Không mở được trình duyệt mặc định.") from None


def instance():
    try:
        port, marker = MARKER.read_text(encoding="ascii").split()
        if port.isdecimal() and 1024 <= int(port) <= 65535:
            # Older 32-character markers were public. Only reuse their port.
            return int(port), marker if re.fullmatch(r"[0-9a-f]{64}", marker) else None
    except (OSError, ValueError):
        pass
    return DEFAULT_PORT, None


def running_instance():
    port, secret = instance()
    if secret:
        # Verify the response without disclosing the expected identity or following
        # redirects. A port alone can belong to an unrelated process after a crash.
        connection = HTTPConnection(HOST, port, timeout=1)
        try:
            challenge = secrets.token_hex(16)
            connection.request("GET", "/", headers={
                "Connection": "close", "X-SongNgu-Challenge": challenge,
            })
            with connection.getresponse() as response:
                proof = response.getheader("X-SongNgu-Instance", "")
                expected = instance_proof(secret, challenge)
                if response.status == 200 and secrets.compare_digest(proof.encode(), expected.encode()):
                    return port, secret
        except (HTTPException, OSError):
            pass
        finally:
            connection.close()
    return None


def serve(listener, port):
    import uvicorn
    from songngu import server

    secret = secrets.token_hex(32)
    server.app.add_middleware(DesktopSession, port=port, secret=secret)
    launched = False

    async def check_idle():
        # Uvicorn calls this from its main loop, only after ASGI startup and listen().
        nonlocal launched
        runtime = server.app.state.runtime
        if not launched:
            runtime.last_seen = time.monotonic()
            MARKER.write_text(f"{port} {secret}", encoding="ascii")
            open_reader(port, secret)
            launched = True
        elif time.monotonic() - runtime.last_seen > IDLE_SECONDS:
            if not service.server_state.tasks and not runtime.busy():
                service.should_exit = True

    config = uvicorn.Config(
        server.app, host=HOST, port=port, workers=1, proxy_headers=False,
        log_config=None, access_log=False,
        callback_notify=check_idle, timeout_notify=1,
    )
    service = uvicorn.Server(config)
    try:
        service.run(sockets=[listener])
    finally:
        MARKER.write_text(f"{port} -", encoding="ascii")


def main():
    STATE.mkdir(exist_ok=True, parents=True)
    with (STATE / "desktop.lock").open("a+b") as lock:
        deadline = time.monotonic() + 45
        while True:
            try:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                break  # Windows releases the lock automatically when this file closes.
            except OSError as exc:
                if exc.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                    raise
                current = running_instance()
                if current:
                    open_reader(*current)
                    return
                if time.monotonic() >= deadline:
                    raise TimeoutError("Ứng dụng đang mở nhưng chưa phản hồi. Vui lòng thử lại.") from exc
                time.sleep(0.2)

        # Prefer a stable origin for browser storage. Keep the socket bound all
        # the way through startup so another process cannot claim the chosen port.
        preferred, _ = instance()
        MARKER.write_text("", encoding="ascii")
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            try:
                listener.bind((HOST, preferred))
            except OSError:
                listener.bind((HOST, 0))
            serve(listener, listener.getsockname()[1])


if __name__ == "__main__":
    try:
        main()
    except (Exception, SystemExit) as exc:
        ctypes.windll.user32.MessageBoxW(
            None, f"Không thể mở trình đọc.\n\n{type(exc).__name__} · {exc}", "Song Ngữ", 0x10
        )
