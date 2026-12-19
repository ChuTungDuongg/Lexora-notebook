"""U03 browser check on the actual Desktop source runtime, not the Web workspace widget."""
import os
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright


def test_desktop_about_explicit_update_and_local_library():
    if os.environ.get('LEXORA_DAY06_DESKTOP_E2E')!='1':
        pytest.skip('Requires isolated actual Desktop source runtime and local U02 service')
    base = os.environ.get('LEXORA_DAY06_DESKTOP_URL','http://127.0.0.1:8046')
    with sync_playwright() as p:
        channel = None if Path(p.chromium.executable_path).exists() else 'chrome'
        with p.chromium.launch(headless=True,channel=channel) as browser:
            page = browser.new_page(viewport={'width':1440,'height':900})
            errors,calls = [],[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:calls.append(r.url) if 'check-update' in r.url else None)
            page.goto(base)
            expect(page.get_by_role('heading',name='Thư viện PDF',exact=True)).to_be_visible()
            page.get_by_role('button',name='Giới thiệu & cập nhật',exact=True).click()
            expect(page.get_by_text('Phiên bản đang chạy: 1.2.0 · Kênh stable · windows x64',exact=True)).to_be_visible()
            assert calls==[]
            page.get_by_role('button',name='Kiểm tra cập nhật',exact=True).click()
            expect(page.get_by_text('Cải thiện khả năng đọc tài liệu nhiều cột và bổ sung kiểm tra phiên bản chính thức.',exact=True)).to_be_visible()
            link=page.get_by_role('link',name='Mở trang tải chính thức',exact=True)
            expect(link).to_have_attribute('href','https://downloads.lexora.vn/desktop/stable/1.3.0/Lexora-Setup-1.3.0-x64.exe')
            assert len(calls)==1
            artifacts = Path(os.environ.get('LEXORA_E2E_ARTIFACTS', 'output/day06'))
            artifacts.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=str(artifacts/'desktop-u03.png'))
            page.get_by_role('button',name='Để sau',exact=True).click()
            expect(page.get_by_role('heading',name='Thư viện PDF',exact=True)).to_be_visible()
            assert not errors


def test_desktop_offline_update_does_not_block_local_library():
    base = os.environ.get('LEXORA_DAY06_DESKTOP_OFFLINE_URL')
    if not base:
        pytest.skip('Requires disposable Desktop with unreachable local release endpoint')
    with sync_playwright() as p:
        with p.chromium.launch(headless=True, channel='chrome') as browser:
            page=browser.new_page();calls=[];errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:calls.append(r.url) if 'check-update' in r.url else None)
            page.goto(base)
            expect(page.get_by_role('heading',name='Thư viện PDF',exact=True)).to_be_visible()
            page.get_by_role('button',name='Giới thiệu & cập nhật',exact=True).click()
            assert calls==[]
            page.get_by_role('button',name='Kiểm tra cập nhật',exact=True).click()
            expect(page.get_by_text('Không kiểm tra được bản mới. Bạn vẫn có thể đọc sách cục bộ; hãy thử lại khi có mạng.',exact=True)).to_be_visible()
            assert len(calls)==1
            expect(page.get_by_role('link',name='Mở trang tải chính thức',exact=True)).to_have_count(0)
            page.get_by_role('button',name='Để sau',exact=True).click()
            expect(page.get_by_role('heading',name='Thư viện PDF',exact=True)).to_be_visible()
            assert not errors,errors
