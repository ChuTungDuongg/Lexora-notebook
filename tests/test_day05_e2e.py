"""Phase 3 Day 05 live ledger/Reader journeys, prepared before integration.

Requires disposable MAIN and SUBSIDY servers; see docs/day05-qa-test-plan.md for
the explicit proposed integration bindings and deterministic provider seed.
No route interception, external LLM, or mocked authentication/authorization.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect, sync_playwright

A = "minh.nguyen@lexora.local"
B = "lan.vo@lexora.local"
READER = "/app/notebooks/nb_minh_science/documents/doc_minh_light_color"
CONTENT = "/api/document-versions/ver_minh_light_v1/content"
BANNER = (
    "Đã dùng 200.000/200.000 token. Lexora đã hỗ trợ 40.000 token. "
    "Còn 0 token trong kỳ này."
)


@pytest.fixture(scope="module")
def live_url() -> str:
    if os.environ.get("LEXORA_DAY05_PHASE") != "3":
        pytest.skip("Day 05 live integration is gated by LEXORA_DAY05_PHASE=3")
    if os.environ.get("LEXORA_DAY05_E2E_ISOLATED") != "1":
        pytest.fail("Day 05 requires a disposable seed: LEXORA_DAY05_E2E_ISOLATED=1")
    base = os.environ.get("LEXORA_E2E_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
    check_server(base)
    return base


def check_server(base: str) -> None:
    try:
        with urlopen(base, timeout=5):
            pass
    except (URLError, TimeoutError, OSError) as exc:
        pytest.fail(f"Integrated frontend unavailable at {base}: {exc}")


@pytest.fixture(scope="module")
def subsidy_url(live_url: str) -> str:
    base = os.environ.get("LEXORA_DAY05_E2E_SUBSIDY_BASE_URL", "").rstrip("/")
    assert base and base != live_url, "Provide a separate disposable exhausted/subsidy server"
    check_server(base)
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
    me = page.request.get("/api/auth/me")
    assert me.status == 200 and me.json()["user"]["email"] == email


def get_json(context: BrowserContext, path: str) -> dict[str, Any]:
    response = context.request.get(path)
    assert response.status == 200, (path, response.status, response.text())
    return response.json()


def quota(context: BrowserContext) -> dict[str, int]:
    body = get_json(context, "/api/user/quota")
    total = body["total"]
    assert all(type(total[key]) is int for key in ("granted", "held", "available", "used")), body
    assert total["available"] == total["granted"] - total["held"] - total["used"], body
    assert all(total[key] >= 0 for key in ("granted", "held", "available", "used")), body
    return {key: total[key] for key in ("granted", "held", "available", "used")} | {
        "lexora_subsidized": body["lexora_subsidized"]
    }


def operations(context: BrowserContext, path: str = "/api/ai/operations") -> list[dict[str, Any]]:
    return get_json(context, path)["operations"]


def observe_posts(page: Page) -> list[Any]:
    posts: list[Any] = []
    page.on("request", lambda request: posts.append(request)
            if request.method == "POST" and urlsplit(request.url).path == "/api/ai/operations" else None)
    return posts


def reader(page: Page) -> None:
    page.goto(READER)
    expect(page.get_by_role("main").locator("canvas").first).to_be_visible()


def settled(page: Page, operation_id: str, actual: int) -> dict[str, Any]:
    # Bounded polling handles async completion without inventing progress.
    for _ in range(100):
        operation = get_json(page.context, f"/api/ai/operations/{operation_id}")
        if operation["status"] == "settled":
            assert operation["actual_tokens"] == actual, operation
            assert "Mô phỏng AI Gateway" in operation["result_text"], operation
            return operation
        assert operation["status"] not in ("failed", "cancelled", "unknown"), operation
        page.wait_for_timeout(200)
    pytest.fail(f"Operation did not settle: {operation_id}")


def submit(page: Page, kind: str, actual: int) -> dict[str, Any]:
    open_assistant(page)
    page.get_by_role("tab", name=re.compile(r"^AI Gateway")).click()
    if kind == "qa":
        page.get_by_label("Đặt câu hỏi về tài liệu", exact=True).fill("Tóm tắt tài liệu kiểm thử Day 05.")
        control = page.get_by_role("button", name="Gửi câu hỏi mô phỏng", exact=True)
    else:
        control = page.get_by_role("button", name="Dịch thử PDF (Mô phỏng)", exact=True)
    with page.expect_response(lambda response: response.request.method == "POST" and
                              urlsplit(response.url).path == "/api/ai/operations") as pending:
        control.click()
    response = pending.value
    assert response.status in (200, 202), response.text()
    operation_id = response.json()["id"]
    operation = settled(page, operation_id, actual)
    expect(page.get_by_text(operation["result_text"], exact=True)).to_be_visible()
    return operation


@dataclass
class SameAccount:
    a: BrowserContext
    a2: BrowserContext
    pa: Page
    pa2: Page


@pytest.fixture
def same_account(browser: Browser, live_url: str) -> Iterator[SameAccount]:
    errors: list[str] = []
    with browser.new_context(base_url=live_url, locale="vi-VN") as a, \
            browser.new_context(base_url=live_url, locale="vi-VN") as a2:
        pa, pa2 = a.new_page(), a2.new_page()
        for page in (pa, pa2):
            page.set_default_timeout(20000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            login(page, A)
        cookies = [next(c["value"] for c in context.cookies() if c["name"] == "lexora_session")
                   for context in (a, a2)]
        assert cookies[0] != cookies[1], "Use genuinely independent same-account sessions"
        yield SameAccount(a, a2, pa, pa2)
        assert not errors, errors


def test_same_account_qa_translate_sync_reload_isolation_and_logout(
    same_account: SameAccount, browser: Browser, live_url: str,
) -> None:
    dual = same_account
    initial = {"granted": 200000, "held": 0, "available": 200000, "used": 0,
               "lexora_subsidized": 0}
    assert quota(dual.a) == quota(dual.a2) == initial
    original_ids = {item["id"] for item in operations(dual.a)}
    with browser.new_context(base_url=live_url, locale="vi-VN") as b:
        pb = b.new_page()
        login(pb, B)
        b_quota, b_usage, b_operations = quota(b), get_json(b, "/api/user/usage"), operations(b)
        posts1, posts2 = observe_posts(dual.pa), observe_posts(dual.pa2)
        reader(dual.pa)
        reader(dual.pa2)
        open_assistant(dual.pa)
        open_assistant(dual.pa2)
        assert len(posts1) == len(posts2) == 0, "Reader mount must never initiate AI work"
        qa = submit(dual.pa, "qa", 18)
        after_qa = initial | {"available": 199982, "used": 18}
        assert quota(dual.a) == quota(dual.a2) == after_qa
        # A real focus event exercises refresh in the second independent window.
        dual.pa2.bring_to_front()
        expect(dual.pa2.get_by_test_id("reader-quota-summary")).to_contain_text("199.982")
        translation = submit(dual.pa2, "translate", 120)
        final = initial | {"available": 199862, "used": 138}
        assert quota(dual.a) == quota(dual.a2) == final
        dual.pa.bring_to_front()
        expect(dual.pa.get_by_test_id("reader-quota-summary")).to_contain_text("199.862")
        ids = {qa["id"], translation["id"]}
        assert len(ids) == 2
        assert {item["id"] for item in operations(dual.a)} == original_ids | ids
        assert len(posts1) == len(posts2) == 1
        for page in (dual.pa, dual.pa2):
            page.reload()
            expect(page.get_by_role("main").locator("canvas").first).to_be_visible()
            open_assistant(page)
            expect(page.get_by_test_id("reader-quota-summary")).to_contain_text("199.862")
            open_assistant(page)
            page.get_by_role("tab", name=re.compile(r"^AI Gateway")).click()
            expect(page.get_by_text(translation["result_text"], exact=True)).to_be_visible()
            page.wait_for_timeout(2000)  # Catch effect-triggered POSTs after hydration.
        assert len(posts1) == len(posts2) == 1, "Reload caused duplicate operation POST"
        assert quota(dual.a) == quota(dual.a2) == final
        assert quota(b) == b_quota
        assert get_json(b, "/api/user/usage") == b_usage
        assert operations(b) == b_operations
        assert ids <= {item["id"] for item in operations(dual.a, "/api/user/usage")}
        assert not ids & {item["id"] for item in operations(b, "/api/user/usage")}
        for operation_id in ids:
            assert b.request.get(f"/api/ai/operations/{operation_id}").status == 404
            me = get_json(b, "/api/auth/me")
            assert b.request.post(f"/api/ai/operations/{operation_id}/cancel",
                                  headers={"X-CSRF-Token": me["csrf_token"]}).status == 404
        assert quota(dual.a) == final
        pb.goto(READER)
        expect(pb.locator("canvas")).to_have_count(0)
        for operation in (qa, translation):
            expect(pb.get_by_text(operation["result_text"], exact=True)).to_have_count(0)
        dual.pa.keyboard.press("Escape")
        dual.pa.get_by_role("button",name="Menu tài khoản",exact=True).click()
        dual.pa.get_by_role("menuitem",name="Đăng xuất",exact=True).click()
        expect(dual.pa).to_have_url(re.compile(r"/login(?:\?.*)?$"))
        for endpoint in ("/api/user/quota", "/api/user/usage", "/api/ai/operations", CONTENT):
            assert dual.a.request.get(endpoint).status == 401
        login(dual.pa, B)
        dual.pa.go_back()
        # Inspect Back before reload to expose cached user-state leaks.
        for operation in (qa, translation):
            expect(dual.pa.get_by_text(operation["result_text"], exact=True)).to_have_count(0)
        expect(dual.pa.locator("canvas")).to_have_count(0)
        dual.pa.goto(READER)
        dual.pa.reload()
        expect(dual.pa.locator("canvas")).to_have_count(0)
        assert quota(dual.a) == b_quota
        assert get_json(dual.a, "/api/user/usage") == b_usage
        assert operations(dual.a) == b_operations
        assert quota(dual.a2) == final, "Logout of one session must preserve the shared ledger"


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 390, 375])
def test_exhausted_subsidy_exact_banner_theme_mobile_and_persistence(
    browser: Browser, subsidy_url: str, theme: str, width: int, tmp_path: Path,
) -> None:
    with browser.new_context(base_url=subsidy_url, locale="vi-VN",
                             viewport={"width": width, "height": 900}) as context:
        context.add_init_script(f"localStorage.setItem('lexora_theme', '{theme}');"
                                "localStorage.setItem('lexora_locale', 'vi');")
        page = context.new_page()
        page.set_default_timeout(20000)
        errors: list[str] = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        posts = observe_posts(page)
        login(page, A)
        expected = {"granted": 200000, "held": 0, "available": 0, "used": 200000,
                    "lexora_subsidized": 40000}
        assert quota(context) == expected
        assert get_json(context, "/api/user/upload-usage")["used_uploads"] == 2
        before = operations(context)
        assert len(before) == 2 and all(item["status"] == "settled" for item in before)
        for target in ("/app", READER):
            page.goto(target)
            if target == "/app":
                open_account(page, width)
            expect(page.locator("html")).to_have_attribute("data-theme", theme)
            summary_id = "reader-quota-summary" if target == READER else "account-quota-summary"
            if target == READER:
                open_assistant(page)
            banner = page.get_by_test_id(summary_id)
            expect(banner).to_have_text(BANNER)
            expect(banner).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
            assert banner.evaluate("e => e.scrollWidth <= e.clientWidth + 1")
            if target == READER:
                expect(page.get_by_role("main").locator("canvas").first).to_be_visible()
                assert context.request.get(CONTENT).status == 200
                open_assistant(page)
                page.get_by_role("tab", name=re.compile(r"^AI Gateway")).click()
                # Integrated UI permits submitting to receive a real server denial.
                # Empty-question submit remains disabled; Translate availability
                # is not used as a substitute for server-side quota enforcement.
                expect(page.get_by_role("button", name="Gửi câu hỏi mô phỏng", exact=True)).to_be_disabled()
                expect(page.get_by_role("button", name="Dịch thử PDF (Mô phỏng)", exact=True)).to_be_visible()
            page.keyboard.press("Tab")
            assert page.evaluate("document.activeElement !== document.body")
            page.screenshot(path=str(tmp_path / f"{theme}-{width}-{'reader' if target == READER else 'library'}.png"),
                            full_page=True)
            page.reload()
            if target == "/app":
                open_account(page, width)
            if target == READER:
                open_assistant(page)
            expect(page.get_by_test_id(summary_id)).to_have_text(BANNER)
            page.wait_for_timeout(2000)
        assert not posts, "Exhausted account mount/reload must not dispatch AI work"
        assert quota(context) == expected
        assert operations(context) == before
        assert get_json(context, "/api/user/upload-usage")["used_uploads"] == 2
        assert not errors, errors


def open_assistant(page: Page) -> None:
    if not page.get_by_role("tab", name=re.compile(r"^AI Gateway")).is_visible():
        page.get_by_role("button", name="Công cụ PDF và trợ lý", exact=True).click()
        page.get_by_role("menuitem", name="Mở trợ lý AI", exact=True).click()


def open_account(page: Page, width: int) -> None:
    page.get_by_role("button", name="Menu tài khoản", exact=True).click()
    page.get_by_role("menuitem", name="Tài khoản & hạn mức", exact=True).click()
