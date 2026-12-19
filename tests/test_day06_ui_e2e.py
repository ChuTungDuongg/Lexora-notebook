"""Day 06 live UI acceptance. Uses disposable DB, actual API and workers, no request interception."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import uuid
from pathlib import Path

import fitz
import pytest
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ.get("LEXORA_DAY06_E2E_BASE_URL", "http://127.0.0.1:3026")
ARTIFACTS = Path(os.environ.get("LEXORA_E2E_ARTIFACTS", str(ROOT / "output" / "day06-ui")))


@pytest.fixture(scope="module")
def browser():
    if os.environ.get("LEXORA_DAY06_E2E") != "1":
        pytest.skip("Requires explicit isolated Day 06 live servers")
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        channel = None if Path(p.chromium.executable_path).exists() else "chrome"
        with p.chromium.launch(headless=True, channel=channel) as b:
            yield b


def login(page, email, route):
    page.goto(f"{BASE}/login")
    page.locator('a[href^="/api/auth/login?"]').filter(has_text=email).click()
    expect(page).to_have_url(re.compile(rf"{re.escape(BASE)}{route}(?:\?.*)?$"))


def screenshot(page, name, width, theme):
    page.set_viewport_size({"width": width, "height": 900})
    page.evaluate("theme => {localStorage.setItem('lexora_theme',theme);document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;}", theme)
    page.wait_for_timeout(150)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), f"Overflow {name} {width} {theme}"
    page.screenshot(path=str(ARTIFACTS / f"{name}-{width}-{theme}.png"), full_page=True)


def test_admin_ops_deep_links_themes_and_keyboard(browser):
    errors = []
    with browser.new_context(base_url=BASE, viewport={"width": 1440,"height":900}) as context:
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        login(page,"an.pham@lexora.local","/admin")
        for view,title in [("finops","FinOps"),("monitoring","Monitoring"),("mlops","MLOps"),("provider-keys","API Keys")]:
            page.goto(f"/admin?view={view}")
            expect(page.get_by_role("heading",name=title,exact=True)).to_be_visible()
            expect(page.get_by_role("button",name="Làm mới dữ liệu")).to_be_visible()
            expect(page.get_by_text("Đang đọc dữ liệu máy chủ…",exact=True)).to_have_count(0)
            assert page.request.get(f"/api/admin/{view}").status == 200
            for width in (1440,1366,390):
                for theme in ("light","dark"):
                    screenshot(page,f"admin-{view}",width,theme)
        page.goto("/admin?view=mlops")
        page.get_by_role("button",name=re.compile("Chạy fixture")).click()
        expect(page.get_by_text("Đã lưu lần chạy fixture mô phỏng. Không gọi API trả phí.")).to_be_visible()
        page.set_viewport_size({"width":390,"height":900})
        page.get_by_role("button",name="Mở menu quản trị",exact=True).click()
        drawer=page.get_by_role("dialog",name="Lexora · Quản trị",exact=True)
        expect(drawer).to_be_visible()
        drawer.get_by_role("link",name="MLOps",exact=True).focus()
        page.keyboard.press("Enter")
        expect(drawer).not_to_be_visible()
        page.reload()
        expect(page.get_by_role("heading",name="MLOps",exact=True)).to_be_visible()
        assert not errors,errors


def test_upload_auto_close_worker_reopen_no_rebill_and_reader_visuals(browser):
    errors=[]
    doc=fitz.open()
    for number in range(1,4):
        page=doc.new_page()
        page.insert_text((72,72),f"Page {number}. Recall 12 mg. Do not exceed 5 units. Run {uuid.uuid4().hex[:8]}")
        page.insert_text((72,150),"Repeated sentence with an independent block position.")
    pdf=ARTIFACTS / "day06-ui-three-pages.pdf"
    doc.save(pdf);doc.close()
    with browser.new_context(base_url=BASE,viewport={"width":1440,"height":900}) as context:
        page=context.new_page();page.on("pageerror",lambda e:errors.append(str(e)))
        login(page,"minh.nguyen@lexora.local","/app")
        expect(page.get_by_test_id("user-top-navigation")).to_be_visible()
        assert page.get_by_role("complementary",name="Điều hướng thư viện").count()==0
        for width in (1440,1366,390):
            for theme in ("light","dark"):
                screenshot(page,"user-library",width,theme)
        page.set_viewport_size({"width":1440,"height":900})
        page.get_by_role("button",name="Thêm PDF",exact=True).click()
        dialog=page.get_by_role("dialog",name="Thêm tài liệu PDF",exact=True)
        expect(dialog.get_by_role("radio",name="Chỉ lưu để đọc",exact=True)).to_be_checked()
        dialog.locator('input[type="file"]').set_input_files(str(pdf))
        dialog.get_by_role("radio",name="Tự động dịch sau khi tải lên",exact=True).check()
        expect(dialog.get_by_text(re.compile("Dự toán:"))).to_be_visible()
        expect(dialog.get_by_role("button",name="Tải lên",exact=True)).to_be_disabled()
        dialog.get_by_role("checkbox",name=re.compile("Tôi xác nhận phạm vi")).check()
        before=page.request.get("/api/user/quota").json()["available_tokens"]
        with page.expect_response(lambda r:r.request.method=="POST" and re.search(r"/api/notebooks/[^/]+/documents$",r.url)) as response:
            dialog.get_by_role("button",name="Tải lên",exact=True).click()
        accepted=response.value
        assert accepted.status==202,accepted.text()
        upload=accepted.json();version=upload["version_id"]
        waiting=page.request.get(f"/api/document-versions/{version}/translation").json()
        assert waiting["job"]["status"]=="waiting_ingestion"
        page.close()
        env=dict(os.environ,LEXORA_DB_PATH=os.environ.get("LEXORA_DAY06_E2E_DB_PATH",str(ROOT/"tmp/day06-ui/lexora.db")),LEXORA_APP_BASE_URL=BASE,LEXORA_ENV="test")
        subprocess.run([sys.executable,"-m","lexora_web.ingestion.worker","--once"],cwd=ROOT,env=env,check=True,capture_output=True,timeout=90)
        subprocess.run([sys.executable,"-m","lexora_web.translation.worker","--once"],cwd=ROOT,env=env,check=True,capture_output=True,timeout=90)
        page=context.new_page();page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(f"/app/notebooks/nb_minh_science/documents/{upload['document_id']}")
        expect(page.locator("canvas").first).to_be_visible()
        expect(page.get_by_test_id("persistent-translation-panel")).to_contain_text("Đã lưu bản dịch")
        translated=page.request.get(f"/api/document-versions/{version}/translation").json()
        assert translated["job"]["completed_batches"]==3
        assert len(translated["blocks"])==6
        assert translated["job"]["is_simulated"]
        after=page.request.get("/api/user/quota").json()["available_tokens"]
        assert after<before
        block=page.get_by_role("button",name=re.compile("Đối chiếu đoạn")).last
        block.click()
        expect(page.get_by_test_id("pdf-block-highlight")).to_be_visible()
        expect(page.locator('[data-pdf-page="3"] [data-testid="pdf-block-highlight"]')).to_be_visible()
        for width in (1440,1366,390):
            for theme in ("light","dark"):
                screenshot(page,"reader-original",width,theme)
                if width==390:
                    page.get_by_role("tab",name="Bản dịch",exact=True).click()
                    screenshot(page,"reader-translation",width,theme)
                    page.get_by_role("tab",name="Gốc",exact=True).click()
        page.set_viewport_size({"width":1440,"height":900})
        page.reload()
        expect(page.get_by_test_id("persistent-translation-panel")).to_contain_text("Đã lưu bản dịch")
        assert page.request.get("/api/user/quota").json()["available_tokens"]==after
        evidence={"version_id":version,"operation_id":translated["job"]["operation_id"],"job_id":translated["job"]["id"],"batches":3,"before":before,"after":after,"source":"mock","blocks":len(translated["blocks"])}
        (ARTIFACTS/"evidence.json").write_text(json.dumps(evidence,ensure_ascii=False,indent=2),encoding="utf-8")
        assert not errors,errors


def test_staff_shell_preserved_and_ops_forbidden(browser):
    with browser.new_context(base_url=BASE) as context:
        page=context.new_page()
        login(page,"linh.tran@lexora.local","/staff")
        expect(page.get_by_role("navigation",name="Điều hướng khu vực")).to_be_visible()
        for endpoint in ("finops","monitoring","mlops","provider-keys"):
            assert page.request.get(f"/api/admin/{endpoint}").status==403


def test_locale_switch_changes_product_copy_and_persists(browser):
    with browser.new_context(base_url=BASE,viewport={"width":1440,"height":900}) as context:
        page=context.new_page()
        login(page,"minh.nguyen@lexora.local","/app")
        page.get_by_role("button",name="EN",exact=True).click()
        expect(page.get_by_role("heading",name="Personal library",exact=True)).to_be_visible()
        expect(page.get_by_role("button",name="Upload PDF",exact=True)).to_be_visible()
        page.get_by_text("Organize by notebook",exact=True).click()
        expect(page.get_by_role("combobox",name="Choose notebook",exact=True)).to_be_visible()
        page.reload()
        expect(page.get_by_role("heading",name="Personal library",exact=True)).to_be_visible()
        page.get_by_role("button",name="Upload PDF",exact=True).click()
        upload=page.get_by_role("dialog",name="Add PDF document",exact=True)
        expect(upload.get_by_role("radio",name="Save for reading only",exact=True)).to_be_checked()
        upload.get_by_role("button",name="Cancel",exact=True).click()
        page.get_by_role("button",name="Account menu",exact=True).click()
        page.get_by_role("menuitem",name="Account & Quota",exact=True).click()
        expect(page.get_by_test_id("account-quota-summary")).to_contain_text("tokens")
        docs=page.request.get("/api/notebooks/nb_minh_science/documents").json()["documents"]
        evidence=json.loads((ARTIFACTS/"evidence.json").read_text(encoding="utf-8"))
        document=next(d for d in docs if d.get("latest_version_id")==evidence["version_id"])
        page.goto(f"/app/notebooks/nb_minh_science/documents/{document['id']}")
        expect(page.get_by_test_id("persistent-translation-panel")).to_contain_text("Saved translation")
        page.get_by_text("Translation options",exact=True).click()
        expect(page.get_by_role("button",name="Translate full document",exact=True)).to_be_visible()
        screenshot(page,"reader-english",1366,"light")
        page.set_viewport_size({"width":390,"height":900})
        expect(page.get_by_role("tab",name="Original",exact=True)).to_be_visible()
        expect(page.get_by_role("tab",name="Translation",exact=True)).to_be_visible()
        page.get_by_role("button",name="VI",exact=True).click()
        expect(page.get_by_role("tab",name="Gốc",exact=True)).to_be_visible()
        page.goto("/app")
        expect(page.get_by_role("heading",name="Thư viện cá nhân",exact=True)).to_be_visible()
    with browser.new_context(base_url=BASE,viewport={"width":1440,"height":900}) as context:
        page=context.new_page();login(page,"an.pham@lexora.local","/admin")
        page.get_by_role("button",name="EN",exact=True).click()
        expect(page.get_by_role("heading",name="Overview",exact=True)).to_be_visible()
        expect(page.get_by_role("button",name="System",exact=True)).to_be_visible()
        page.goto("/admin?view=finops")
        expect(page.get_by_role("combobox",name="Measurement window",exact=True)).to_be_visible()
        page.reload()
        expect(page.get_by_role("combobox",name="Measurement window",exact=True)).to_be_visible()
