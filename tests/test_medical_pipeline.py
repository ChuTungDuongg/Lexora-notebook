"""All API interactions are synthetic. The actual PDF reader, scheduler and exporter run."""
from pathlib import Path
import secrets
import time
import threading

from fastapi.testclient import TestClient
import pymupdf as pdf
import pytest

from songngu.translation.medical_pipeline import translate_medical
from songngu import server
from songngu.translation.openai_luna import LunaError, MODEL
from test_server import ORIGIN, WRITE, wait_for_book


def make_pdf():
    with pdf.open() as doc:
        page = doc.new_page()
        page.insert_text((55, 80), "Kidney function", fontsize=18)
        page.insert_text((55, 155), "There was no evidence of acute kidney injury.")
        page = doc.new_page()
        page.insert_text((55, 80), "The sample volume was 5 mL.")
        doc.set_toc([[1, "Kidney function", 1], [1, "Laboratory results", 2]])
        return doc.tobytes()


class Synthetic:
    calls = []
    error = None
    results = {
        "Kidney function": "Chức năng thận",
        "There was no evidence of acute kidney injury.": "Không ghi nhận dấu hiệu tổn thương thận cấp.",
        "The sample volume was 5 mL.": "Thể tích mẫu là 5 mL.",
        "Laboratory results": "Kết quả xét nghiệm",
    }

    def __init__(self, key):
        self.rejected = key == "bad-credential-99"

    def check(self):
        if self.rejected:
            raise LunaError("invalid_key")

    def request(self, instructions, payload, ids):
        self.calls.append(payload)
        if self.error:
            raise LunaError(self.error)
        out = {}
        for it in payload["items"]:
            en = it["en"]
            vi = self.results[en]
            if en.startswith("The sample") and "cảnh báo." not in instructions.split("\n")[-1]:
                vi = "Thể tích mẫu là 50 mL."
            out[it["id"]] = vi
        return out


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(tmp_path), cloud_factory=Synthetic))
    monkeypatch.setattr(Synthetic, "calls", [])
    monkeypatch.setattr(Synthetic, "error", None)
    return tmp_path


def app():
    return TestClient(server.app, base_url=ORIGIN, headers=WRITE)


def connect(http, remember=False, key=None):
    result = http.post("/api/openai", json={"action": "connect", "remember": remember,
                                             "key": key or secrets.token_hex(24)})
    result.raise_for_status()
    assert result.json()["connected"] and result.json()["persistent"] == remember


def test_new_book_two_pass_glossary_and_repair(setup):
    data = make_pdf()
    with app() as http:
        connect(http)
        for en, vi in [("kidney function", "Chức năng thận"), ("some private entry", "unrelated")]:
            http.post("/api/terms", json={"en": en, "vi": vi}).raise_for_status()
        meta = http.post("/api/import", content=data).json()
        assert meta["engine"] == MODEL
        url = "/api/books/" + meta["id"]
        wait_for_book(http, url)
        calls = Synthetic.calls
        assert len(calls) == 7
        assert calls[0]["user_terms"] == {"kidney function": "Chức năng thận"}
        assert calls[0]["context"]["following"].endswith("5 mL.")
        assert "vi" not in calls[0]["items"][0] and "vi" in calls[1]["items"][0]
        assert calls[4]["items"][0]["warnings"]
        assert calls[2]["context"]["preceding"].endswith("injury.")
        assert "unrelated" not in str(calls)
        assert http.get(url+"/page/2").json()["vi"] == ["Thể tích mẫu là 5 mL."]
        assert http.post(url+"/open").json()["toc"][-1][1] == "Kết quả xét nghiệm"
        with pdf.open(stream=http.get(url+"/export/both").content, filetype="pdf") as doc:
            assert len(doc) == 2 and "Thể tích mẫu" in doc[1].get_text()
        assert http.post("/api/import", content=data).json()["id"] == meta["id"]
        assert len(calls) == 7
    with app() as http:
        assert not http.get("/api/openai").json()["connected"]
        assert http.get(url+"/page/1").status_code == 200
        assert http.post(url+"/refresh").status_code == 403


def test_offline_start_and_saved_key_never_submit_existing_pdf(setup):
    data = make_pdf()
    with app() as http:
        result = http.post("/api/openai",json={"action":"connect","key":"bad-credential-99"})
        assert result.status_code == 400
        meta = http.post("/api/import",content=data,headers={"X-Engine":"offline"}).json()
        url = "/api/books/"+meta["id"]
        wait_for_book(http, url)
        assert meta["engine"] == "offline"
        connect(http, remember=True)
        assert not Synthetic.calls
    with app() as http:
        assert http.post(url+"/open").json()["engine"] == "offline"
        assert not Synthetic.calls
        assert http.get("/api/openai").json()["connected"]
        assert http.post("/api/import",content=data,headers={"X-Engine":"offline"}).status_code==409
        assert not Synthetic.calls


