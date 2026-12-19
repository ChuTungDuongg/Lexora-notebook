"""Live Chromium Day 02 journeys; only an unreachable frontend causes a skip."""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

import pytest
from playwright.sync_api import Browser, Page, expect, sync_playwright


@pytest.fixture(scope="session")
def base_url() -> str:
    base = os.environ.get("LEXORA_E2E_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
    try:
        with urlopen(base, timeout=5):
            pass
    except (URLError, TimeoutError, OSError) as exc:
        # An HTTP error means reachable but broken: it must fail rather than skip.
        if getattr(exc, "code", None) is not None:
            pytest.fail(f"Live frontend returned HTTP {exc.code}: {base}")
        pytest.skip(f"Live Lexora web frontend not reachable at {base}: {exc}")
    return base


@pytest.fixture(scope="session")
def browser(base_url: str) -> Iterator[Browser]:
    with sync_playwright() as playwright:
        channel = os.environ.get("LEXORA_E2E_BROWSER_CHANNEL")
        if not channel and not Path(playwright.chromium.executable_path).is_file():
            channel = "chrome"  # Installed Chromium-based Chrome; no browser download required.
        with playwright.chromium.launch(headless=True, channel=channel) as chromium:
            yield chromium


@pytest.fixture
def page(browser: Browser, base_url: str) -> Iterator[Page]:
    with browser.new_context(base_url=base_url, viewport={"width": 1440, "height": 900}) as context:
        tab = context.new_page()
        tab.set_default_timeout(15000)
        errors: list[str] = []
        tab.on("pageerror", lambda error: errors.append(str(error)))
        yield tab
        assert not errors, errors


def login(page: Page, email: str = "minh.nguyen@lexora.local", home: str = "/app") -> None:
    page.goto("/login")
    # Local Dev IdP renders account anchors, not radio inputs or a password form.
    page.locator('a[href^="/api/auth/login?"]').filter(has_text=email).click()
    expect(page).to_have_url(re.compile(re.escape(home) + r"(?:\?.*)?$"))
    if home == "/app":
        page.get_by_role("button", name="Menu tài khoản", exact=True).click()
        expect(page.get_by_role("menuitem", name="Đăng xuất", exact=True)).to_be_visible()
        page.keyboard.press("Escape")
    else:
        expect(page.get_by_role("button", name="Đăng xuất", exact=True)).to_be_visible()


def no_overflow(page: Page) -> None:
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


def test_UI_01_landing(page: Page) -> None:
    errors: list[str] = []
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.goto("/")
    expect(page.get_by_role("heading", level=1)).to_contain_text("Đọc sâu hơn.")
    expect(page.locator("canvas")).to_be_visible()
    assert page.locator("canvas").evaluate("c => c.width > 0 && c.height > 0")
    emblems = page.get_by_role("tablist", name="Chọn biểu tượng khoa học để biến hình hạt mực")
    expect(emblems.get_by_role("tab")).to_have_count(22)
    emblems.get_by_role("tab", name="Vật lý", exact=True).click()
    expect(emblems.get_by_role("tab", name="Vật lý", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    for section in ("#preview", "#features", "#how-it-works", "footer"):
        expect(page.locator(section)).to_be_visible()
    expect(page.get_by_role("link", name="Bắt đầu sử dụng").first).to_be_visible()
    expect(page.get_by_role("button", name="Tạm dừng chuyển đổi biểu tượng")).to_be_visible()
    assert not errors, errors


@pytest.mark.parametrize("width,height", [(390, 844), (375, 812)])
def test_UI_02_mobile(page: Page, width: int, height: int) -> None:
    page.set_viewport_size({"width": width, "height": height})
    page.goto("/")
    button = page.get_by_role("button", name="Mở menu điều hướng")
    button.click()
    expect(page.get_by_role("navigation", name="Điều hướng di động")).to_be_visible()
    page.get_by_role("navigation", name="Điều hướng di động").get_by_role(
        "link", name="Tính năng", exact=True
    ).click()
    expect(button).to_have_attribute("aria-expanded", "false")
    no_overflow(page)


def test_UI_03_login_logout(page: Page) -> None:
    page.goto("/")
    page.get_by_role("link", name="Bắt đầu sử dụng").first.click()
    expect(page).to_have_url(re.compile(r"/login$"))
    page.locator('a[href^="/api/auth/login?"]').filter(has_text="minh.nguyen@lexora.local").click()
    expect(page).to_have_url(re.compile(r"/app$"))
    page.get_by_role("button", name="Menu tài khoản", exact=True).click()
    page.get_by_role("menuitem", name="Đăng xuất", exact=True).click()
    expect(page).to_have_url(re.compile(r"/login\?reason=logged_out"))
    assert (page.request.get("/api/auth/me")).status == 401
    page.goto("/app")
    expect(page).to_have_url(re.compile(r"/login\?"))


def test_UI_04_user_and_u02(page: Page) -> None:
    login(page)
    expect(page.get_by_role("heading", name="Tài liệu của bạn")).to_be_visible()
    page.get_by_role("button", name="Dạng danh sách", exact=True).click()
    documents = page.get_by_role("table", name="Danh sách tài liệu PDF", exact=True)
    document = documents.get_by_role("row").filter(has=page.get_by_text("Light and Color", exact=True))
    expect(document).to_be_visible()
    expect(document.get_by_role("link", name="Đọc PDF", exact=True)).to_have_attribute(
        "href", "/app/notebooks/nb_minh_science/documents/doc_minh_light_color"
    )
    page.get_by_role("button", name="Menu tài khoản", exact=True).click()
    page.get_by_role("menuitem", name="Tài khoản & hạn mức", exact=True).click()
    # Day 05 replaced sample quota with the actual ledger; Day 06 keeps that contract.
    expect(page.get_by_test_id("account-quota-summary")).to_be_visible()
    workspace = page.request.get("/api/user/workspace")
    assert workspace.status == 200 and workspace.json()["plan"]["is_sample_data"] is False
    expect(page.get_by_role("combobox", name="Mô hình AI", exact=True)).to_be_visible()
    # Day 06 product navigation moves Desktop to the public landing page.
    page.goto("/#desktop")
    desktop = page.locator("#desktop")
    expect(desktop).to_be_visible()
    with page.expect_response(lambda response: "/v1/releases/latest?" in response.url) as pending:
        desktop.get_by_role("button", name="Kiểm tra phiên bản", exact=True).click()
    response = pending.value
    assert response.status == 200
    body = response.json()
    assert body["channel"] == "stable" and body["latest_version"] == "1.3.0"
    expect(desktop.get_by_role("link", name="Tải bản 1.3.0 từ nguồn chính thức")).to_be_visible()



def test_UI_05_admin(page: Page) -> None:
    login(page, "an.pham@lexora.local", "/admin")
    expect(page.get_by_role("heading", name="Tổng quan", exact=True)).to_be_visible()
    for group, link, caption in (
        ("Tài khoản và quyền", "Người dùng", "Người dùng"),
        ("Tài khoản và quyền", "Nhân viên và quyền", "Nhân viên và quyền"),
        ("Hệ thống", "Phiên bản Desktop", "Phiên bản Desktop"),
        ("Hệ thống", "Nhật ký kiểm toán và truy cập", "Nhật ký kiểm toán và truy cập"),
    ):
        branch = page.get_by_role("button", name=group, exact=True)
        if branch.get_attribute("aria-expanded") != "true":
            branch.click()
        page.get_by_role("link", name=link, exact=True).click()
        expect(page.get_by_role("table", name=caption, exact=True)).to_be_visible()



@pytest.mark.parametrize("expired", [False, True])
def test_UI_06_staff(page: Page, expired: bool) -> None:
    login(page, "huy.le@lexora.local" if expired else "linh.tran@lexora.local", "/staff")
    if expired:
        expect(page.get_by_role("heading", name="Quyền vận hành bị từ chối")).to_be_visible()
        expect(page.get_by_role("table")).to_have_count(0)
        me = page.request.get("/api/auth/me").json()
        response = page.request.post(
            "/api/staff/alerts/P0-A01/ack", headers={"X-CSRF-Token": me["csrf_token"]}
        )
        assert response.status == 403 and response.json()["detail"]["code"] == "staff_scope_denied"
    else:
        for ticket in ("TK-104", "TK-109"):
            expect(page.get_by_role("cell", name=ticket, exact=True)).to_be_visible()
        expect(page.get_by_role("cell", name="TK-088", exact=True)).to_have_count(0)
        page.get_by_role("button", name="Xác nhận cảnh báo", exact=True).click()
        expect(page.get_by_role("button", name="Đã xác nhận", exact=True)).to_be_disabled()


def test_UI_07_states(page: Page) -> None:
    login(page)
    page.get_by_label("Tìm trong thư viện").fill("QA_NO_MATCH_9381")
    expect(page.get_by_text("Chưa có tài liệu phù hợp. Hãy thử từ khóa khác.")).to_be_visible()
    page.route(
        "**/api/user/workspace",
        lambda route: route.fulfill(
            status=503,
            content_type="application/json",
            body='{"code":"service_unavailable","message":"QA controlled outage"}',
        ),
    )
    page.reload()
    expect(page.get_by_text("QA controlled outage")).to_be_visible()


def test_UI_08_keyboard(page: Page) -> None:
    page.goto("/")
    page.keyboard.press("Tab")
    skip = page.get_by_role("link", name="Chuyển đến nội dung chính")
    expect(skip).to_be_focused()
    expect(skip).to_be_visible()
    page.keyboard.press("Enter")
    expect(page).to_have_url(re.compile(r"/#main-content$"))
    page.keyboard.press("Tab")
    assert page.evaluate("document.activeElement?.tagName") in {"A", "BUTTON"}


def test_UI_09_reduced_motion(page: Page) -> None:
    errors: list[str] = []
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.emulate_media(reduced_motion="reduce")
    page.goto("/")
    expect(page.locator("canvas")).to_be_visible()
    page.wait_for_function("document.querySelector('canvas')?.width > 0")
    page.evaluate(
        "async () => { await document.fonts.ready; "
        "await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }"
    )
    before = page.locator("canvas").evaluate("c => c.toDataURL()")
    selected = page.get_by_role("tab", selected=True).inner_text()
    # Observe beyond the automatic morph interval; do not fake the application's clock.
    page.wait_for_timeout(6000)
    assert page.locator("canvas").evaluate("c => c.toDataURL()") == before
    expect(page.get_by_role("tab", selected=True)).to_have_text(selected)
    assert not errors, errors


@pytest.mark.parametrize("width", [320, 375, 768, 1024, 1440])
def test_UI_10_overflow(page: Page, width: int) -> None:
    page.set_viewport_size({"width": width, "height": 900})
    page.goto("/")
    expect(page.locator("canvas")).to_be_visible()
    no_overflow(page)


def test_UI_11_vietnamese(page: Page) -> None:
    page.goto("/")
    text = page.locator("body").inner_text()
    assert "Đọc sâu hơn." in text and "Hiểu xa hơn." in text
    for bad in ("\ufffd", "Ã¡", "Ã©", "Ã ", "Â\xa0", "Ä‘", "á»", "??"):
        assert bad not in text, f"Mojibake marker: {bad}"


@pytest.mark.parametrize(
    "email,home",
    [
        ("minh.nguyen@lexora.local", "/app"),
        ("linh.tran@lexora.local", "/staff"),
    ],
)
def test_UI_12_isolation(page: Page, email: str, home: str) -> None:
    login(page, email, home)
    page.goto("/admin")
    expect(page).to_have_url(re.compile(r"/forbidden$"))
    expect(page.get_by_role("heading", name="Bạn không có quyền mở khu vực này")).to_be_visible()
    expect(page.get_by_role("table")).to_have_count(0)
    assert page.request.get("/api/admin/overview").status == 403
