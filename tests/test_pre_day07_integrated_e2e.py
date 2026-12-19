"""Integrated M3 mock journeys, with real HTTP/SQLite/workers and redesigned locators."""
import json
import os
import re
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pymupdf
import pytest
from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get('LEXORA_E2E_BASE_URL', 'http://127.0.0.1:13020')
OUT = Path('output/pre-day07/infra-m3-browser')


@pytest.fixture
def page():
    if os.environ.get('LEXORA_DAY06_E2E') != '1':
        pytest.skip('Explicit disposable integrated stack required')
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        with pw.chromium.launch(headless=True, channel='chrome') as browser:
            with browser.new_context(base_url=BASE, viewport={'width':1440,'height':900}) as ctx:
                page=ctx.new_page(); errors=[]
                page.on('pageerror', lambda e: errors.append(str(e)))
                ctx.on('page', lambda tab: tab.on('pageerror', lambda e: errors.append(str(e))))
                yield page
                assert not errors, errors


def login(page, email, home):
    page.goto('/login')
    page.locator('a[href^="/api/auth/login?"]').filter(has_text=email).click()
    expect(page).to_have_url(re.compile(re.escape(home)+r'(?:\?.*)?$'))


def test_upload_only_auto_duplicate_positions_and_ledger(page, tmp_path):
    login(page,'minh.nguyen@lexora.local','/app')
    pdf=pymupdf.open()
    for number in range(2):
        p=pdf.new_page()
        for y in (90,340):p.insert_text((72,y),'Recall 12 mg. Do not exceed 5 units.')
    path=tmp_path/'duplicates.pdf';pdf.save(path);pdf.close()
    before=page.request.get('/api/user/usage?limit=200').json()['total']
    uploads=[]
    for auto in (False,True):
        page.goto('/app');page.get_by_role('button',name='Thêm PDF',exact=True).click()
        dialog=page.get_by_role('dialog',name='Thêm tài liệu PDF',exact=True)
        expect(dialog.get_by_role('radio',name='Chỉ lưu để đọc',exact=True)).to_be_checked()
        dialog.locator('input[type="file"]').set_input_files(str(path))
        if auto:
            dialog.get_by_role('radio',name='Tự động dịch sau khi tải lên',exact=True).check()
            expect(dialog.get_by_role('button',name='Tải lên',exact=True)).to_be_disabled()
            dialog.get_by_role('checkbox',name=re.compile('Tôi xác nhận phạm vi')).check()
        with page.expect_response(lambda r:r.request.method=='POST' and bool(re.search(r'/api/notebooks/[^/]+/documents$',r.url))) as response:
            dialog.get_by_role('button',name='Tải lên',exact=True).click()
        assert response.value.status in (200,202),response.value.text()
        uploads.append(response.value.json())
        if not auto:
            assert page.request.get('/api/user/usage?limit=200').json()['total']==before
    data=uploads[-1];version=data['version_id']
    page.close()
    # Keep context, close the initiating tab, and let durable workers finish.
    ctx=page.context
    subprocess.run([sys.executable,"-m","lexora_web.ingestion.worker","--once"],check=True,timeout=60,capture_output=True)
    subprocess.run([sys.executable,"-m","lexora_web.translation.worker","--once"],check=True,timeout=60,capture_output=True)
    deadline=time.monotonic()+60
    while time.monotonic()<deadline:
        translated=ctx.request.get(f'/api/document-versions/{version}/translation').json()
        if translated.get('job',{}).get('status')=='completed':break
        time.sleep(.25)
    assert translated['job']['status']=='completed',translated
    assert translated['job']['is_simulated']
    assert ctx.request.get('/api/user/usage?limit=200').json()['total'] == before+1
    from lexora_web.database import LexoraDatabase
    with LexoraDatabase(Path(os.environ['LEXORA_DB_PATH'])).connect() as conn:
        ledger_counts={r['entry_type']:r['n'] for r in conn.execute(
            "SELECT entry_type,COUNT(*) n FROM token_ledger_entries WHERE operation_id=? AND bucket='total' GROUP BY entry_type",
            (translated['job']['operation_id'],))}
    assert ledger_counts == {'hold':1,'settle_plan':1,'release':1}
    page=ctx.new_page();page.goto(f"/app/notebooks/nb_minh_science/documents/{data['document_id']}")
    expect(page.locator('canvas').first).to_be_visible()
    expect(page.get_by_test_id('reader-ai-toggle')).to_have_attribute('aria-expanded','false')
    panel=page.get_by_test_id('persistent-translation-panel')
    expect(panel).to_contain_text('Mô phỏng · chưa dịch thật')
    blocks=translated['blocks'];assert len(blocks)==4
    assert len({b['block_id'] for b in blocks})==4
    assert blocks[0]['bbox']!=blocks[1]['bbox']
    evidence=[]
    for width in (1440,1024,390):
        page.set_viewport_size({'width':width,'height':900})
        if width!=390:page.get_by_role('button',name='Phóng to',exact=True).click()
        for block in blocks:
            if width==390:page.get_by_role('tab',name='Bản dịch',exact=True).click()
            panel.get_by_role('button',name=f"Đối chiếu đoạn {block['block_id']}, trang {block['page_number']}",exact=True).click()
            if width==390:page.get_by_role('tab',name='Gốc',exact=True).click()
            highlight=page.locator(f"[data-pdf-page='{block['page_number']}'] [data-testid='pdf-block-highlight']")
            expect(highlight).to_be_visible()
            expect(highlight).to_have_attribute('aria-label',f"Vùng gốc: {block['block_id']}")
            pct=highlight.evaluate("e=>[parseFloat(e.style.left),parseFloat(e.style.top),parseFloat(e.style.width),parseFloat(e.style.height)]")
            x0,y0,x1,y1=block['bbox']
            assert pct==pytest.approx([100*x0,100*y0,100*(x1-x0),100*(y1-y0)])
            evidence.append({'version':version,'page':block['page_number'],'block':block['block_id'],'bbox':block['bbox'],'width':width,'highlight_percent':pct})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        page.screenshot(path=str(OUT/f'duplicates-{width}.png'))
    balance=ctx.request.get('/api/user/quota').json()['available_tokens']
    posts=[];page.on('request',lambda r:posts.append(r.url) if r.method=='POST' else None)
    page.reload();expect(page.locator('canvas').first).to_be_visible()
    assert ctx.request.get('/api/user/quota').json()['available_tokens']==balance
    assert posts==[]
    (OUT/'duplicate-alignment.json').write_text(json.dumps({'checks':evidence,'job':translated['job'],'ledger_counts':ledger_counts,'balance_after_reload':balance,'posts_after_reload':posts},indent=2))