def test_remaining_risk_requires_review(setup, monkeypatch):
    modified = {**Synthetic.results, "The sample volume was 5 mL.":"Thể tích mẫu là 50 mL."}
    monkeypatch.setattr(Synthetic, "results",modified)
    with app() as http:
        connect(http)
        url="/api/books/"+http.post("/api/import",content=make_pdf()).json()["id"]
        wait_for_book(http,url)
        assert http.post(url+"/open").json()["review"]["2"] == [0]
        row=http.get(url+"/page/2").json()
        assert "số liệu" in row["issues"][0]


def test_offline_first_preserve_edits_and_separate_reimport(setup):
    data = make_pdf()
    with app() as http:
        book = http.post("/api/import", content=data).json()
        base = "/api/books/" + book["id"]
        assert book["engine"] == "offline"
        wait_for_book(http, base)
        assert not Synthetic.calls
        assert http.post(base+"/luna").status_code == 403
        old = http.get(base+"/page/1").json()
        http.post(base+"/page/1/edit", json={"index": 0, "version": old["version"],
                                             "translation": "Riêng tư"}).raise_for_status()
        connect(http)
        assert not Synthetic.calls
        assert http.post("/api/import", content=data, headers={"X-Engine": "offline"}).status_code == 409
        cloud = http.post(base+"/luna").json()
        assert cloud["id"] != book["id"]
        url = "/api/books/" + cloud["id"]
        wait_for_book(http, url)
        assert http.get(url+"/page/1").json()["vi"][0] == "Chức năng thận"
        assert "Riêng tư" not in str(Synthetic.calls)
        assert http.get(base+"/page/1").json()["vi"][0] == "Riêng tư"
        assert http.post("/api/import", content=data).json()["id"] == cloud["id"]
        assert http.post("/api/openai", json={"action":"forget"}).json()["connected"] is False
        assert http.post("/api/import", content=data).json()["id"] == book["id"]
        assert http.post(url+"/refresh").status_code == 403
        assert http.get(url+"/export/vi").status_code == 200


def test_credential_privacy_and_restart(setup):
    secret = secrets.token_hex(32)
    with app() as http:
        assert not http.get("/api/openai").json()["connected"]
        for body in (None, [], {"action":"connect","key":123}, {"action":"connect","key":"bad-credential-99"}):
            result = http.post("/api/openai", json=body)
            assert result.status_code == 400 and "bad-credential-99" not in result.text
        connect(http, True, secret)
        assert not Synthetic.calls
        assert secret not in http.get("/api/openai").text
        assert all(secret.encode() not in p.read_bytes() for p in setup.rglob("*") if p.is_file())
    with app() as http:
        assert http.get("/api/openai").json()["connected"]
        assert not Synthetic.calls
        http.post("/api/openai",json={"action":"forget"}).raise_for_status()
        assert not (setup / ".openai.dpapi").exists()
    with app() as http:
        assert not http.get("/api/openai").json()["connected"]


def wait_paused(http, url):
    for _ in range(200):
        status = http.get(url+"/status?page=1").json()
        if status["paused"] and not status["active"]:
            return status
        time.sleep(.025)
    pytest.fail("Job did not pause")


def test_error_and_resume_without_silent_fallback(setup):
    data = make_pdf()
    with app() as http:
        connect(http)
        Synthetic.error="quota"
        book = http.post("/api/import", content=data).json()
        url = "/api/books/"+book["id"]
        status = wait_paused(http, url)
        assert not status["done"] and "hạn mức" in status["problem"]
        assert len(Synthetic.calls) == 1
        Synthetic.error=None
        http.post(url+"/resume").raise_for_status()
        wait_for_book(http, url)


def test_disconnect_during_translation(setup, monkeypatch):
    data = make_pdf()
    start, finish = threading.Event(), threading.Event()
    real = Synthetic.request
    def delay(self, *args):
        start.set()
        assert finish.wait(5)
        return real(self, *args)
    monkeypatch.setattr(Synthetic, "request",delay)
    with app() as http:
        connect(http)
        url = "/api/books/" + http.post("/api/import",content=data).json()["id"]
        assert start.wait(4)
        http.post("/api/openai",json={"action":"forget"}).raise_for_status()
        finish.set()
        assert wait_paused(http,url)["done"] == 0
        assert len(Synthetic.calls)==1
        assert http.post(url+"/resume").status_code == 403


def test_long_block_ids_and_incomplete_retry():
    class Recorder:
        requests = 0
        def request(self, instructions, payload, ids):
            self.requests += 1
            if self.requests == 1:
                raise LunaError("incomplete")
            return {it["id"]:it["en"].replace("Normal.","Bình thường.") for it in payload["items"]}
    client = Recorder()
    result = translate_medical(client, [{"text": "Normal. " * 990}] * 2, {})
    assert result == [("Bình thường. " * 990).strip()] * 2
    assert client.requests > 4
