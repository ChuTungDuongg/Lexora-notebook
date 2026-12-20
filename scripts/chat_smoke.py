"""Probe only the chat_test loopback demo with synthetic inputs."""

import io
import time
from typing import Any
from uuid import uuid4

import httpx
from PIL import Image


def smoke() -> None:
    with httpx.Client(base_url="http://127.0.0.1:8126", timeout=45, trust_env=False) as client:
        assert client.get("/api/health").json()["env"] == "test"

        def login(email: str) -> None:
            client.cookies.clear()
            r = client.post("/api/auth/dev-idp/login", json={"email": email})
            target = r.json()["redirect_url"]
            for _ in range(6):
                url = httpx.URL(target)
                if url.host and url.host != "127.0.0.1":
                    raise ValueError("Unexpected host")
                r = client.get(url.raw_path.decode())
                target = r.headers["location"]
                if target in ("/app", "/admin", "/staff"):
                    break
            client.headers["X-CSRF-Token"] = client.get("/api/auth/me").json()["csrf_token"]

        def post(route: str, **kwargs: Any) -> httpx.Response:
            return client.post("/api/chat/" + route, headers={"Idempotency-Key": uuid4().hex}, **kwargs)

        login("minh.nguyen@lexora.local")
        caps = client.get("/api/chat/capabilities").json()
        assert caps["enabled"] and caps["is_simulated"] and caps["features"]["attachments"], caps
        assert post("attachments", files={"file": ("a.png", b"<svg/>", "image/png")}).status_code == 422
        pic = Image.new("RGB", (40, 20), "navy")
        exif = Image.Exif()
        exif[274] = 6
        exif[270] = "private-marker"
        out = io.BytesIO()
        pic.save(out, "JPEG", exif=exif)
        attachment = post("attachments", files={"file": ("a.jpg", out.getvalue(), "image/jpeg")})
        attachment.raise_for_status()
        data = attachment.json()
        assert (data["width"], data["height"]) == (20, 40)
        path = "/api/chat/attachments/" + data["id"]
        blob = client.get(path).content
        assert b"private-marker" not in blob and blob.startswith(b"\x89PNG")
        conv = post("conversations", json={}).json()["id"]
        run = post(f"conversations/{conv}/turns", json=dict(attachment_ids=[data["id"]])).json()
        route = "/api/chat/runs/" + run["run_id"]
        for _ in range(100):
            result = client.get(route).json()
            if result["status"] not in ("pending", "running"):
                break
            time.sleep(0.15)
        assert result["status"] == "completed" and result["billing_status"] == "settled", result
        assert client.get("/api/chat/conversations/" + conv + "/messages").json()["items"][0][
            "attachment_ids"
        ] == [data["id"]]
        assert caps["features"]["analysis"]
        for task, parameters, expected in [
            ("compare_metrics", dict(start=120, end=150, unit="giỏ", other_unit="giỏ"), "25%"),
            ("compare_metrics", dict(start=0, end=150, unit="kg", other_unit="kg"), "bằng 0"),
            ("compare_metrics", dict(start=2, end=5, unit="kg", other_unit="g"), "UNIT_MISMATCH"),
            ("summarize_table", dict(values=[2, 3, 4], unit="kg"), "3 kg"),
            ("simulate_parallel_jobs", dict(jobs=24, workers=4, startup=2, minutes=1), "8 phút"),
        ]:
            cid = post("conversations", json={}).json()["id"]
            url = "/api/chat/conversations/" + cid
            key = {"Idempotency-Key": uuid4().hex}
            body = dict(
                text="Test calculator", mode="analysis", analysis=dict(task=task, parameters=parameters)
            )
            first = client.post(url + "/turns", headers=key, json=body)
            first.raise_for_status()
            rid = first.json()["run_id"]
            second = client.post(url + "/turns", headers=key, json=body)
            assert second.json()["run_id"] == rid
            for _ in range(260):
                run = client.get("/api/chat/runs/" + rid).json()
                if run["status"] not in ("pending", "running"):
                    break
                time.sleep(0.15)
            assert run["billing_status"] == "no_charge" and run["operation_id"] is None
            messages = client.get(url + "/messages").json()["items"]
            if expected == "UNIT_MISMATCH":
                assert run["status"] == "failed" and run["reason"] == expected and len(messages) == 1
            else:
                assert (
                    run["status"] == "completed" and len(messages) == 2 and expected in messages[-1]["text"]
                )
        print("TCP PASS · five isolated calculations, replay, units and zero model charges")
        login("lan.vo@lexora.local")
        assert client.get(path).status_code == 404 and client.get(route).status_code == 404
        print(
            "TCP PASS · mock · rejected SVG, rotated JPEG, EXIF removed, image-only turn, second account isolated"
        )


if __name__ == "__main__":
    smoke()
