"""Exercise an isolated desktop instance. No real requests to OpenAI."""
import sys, secrets, socket, threading, time, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from contextlib import closing
import uvicorn

base = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(base),str(base/'tests')]
from songngu.desktop_session import DesktopSession, login_token
from test_medical_pipeline import Synthetic, make_pdf
from songngu import server

with tempfile.TemporaryDirectory() as temp:
    settings = server.Settings(Path(temp) / 'private')
    reader = server.create_app(settings, cloud_factory=Synthetic)
    data = make_pdf()
    key = secrets.token_hex(32)
    secret = secrets.token_hex(32)
    with closing(socket.socket()) as s:
        s.bind(('127.0.0.1',0))
        port = s.getsockname()[1]
        reader.add_middleware(DesktopSession,port=port,secret=secret)
        app = uvicorn.Server(uvicorn.Config(reader,host='127.0.0.1',port=port,log_level='error',access_log=False))
        worker = threading.Thread(target=app.run,kwargs={'sockets':[s]},daemon=True)
        worker.start()
        for _ in range(60):
            if app.started: break
            time.sleep(.05)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge',headless=True)
                view = browser.new_page(viewport={"width":1440,"height":900})
                def until(expression):
                    for _ in range(300):
                        if view.evaluate(expression):
                            return
                        view.wait_for_timeout(100)
                    raise AssertionError(expression)
                failures=[]
                view.on('pageerror',lambda e:failures.append(type(e).__name__))
                view.set_default_timeout(20000)
                view.goto(f"http://127.0.0.1:{port}/#session={login_token(secret)}")
                view.wait_for_selector('.shelfEmpty')
                assert view.title() == 'Thư viện PDF — Lexora'
                view.locator('#readDemo').click()
                view.wait_for_selector('#vi .paper:visible',timeout=30000)
                until("lastStatus.done===3")
                assert not Synthetic.calls
                view.locator('#openai').click()
                view.wait_for_selector('#apiKey')
                assert view.locator('.apiBanner strong').inner_text() == 'Lexora AI'
                for w,h in [(1280,720),(1024,768),(390,844)]:
                    view.set_viewport_size({'width':w,'height':h})
                    view.wait_for_timeout(300)
                    assert view.evaluate("['header', '#popup'].every(q=>{const e=document.querySelector(q);return e.scrollWidth<=e.clientWidth+1})")
                view.set_viewport_size({'width':1440,'height':900})
                view.locator('#dismiss').click()
                view.locator('#library').click()
                view.wait_for_selector('.bookName')
                with view.expect_file_chooser() as chooser:
                    view.locator('#pickFile').click()
                chooser.value.set_files({'name':'Renal study.pdf','mimeType':'application/pdf','buffer':data})
                until("doc?.title==='Renal study' && lastStatus.done===2")
                until("record?.version>0")
                version=view.evaluate("record.version")
                view.locator('#editPage').click()
                view.locator('#correction').fill('Tiêu đề sửa tay')
                view.get_by_text('Lưu bản dịch',exact=True).click()
                until("record?.vi[0]==='Tiêu đề sửa tay'")
                view.locator('#recompile').click()
                assert view.locator('#refreshScope').input_value()=='current'
                assert not view.locator('#includeEdited').is_checked()
                view.locator('#startRefresh').click()
                until(f"record?.version==={version+2} && !lastStatus.rebuilding")
                assert view.evaluate("record.vi[0]==='Tiêu đề sửa tay'")
                view.keyboard.press('Control+Enter')
                view.locator('#refreshScope').select_option('all')
                view.locator('#includeEdited').check()
                view.locator('#startRefresh').click()
                until(f"record?.version==={version+3} && !lastStatus.rebuilding")
                assert view.evaluate("record.vi[0]!=='Tiêu đề sửa tay' && !record.edited.length")
                assert not Synthetic.calls
                view.locator('#openai').click()
                view.locator('#apiKey').fill("bad-credential-99")
                view.locator('.apiSettings .primary').click()
                view.wait_for_selector('#body .error')
                assert view.locator('#apiKey').input_value()==''
                view.locator('#apiKey').fill(key)
                view.locator('#rememberKey').check()
                view.locator('.apiSettings .primary').click()
                view.wait_for_selector('#translateLuna')
                assert not Synthetic.calls
                assert key not in view.evaluate("JSON.stringify([localStorage,sessionStorage])")
                view.get_by_text("Thay khóa",exact=True).click()
                view.locator("#apiKey").fill(secrets.token_hex(32))
                view.locator("#rememberKey").uncheck()
                view.locator('.apiSettings .primary').click()
                view.wait_for_selector('#translateLuna')
                assert not settings.key_path.exists()
                view.locator('#translateLuna').click()
                until("isCloud(doc) && lastStatus.done===2")
                view.locator('#next').click()
                until("record?.vi[0]==='Thể tích mẫu là 5 mL.'")
                view.reload()
                view.wait_for_selector('.bookRow')
                view.locator('.readBook').first.click()
                until("isCloud(doc) && lastStatus?.done===2")
                view.locator('#openai').click()
                view.locator('#forgetKey').click()
                until("!connection.connected")
                view.locator('#file').set_input_files({'name':'Renal study.pdf','mimeType':'application/pdf','buffer':data})
                until("!isCloud(doc) && lastStatus.done===2")
                view.locator('#library').click()
                view.wait_for_selector('.bookRow')
                until("books.length===3")
                view.locator('.moreBook').first.click()
                view.get_by_text('Ghim lên đầu',exact=True).click()
                until("books.some(b=>b.pinned)")
                view.locator('[data-filter=pins]').click()
                assert view.locator('.bookRow').count()==1
                view.locator('.moreBook').click()
                view.get_by_text('Đổi tên',exact=True).click()
                view.locator('.bookTitleInput').fill('Chức năng thận')
                view.get_by_text('Lưu tên',exact=True).click()
                until("books.some(b=>b.title==='Chức năng thận')")
                view.locator('[data-filter=all]').click()
                view.locator('#findBook').fill('chuc nang than')
                assert view.locator('.bookRow').count()==1
                view.locator('#findBook').fill('')
                view.locator('#sortBooks').select_option('name')
                for w,h in [(1440,900),(820,784),(390,844)]:
                    view.set_viewport_size({'width':w,'height':h})
                    view.wait_for_timeout(200)
                    assert view.evaluate("['#home','#shelfScroll','.shelfContent','.bookRow'].every(q=>{const e=document.querySelector(q);return e.scrollWidth<=e.clientWidth+1})")
                view.locator('.moreBook').first.click()
                view.get_by_text('Xóa khỏi thư viện',exact=True).click()
                view.get_by_text('Xóa tài liệu',exact=True).click()
                until("books.length===2")
                # The second demo document must still use offline translation after disconnecting.
                view.set_viewport_size({'width':1440,'height':900})
                view.locator('#file').set_input_files(base/'docs/samples/market-days.pdf')
                until("doc?.title==='market-days' && doc.engine==='offline' && lastStatus?.done===1")
                view.wait_for_selector('#vi .paper:visible')
                until("record?.vi.some(text=>text.includes('25%'))")
                assert view.title() == 'market-days — Lexora'
                assert len(Synthetic.calls)==7
                print("PASS: offline, reader, recompile, API mock, reload, book management. Errors:",failures)
                assert not failures
                browser.close()
        finally:
            app.should_exit=True
            worker.join(15)
