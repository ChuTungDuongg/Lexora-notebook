"""Live Day 04 journeys: isolated integrated server and real background worker only.

No API interception or fabricated progress. Start a fresh Free seed per suite;
set LEXORA_DAY04_PHASE=3 and LEXORA_DAY04_E2E_ISOLATED=1 explicitly.
"""

from __future__ import annotations

import os
import re
import time
import subprocess
import sys
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.request import urlopen

import pymupdf
import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect, sync_playwright

A = "minh.nguyen@lexora.local"
B = "lan.vo@lexora.local"


@pytest.fixture(scope='module', autouse=True)
def controlled_m3_ingestion():
    if os.environ.get('LEXORA_M3_CONTROLLED_INGESTION') != '1':
        yield
        return
    import json
    root = Path(os.environ['LEXORA_DB_PATH']).parent
    pids = json.loads((root/'processes.json').read_text())
    subprocess.run(['taskkill','/PID',str(pids['ingestion']),'/T','/F'],capture_output=True)
    code = '''
import time
from lexora_web.ingestion.extraction import DesktopPdfExtractionAdapter
from lexora_web.ingestion.worker import main
original=DesktopPdfExtractionAdapter.extract_page
def paced(self,*args,**kwargs):
 time.sleep(.3)
 return original(self,*args,**kwargs)
DesktopPdfExtractionAdapter.extract_page=paced
main()
'''
    log=open(root/'controlled-ingestion.log','w')
    proc=subprocess.Popen([sys.executable,'-c',code],stdout=log,stderr=subprocess.STDOUT)
    try:
        yield
    finally:
        subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],capture_output=True)
        proc.wait(timeout=15)
        log.close()