def test_staff_details_and_expired_scope(page):
    login(page,'linh.tran@lexora.local','/staff')
    page.get_by_role('button',name='Mở công việc P0-A01',exact=True).click()
    dialog=page.get_by_role('dialog',name='Công việc · P0-A01',exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text('Không có nội dung PDF riêng tư')
    assert page.request.get('/api/admin/monitoring').status==403
    login(page,'huy.le@lexora.local','/staff')
    expect(page.get_by_role('heading',name='Quyền vận hành bị từ chối')).to_be_visible()
    assert page.request.get('/api/staff/workspace').status==403


def test_live_stale_missing_monitoring(page):
    from lexora_web.database import LexoraDatabase
    from lexora_web.worker_health import WorkerHeartbeat
    db=LexoraDatabase(Path(os.environ['LEXORA_DB_PATH']))
    pids=json.loads((Path(os.environ['LEXORA_DB_PATH']).parent/'processes.json').read_text())
    for kind in ('ingestion','translation'):
        subprocess.run(['taskkill','/PID',str(pids[kind]),'/T','/F'],capture_output=True)
    login(page,'an.pham@lexora.local','/admin')
    for state in ('alive','stale','unknown'):
        with db.connect() as conn:conn.execute('DELETE FROM worker_heartbeats')
        if state!='unknown':
            for kind in ('ingestion','translation'):
                WorkerHeartbeat(db,'m3-'+kind,kind).beat(now=int(time.time())-(16 if state=='stale' else 0),force=True)
        page.goto('/admin?view=monitoring')
        response=page.request.get('/api/admin/monitoring').json()
        assert all(response[k]['heartbeat']['status']==state for k in ('ingestion','translation'))
        expect(page.get_by_role('heading',name='Monitoring',exact=True)).to_be_visible()
        expect(page.get_by_text(state,exact=False).first).to_be_visible()
        page.screenshot(path=str(OUT/f'heartbeat-{state}.png'))
