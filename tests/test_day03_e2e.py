"""Phase 3 live dual-context journeys. Prepared only; never run before integration.

Opt in with LEXORA_DAY03_PHASE=3 and LEXORA_DAY03_E2E_ISOLATED=1 on a
disposable integrated server. No mocks of authentication or authorization.
The resource-grant journey requires a fresh active A-to-B document grant ID.
Run it separately from never-granted isolation checks on a reset isolated seed.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from urllib.error import URLError
from urllib.parse import quote
from urllib.request import urlopen

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect, sync_playwright

A = "minh.nguyen@lexora.local"
B = "lan.vo@lexora.local"
CONTENT = "/api/document-versions/ver_minh_light_v1/content"
WIDTHS = [1920, 1440, 1366, 1280, 768, 390, 375]


@pytest.fixture(scope="module")
def live_url() -> str:
    if os.environ.get("LEXORA_DAY03_PHASE") != "3":
        pytest.skip("Phase 3 only: Day 03 live integration has not been authorized for this run")
    if os.environ.get("LEXORA_DAY03_E2E_ISOLATED") != "1":
        pytest.fail("Phase 3 needs a disposable seeded server: set LEXORA_DAY03_E2E_ISOLATED=1")
    base = os.environ.get("LEXORA_E2E_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
    try:
        with urlopen(base, timeout=5):
            pass
    except (URLError, TimeoutError, OSError) as exc:
        pytest.fail(f"Phase 3 integrated frontend unavailable at {base}: {exc}")
    return base


@pytest.fixture(scope="module")
def browser(live_url: str) -> Iterator[Browser]:
    with sync_playwright() as playwright:
        channel = os.environ.get("LEXORA_E2E_BROWSER_CHANNEL")
        if not channel and not Path(playwright.chromium.executable_path).is_file():
            channel = "chrome"
        with playwright.chromium.launch(headless=True, channel=channel) as chromium:
            yield chromium


def login(page: Page, email: str, home: str = "/app") -> None:
    page.goto("/login")
    page.locator('a[href^="/api/auth/login?"]').filter(has_text=email).click()
    expect(page).to_have_url(re.compile(re.escape(home) + r"(?:\?.*)?$"))
    me = page.request.get("/api/auth/me")
    assert me.status == 200 and me.json()["user"]["email"] == email


def no_overflow(page: Page) -> None:
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")


def assert_reader_loaded(page: Page) -> None:
    # Use the always-present tool rail and PDF workspace, not collapsed side panels.
    expect(page.get_by_role("link", name=re.compile(r"^(Thư viện Lexora|Lexora library)$"))).to_be_visible()
    expect(page.get_by_role("main")).to_be_visible()
    expect(page.get_by_role("main").locator("canvas").first).to_be_visible()


def open_reader(page: Page) -> str:
    # Open the seeded folder through its keyboard control, then its document link.
    main = page.get_by_role("main")
    main.get_by_text("Sắp xếp theo notebook", exact=True).click()
    folder = main.get_by_role("button", name=re.compile(r"^Quang học & Vật lý ánh sáng —"))
    expect(folder).to_be_visible()
    folder.press("Enter")
    link = main.locator('a[href="/app/notebooks/nb_minh_science/documents/doc_minh_light_color"]')
    expect(link).to_be_visible()
    link.click()
    expect(page).to_have_url(re.compile(r"/app/notebooks/nb_minh_science/documents/doc_minh_light_color$"))
    assert_reader_loaded(page)
    return page.url


def assert_reader_denied(page: Page, code: str = "RESOURCE_NOT_FOUND") -> None:
    alert = page.locator('[role="alert"]:not(#__next-route-announcer__)')
    expect(alert).to_contain_text(
        re.compile(r"thu hồi|hết hạn|quyền truy cập|revoked|expired|access.*denied", re.I)
    )
    expect(alert).to_contain_text(code)
    expect(page.locator('iframe[src*="/content"],embed[src*="/content"],canvas')).to_have_count(0)


@dataclass
class Dual:
    a: BrowserContext
    b: BrowserContext
    pa: Page
    pb: Page


@pytest.fixture
def dual(browser: Browser, live_url: str) -> Iterator[Dual]:
    errors: list[str] = []
    with browser.new_context(base_url=live_url, viewport={"width": 1440, "height": 900}) as a, \
            browser.new_context(base_url=live_url, viewport={"width": 1440, "height": 900}) as b:
        pa, pb = a.new_page(), b.new_page()
        for page in (pa, pb):
            page.set_default_timeout(15000)
            page.on("pageerror", lambda error: errors.append(str(error)))
        login(pa, A)
        login(pb, B)
        assert a is not b
        a_session = next(c["value"] for c in a.cookies() if c["name"] == "lexora_session")
        b_session = next(c["value"] for c in b.cookies() if c["name"] == "lexora_session")
        assert a_session != b_session
        yield Dual(a, b, pa, pb)
        assert not errors, errors


def test_dual_library_and_old_url_isolation(dual: Dual) -> None:
    for context, own, other in ((dual.a, "nb_minh_science", "nb_lan_econ"),
                                (dual.b, "nb_lan_econ", "nb_minh_science")):
        response = context.request.get("/api/notebooks")
        assert response.status == 200
        ids = {r["id"] for r in response.json()["notebooks"]}
        assert own in ids and other not in ids
    reader_url = open_reader(dual.pa)
    assert dual.a.request.get(CONTENT).status == 200
    response = dual.b.request.get(CONTENT)
    assert response.status == 404 and response.json()["detail"]["code"] == "RESOURCE_NOT_FOUND"
    dual.pb.goto(reader_url)
    assert_reader_denied(dual.pb)
    assert dual.a.request.get(CONTENT).status == 200


@pytest.mark.parametrize("width", WIDTHS)
def test_library_reader_responsive(dual: Dual, width: int) -> None:
    dual.pa.set_viewport_size({"width": width, "height": 900})
    no_overflow(dual.pa)
    open_reader(dual.pa)
    no_overflow(dual.pa)


def test_logout_account_switch_back_has_no_previous_identity(dual: Dual) -> None:
    reader_url = open_reader(dual.pa)
    dual.pa.get_by_role("button",name="Menu tài khoản",exact=True).click()
    dual.pa.get_by_role("menuitem",name="Đăng xuất",exact=True).click()
    expect(dual.pa).to_have_url(re.compile(r"/login(?:\?.*)?$"))
    assert dual.a.request.get(CONTENT).status == 401
    login(dual.pa, B)
    dual.pa.goto(reader_url)
    assert_reader_denied(dual.pa)
    dual.pa.go_back()
    dual.pa.reload()
    assert dual.a.request.get(CONTENT).status == 404
    expect(dual.pa.get_by_text("Light and Color", exact=True)).to_have_count(0)
    assert dual.b.request.get("/api/auth/me").json()["user"]["email"] == B


def test_active_reader_session_revocation_refresh_back(dual: Dual, browser: Browser, live_url: str) -> None:
    # Run last against a fresh seed: this intentionally invalidates all Account A sessions.
    open_reader(dual.pa)
    with browser.new_context(base_url=live_url) as admin:
        page = admin.new_page()
        login(page, "an.pham@lexora.local", "/admin")
        me = admin.request.get("/api/auth/me").json()
        response = admin.request.post("/api/admin/users/usr_minh/revoke-sessions",
                                      headers={"X-CSRF-Token": me["csrf_token"]})
        assert response.status in (200, 204)
    for suffix in ("", "?download=1"):
        assert dual.a.request.get(CONTENT + suffix).status == 401
    dual.pa.reload()
    expect(dual.pa).to_have_url(re.compile(r"/login(?:\?.*)?$"))
    dual.pa.go_back()
    # Observe back-restored page before a reload; do not mask BFCache leaks by reloading first.
    expect(dual.pa.get_by_text("Light and Color", exact=True)).to_have_count(0)
    expect(dual.pa.locator('iframe[src*="/content"],embed[src*="/content"],canvas')).to_have_count(0)
    assert dual.b.request.get("/api/auth/me").status == 200
    assert dual.b.request.get("/api/document-versions/ver_lan_market_v1/content").status == 200


def test_resource_grant_revocation_browser_back(dual: Dual, browser: Browser, live_url: str) -> None:
    # Phase 3 fixture prerequisite: Architect seeds a document-read grant from A to B.
    grant = os.environ.get("LEXORA_DAY03_E2E_GRANT_ID")
    assert grant, "Provide the disposable A-to-B document grant ID for this Phase 3 journey"
    reader_url = open_reader(dual.pa)
    with browser.new_context(base_url=live_url) as admin:
        page = admin.new_page()
        login(page, "an.pham@lexora.local", "/admin")
        me = admin.request.get("/api/auth/me").json()
        grants = admin.request.get("/api/admin/resource-grants")
        assert grants.status == 200
        selected = next((g for g in grants.json()["grants"] if g["id"] == grant), None)
        assert selected is not None, f"Supplied grant does not exist: {grant}"
        assert selected["owner_id"] == "usr_minh" and selected["grantee_user_id"] == "usr_lan"
        assert selected["resource_type"] == "document" and selected["resource_id"] == "doc_minh_light_color"
        assert selected["permission"] == "read" and selected["status"] == "active", selected
        assert dual.b.request.get(CONTENT).status == 200
        dual.pb.goto(reader_url)
        assert_reader_loaded(dual.pb)
        dual.pb.get_by_role("link", name="Thư viện Lexora", exact=True).click()
        expect(dual.pb).to_have_url(re.compile(r"/app$"))
        response = admin.request.post(f"/api/admin/resource-grants/{quote(grant, safe='')}/revoke",
                                      headers={"X-CSRF-Token": me["csrf_token"]})
        assert response.status in (200, 204)
    dual.pb.go_back()
    expect(dual.pb).to_have_url(reader_url)
    assert_reader_denied(dual.pb, "ACCESS_REVOKED")
    dual.pb.reload()
    assert_reader_denied(dual.pb, "ACCESS_REVOKED")
    for suffix in ("", "?download=1"):
        response = dual.b.request.get(CONTENT + suffix)
        assert response.status == 403 and response.json()["detail"]["code"] == "ACCESS_REVOKED"
    assert dual.a.request.get(CONTENT).status == 200