@pytest.fixture(scope="module")
def live_url() -> str:
    if os.environ.get("LEXORA_DAY04_PHASE") != "3":
        pytest.skip("Day 04 live integration is gated by LEXORA_DAY04_PHASE=3")
    if os.environ.get("LEXORA_DAY04_E2E_ISOLATED") != "1":
        pytest.fail("Day 04 requires a disposable seed: LEXORA_DAY04_E2E_ISOLATED=1")
    base = os.environ.get("LEXORA_E2E_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
    try:
        with urlopen(base, timeout=5):
            pass
    except (URLError, TimeoutError, OSError) as exc:
        pytest.fail(f"Integrated frontend unavailable at {base}: {exc}")
    return base


@pytest.fixture(scope="module")
def browser(live_url: str) -> Iterator[Browser]:
    with sync_playwright() as playwright:
        channel = os.environ.get("LEXORA_E2E_BROWSER_CHANNEL")
        if not channel and not Path(playwright.chromium.executable_path).is_file():
            channel = "chrome"
        with playwright.chromium.launch(headless=True, channel=channel) as chromium:
            yield chromium


def login(page: Page, email: str) -> None:
    page.goto("/login")
    page.locator('a[href^="/api/auth/login?"]').filter(has_text=email).click()
    expect(page).to_have_url(re.compile(r"/app(?:\?.*)?$"))
    response = page.request.get("/api/auth/me")
    assert response.status == 200 and response.json()["user"]["email"] == email


@dataclass
class Dual:
    a: BrowserContext
    b: BrowserContext
    pa: Page
    pb: Page


@pytest.fixture
def dual(browser: Browser, live_url: str) -> Iterator[Dual]:
    errors: list[str] = []
    with browser.new_context(base_url=live_url, locale="vi-VN") as a, \
            browser.new_context(base_url=live_url, locale="vi-VN") as b:
        pa, pb = a.new_page(), b.new_page()
        for page in (pa, pb):
            page.set_default_timeout(20000)
            page.on("pageerror", lambda error: errors.append(str(error)))
        login(pa, A)
        login(pb, B)
        yield Dual(a, b, pa, pb)
        assert not errors, errors


def pdf_file(tmp_path: Path) -> Path:
    path = tmp_path / f"Tài liệu QA {uuid.uuid4().hex[:8]}.pdf"
    with pymupdf.open() as doc:
        for number in range(30):
            doc.new_page().insert_text((72, 72), f"Synthetic live QA page {number + 1}")
        doc.save(path)
    return path


def usage(context: BrowserContext) -> int:
    response = context.request.get("/api/user/upload-usage")
    assert response.status == 200, response.text()
    return response.json()["used_uploads"]


def processed(job: dict[str, Any]) -> int:
    # GET job uses completed_pages; GET version progress uses pages_processed.
    value = job.get("pages_processed", job.get("completed_pages"))
    assert isinstance(value, int) and value >= 0, job
    return value


def open_dialog(page: Page) -> Any:
    page.get_by_role("button", name="Thêm PDF", exact=True).click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    dialog.get_by_role("combobox").select_option("nb_minh_science")
    return dialog


def test_upload_real_progress_close_reload_reader_and_isolation(dual: Dual, tmp_path: Path) -> None:
    page, path = dual.pa, pdf_file(tmp_path)
    before, b_before = usage(dual.a), usage(dual.b)
    observed: list[dict[str, Any]] = []

    def observe(response: Any) -> None:
        if response.status == 200 and re.search(r"/api/(ingestion-jobs/|document-versions/[^/]+/progress)",
                                                response.url):
            observed.append(response.json())
        elif response.status == 200 and '/api/user/workspace' in response.url:
            # The redesigned library reads progress from workspace documents.
            for doc in response.json().get('documents', []):
                if doc.get('job_id'):
                    measured = page.request.get(f"/api/ingestion-jobs/{doc['job_id']}")
                    if measured.status == 200:
                        observed.append(measured.json())

    page.on("response", observe)
    dialog = open_dialog(page)
    dialog.locator('input[type="file"]').set_input_files(path)
    with page.expect_response(lambda r: r.request.method == "POST" and
                               re.search(r"/api/notebooks/[^/]+/documents$", r.url)) as upload:
        dialog.get_by_role("button", name="Tải lên", exact=True).click()
    response = upload.value
    assert response.status == 202, response.text()
    ids = response.json()
    assert ids["reused"] is False
    # The current UI closes on acceptance. Reopen/close during processing to
    # exercise dismissal explicitly without racing an already hidden dialog.
    expect(dialog).not_to_be_visible()
    dialog = open_dialog(page)
    dialog.get_by_role("button", name=re.compile(r"Đóng|Close")).first.click()
    expect(dialog).not_to_be_visible()
    page.reload()
    deadline = time.monotonic() + 90
    snapshots = []
    while time.monotonic() < deadline:
        result = dual.a.request.get(f"/api/ingestion-jobs/{ids['job_id']}")
        assert result.status == 200, result.text()
        job = result.json().get("job", result.json())
        snapshots.append(job)
        if job["status"] == "completed":
            break
        assert job["status"] != "failed", job
        page.wait_for_timeout(200)
    else:
        pytest.fail(f"Real worker did not complete: {snapshots}")
    assert processed(snapshots[-1]) == 30
    assert snapshots[-1]["progress"] == 100
    counts = [processed(j) for j in snapshots]
    assert counts == sorted(counts)
    # Requires the controlled Phase 3 worker to expose at least one partial checkpoint.
    page.wait_for_timeout(1500)
    assert observed, "UI did not issue any real progress requests"
    bodies = [j.get("job", j) for j in observed]
    assert any(0 < processed(j) < 30 for j in [*snapshots, *bodies]), (
        "No partial progress observed; run the controlled worker while the browser polls", snapshots, bodies)
    page.reload()
    link = page.get_by_role("main").locator(
        f'a[href="/app/notebooks/nb_minh_science/documents/{ids["document_id"]}"]'
    )
    if link.count() == 0:
        page.get_by_text("Sắp xếp theo notebook", exact=True).click()
        page.get_by_role("button", name=re.compile(r"^Quang học & Vật lý ánh sáng —")).click()
    expect(link).to_be_visible()
    link.click()
    canvas = page.get_by_role("main").locator("canvas").first
    expect(canvas).to_be_visible()
    assert canvas.evaluate("c => c.width > 0 && c.height > 0")
    assert usage(dual.a) == before + 1 and usage(dual.b) == b_before
    for route in (f"/api/ingestion-jobs/{ids['job_id']}",
                  *[f"/api/document-versions/{ids['version_id']}/{suffix}"
                    for suffix in ("content", "progress", "pages")]):
        assert dual.b.request.get(route).status == 404
    library = dual.b.request.get("/api/documents")
    assert library.status == 200
    assert ids["document_id"] not in {d["id"] for d in library.json()["documents"]}
    dual.pb.goto(page.url)
    expect(dual.pb.locator("canvas")).to_have_count(0)
    expect(dual.pb.get_by_text(path.stem, exact=True)).to_have_count(0)


def test_corrupted_pdf_vietnamese_alert_usage_unchanged(dual: Dual, tmp_path: Path) -> None:
    before = usage(dual.a)
    path = tmp_path / "broken.pdf"
    path.write_bytes(b"%PDF-1.7\ncorrupted xref and trailer")
    dialog = open_dialog(dual.pa)
    dialog.locator('input[type="file"]').set_input_files(path)
    with dual.pa.expect_response(lambda r: r.request.method == "POST" and
                                  re.search(r"/api/notebooks/[^/]+/documents$", r.url)) as result:
        dialog.get_by_role("button", name="Tải lên", exact=True).click()
    assert result.value.status == 422, result.value.text()
    expect(dialog.get_by_role("alert")).to_contain_text("Không thể tiếp nhận tệp PDF")
    expect(dialog.get_by_role("alert")).to_contain_text(re.compile(r"hỏng|hợp lệ|đầy đủ"))
    assert usage(dual.a) == before


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 390, 375])
def test_upload_dialog_theme_mobile_keyboard(dual: Dual, theme: str, width: int) -> None:
    page = dual.pa
    page.emulate_media(color_scheme=theme)
    page.set_viewport_size({"width": width, "height": 900})
    dialog = open_dialog(page)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    assert dialog.evaluate("d => d.scrollWidth <= d.clientWidth + 1")
    expect(dialog.get_by_role("button", name="Tải lên", exact=True)).to_be_disabled()
    page.keyboard.press("Tab")
    assert dialog.evaluate("d => d.contains(document.activeElement)")
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
