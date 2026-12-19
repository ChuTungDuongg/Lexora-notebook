'use strict'
const $ = selector => document.querySelector(selector)
const el = id => document.getElementById(id)
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const node = (tag, className, text) => {
  const n = document.createElement(tag)
  if (className) n.className = className
  if (text != null) n.textContent = text
  return n
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '/icons.svg#' + name)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}
function button(text, fn, cls='', glyph='') {
  const b = node('button', cls, text)
  if (glyph) b.prepend(icon(glyph))
  b.onclick = fn
  return b
}
function addIcons(root) {
  for (const control of root.querySelectorAll('[data-icon]')) {
    if (control.tagName==='I') {
      control.replaceWith(icon(control.dataset.icon))
      continue
    }
    control.prepend(icon(control.dataset.icon))
    if (control.title && !control.textContent) control.ariaLabel = control.title
  }
}
addIcons(document)
addIcons(el('backupTemplate').content)
let toastTimer
function toast(msg, duration=3600) {
  clearTimeout(toastTimer)
  el('toast').textContent = msg
  el('toast').hidden = false
  if (duration) toastTimer = setTimeout(()=>el('toast').hidden = true, duration)
}
function fail(e) {
  const msg = e.message === 'Failed to fetch' ? 'Mất kết nối với ứng dụng. Hãy mở lại Lexora.' : e.message
  if (el('popup').open) {
    $('#body .error')?.remove()
    el('body').append(node('p', 'error', msg))
  } else toast(msg, 6000)
}
window.addEventListener('unhandledrejection', e => { e.preventDefault(); fail(e.reason) })
async function apiResponse(path, payload, headers={}) {
  const opts = {headers}
  if (payload !== undefined) {
    opts.method = 'POST'
    headers['X-SongNgu'] = '1'
    const session = sessionStorage.getItem('readerSession')
    if (session) headers['X-SongNgu-Session'] = session
    if (payload instanceof File) opts.body = payload
    else {
      headers['Content-Type'] = 'application/json'
      opts.body = JSON.stringify(payload)
    }
  }
  const response = await fetch('/api/' + path, opts)
  if (!response.ok) {
    const data = await response.json().catch(()=>({}))
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Thao tác không thành công. Vui lòng thử lại.')
  }
  return response
}
async function api(path, payload, headers) {
  return (await apiResponse(path, payload, headers)).json()
}
const mobile = matchMedia('(max-width: 1000px)')
function sidebar(open) {
  document.body.classList.toggle('closed', !open)
  if (!mobile.matches) localStorage.setItem('sidebar', open ? 'yes' : 'no')
}
sidebar(!mobile.matches && localStorage.getItem('sidebar') !== 'no')
mobile.onchange = () => sidebar(!mobile.matches)
el('openSide').onclick = () => sidebar(true)
el('closeSide').onclick = el('shade').onclick = () => sidebar(false)

let doc, state, page=1, record, tab='toc', marking=false, generation=0, timer, lastStatus
const endpoint = () => 'books/' + doc.id + '/'
const pageVi = () => clamp(page + (state.mode === 'both' ? state.offset : 0), 1, doc.pages)
const views = [...document.querySelectorAll('.view')]
const langOf = view => view.parentElement.id
const pageOf = view => langOf(view)==='en' ? page : pageVi()
const ref = (n, i) => n + '-' + i
const pressed = (id,on) => el(id).setAttribute('aria-pressed', on)
const close = () => el('popup').close()
function modal(title) {
  const dialog = el('popup')
  el('diaTitle').textContent = title
  el('body').replaceChildren()
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  return el('body')
}
el('dismiss').onclick = close
el('popup').addEventListener('close', () => {
  const field = el('apiKey')
  if (field) field.value = ''
  if (!el('popup').open && el('backupPanel')) el('body').replaceChildren()
})
el('popup').onclick = e => {
  if (el('dismiss').disabled) return
  const r = el('popup').getBoundingClientRect()
  if (e.target === el('popup') && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) close()
}

let connection = {connected:false}
const isCloud = book => book?.engine==='gpt-6-luna'
function displayConnection(info) {
  connection=info
  const trigger=el('openai')
  trigger.classList.toggle('active', info.connected)
  trigger.title=info.connected?'Lexora AI đang bật cho PDF mới':'Cài đặt OpenAI · PDF mới dịch ngoại tuyến'
  trigger.setAttribute('aria-label',trigger.title)
  trigger.querySelector('span').textContent=info.connected?'Lexora AI':'OpenAI'
  el('homeEngine').textContent=info.connected?'Lexora AI đang bật':'Dịch ngoại tuyến'
  el('importHint').textContent=info.connected?'Dịch bằng Lexora AI qua API có phí. Hãy ẩn thông tin người bệnh.':
    'Kéo thả PDF tiếng Anh vào đây để dịch song ngữ trên máy.'
  el('upload').title=info.connected?'Dịch PDF bằng Lexora AI · Có phí API':'Dịch PDF ngoại tuyến trên máy'
  return info
}
async function getConnection() {
  return displayConnection(await api('openai'))
}
async function openAI(replace=false) {
  const info=await getConnection()
  const body=modal('Cài đặt OpenAI')
  const area=node('div','apiSettings')
  body.append(area)
  const banner=node('div','apiBanner')
  const label=node('div')
  label.append(node('strong','','Lexora AI'),node('small','',info.connected?
    'Đang dùng cho PDF mới':'Tùy chọn dịch và hiệu đính y khoa'))
  banner.append(icon('shield-check'),label,node('span','',info.connected?'Đã kết nối':'Chưa bật'))
  area.append(banner)
  if (info.problem) area.append(node('p','error',info.problem))
  if (!info.connected || replace) {
    area.append(node('p','',info.connected?'Thay khóa sẽ tạm dừng các bản dịch Lexora AI đang chạy.':
      'Dịch ngoại tuyến không cần khóa. Lexora AI dùng mô hình gpt-6-luna của OpenAI để dịch và đối chiếu từng đoạn với bản gốc.'))
    const input=node('input')
    input.id='apiKey'
    input.type='password'
    input.autocomplete='off'
    input.autocapitalize='off'
    input.spellcheck=false
    input.maxLength=2048
    input.placeholder='Dán khóa API của bạn'
    const title=node('label','','Khóa API OpenAI')
    title.htmlFor=input.id
    const remember=node('input')
    remember.type='checkbox'
    remember.id='rememberKey'
    remember.checked=info.connected && info.persistent
    const storage=node('label','rememberKey','Mã hóa và lưu khóa cho tài khoản Windows này')
    storage.prepend(remember)
    area.append(title,input,storage,node('p','apiNotice',
      'App gửi văn bản và thuật ngữ liên quan của PDF mới tới OpenAI. Kiểm tra khóa và dịch có thể phát sinh phí API. Hãy ẩn thông tin nhận dạng người bệnh trước khi mở tệp.'))
    const buttons=node('div','buttons')
    const submit=button('Kết nối và bật',async()=>{
      if (!input.value.trim()) return input.focus()
      submit.disabled=el('dismiss').disabled=true
      cancel.disabled=remember.disabled=true
      input.disabled=true
      submit.textContent='Đang kiểm tra…'
      const value=input.value.trim()
      input.value=''
      try {
        const updated=await api('openai',{action:'connect',key:value,remember:remember.checked})
        displayConnection(updated)
        if (area.isConnected && el('popup').open) await openAI()
      } catch(e) {
        fail(e)
        input.disabled=false
        remember.disabled=cancel.disabled=false
        input.focus()
      } finally {
        el('dismiss').disabled=false
        submit.textContent='Kết nối và bật'
      }
    },'primary')
    const cancel=button(replace?'Quay lại':'Đóng',replace?()=>openAI():close,'border')
    submit.disabled=true
    input.oninput=()=>{submit.disabled=!input.value.trim()}
    input.onkeydown=e=>{if (e.key==='Enter') submit.click()}
    buttons.append(cancel,submit)
    area.append(buttons)
    input.focus()
  } else {
    area.append(node('p','',info.persistent?'Khóa đã được mã hóa cho tài khoản Windows này.':
      'Khóa chỉ dùng trong phiên chạy ứng dụng này.'))
    area.append(node('p','apiNotice','PDF mới sẽ gửi văn bản và thuật ngữ liên quan tới OpenAI. Hãy ẩn thông tin nhận dạng người bệnh. Việc dịch có phí vẫn tiếp tục khi đóng cửa sổ. Để dừng, bấm tạm dừng ở bảng bên.'))
    if (doc && !doc.sample && !isCloud(doc)) {
      const section=node('div','apiBook')
      section.append(node('strong','',doc.title+' · '+doc.pages+' trang'),
        node('p','','Bản đang đọc vẫn là bản ngoại tuyến. Mở bản Lexora AI sẽ dịch từ PDF gốc nếu chưa có bản riêng. Giữ nguyên bản cũ và ghi chú.'))
      const translate=button('Mở bản Lexora AI',async()=>{
        translate.disabled=true
        try {
          await saveQueue
          const meta=await api(endpoint()+'luna',{})
          close()
          showBook(meta)
        } finally { translate.disabled=false }
      },'primary')
      translate.id='translateLuna'
      section.append(translate)
      area.append(section)
    } else if (isCloud(doc) && lastStatus?.paused) {
      area.append(button('Tiếp tục dịch',()=>{close();job('resume')},'primary','play'))
    }
    const line=node('div','buttons')
    line.append(button('Thay khóa',()=>openAI(true),'border'),button('Đóng',close,'border'))
    area.append(line)
  }
  if (!replace && (info.connected || info.persistent)) {
    const forget=button('Xóa khóa và dùng ngoại tuyến',async()=>{
      forget.disabled=true
      try {
        displayConnection(await api('openai',{action:'forget'}))
        close()
        if (doc) go(page,false)
        toast('Đã xóa khóa. PDF mới sẽ dịch ngoại tuyến.')
      } finally { forget.disabled=false }
    },'danger')
    forget.id='forgetKey'
    area.querySelector('.buttons').prepend(forget)
  }
}
el('openai').onclick=()=>openAI()
el('popup').oncancel=e=>{if(el('dismiss').disabled) e.preventDefault()}

async function openFile(file) {
  if (file && !file.name.toLowerCase().endsWith('.pdf')) return toast('Hãy chọn một tệp có đuôi .pdf.')
  close()
  if (el('upload').disabled) return
  el('pickFile').disabled = el('upload').disabled = true
  let reused = false
  toast(file ? 'Đang mở PDF trên máy…' : 'Đang mở tài liệu mẫu…', 0)
  try {
    const meta = file ? await api('import', file, {'X-Name':encodeURIComponent(file.name),
      'X-Engine':connection.connected?connection.model:'offline'}) :
      await api('import?sample=true', {})
    reused = !!file && meta.done===meta.pages
    showBook(meta)
  } finally {
    el('toast').hidden = true
    el('pickFile').disabled = el('upload').disabled = false
  }
  if (reused) toast('Đã mở bản lưu của PDF này. Chọn “Dịch lại” để xử lý từ bản gốc.',5500)
}
el('upload').onclick = () => el('file').click()
el('file').onchange = e => {
  const file = e.target.files[0]
  e.target.value = ''
  if (file) openFile(file)
}
document.ondragover = e => {
  e.preventDefault()
  if (e.dataTransfer.types.includes('Files')) el('drop').hidden = false
}
document.ondragleave = e => { if (!e.relatedTarget) el('drop').hidden = true }
document.ondrop = e => {
  e.preventDefault()
  el('drop').hidden = true
  if (el('popup').open) return
  const file = e.dataTransfer.files[0]
  if (file) openFile(file)
}

let books=[], bookFilter='all', homeTimer, listRequest=0
const homeVisible=()=>document.body.dataset.screen==='home'
const filters={
  all:()=>true, pins:b=>b.pinned,
  active:b=>!b.paused && b.done+b.errors.length<b.pages,
  review:b=>b.errors.length || b.paused || Object.keys(b.review||{}).length
}
const titles={all:'Tài liệu của tôi',pins:'Đã ghim',active:'Đang dịch',review:'Cần kiểm tra'}
const plain=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d')
const bookUrl=b=>'books/'+b.id+'/'
const bookEngine=item=>item.sample?'Bản mẫu':isCloud(item)?'Lexora AI':'Ngoại tuyến'
async function enterBook(item) {
  const book=await api(bookUrl(item)+'open',{})
  close()
  showBook(book)
}
async function organize(item,fields) {
  await api(bookUrl(item)+'organize',fields)
  close()
  await fetchBooks()
}
function renameBook(item) {
  const panel=modal('Đổi tên tài liệu')
  const title=node('input','bookTitleInput')
  title.value=item.title
  title.maxLength=220
  title.ariaLabel='Tên tài liệu'
  const actions=node('div','buttons')
  const rename=button('Lưu tên',()=>organize(item,{title:title.value.trim()}),'primary')
  title.onkeydown=e=>{if (e.key==='Enter') rename.click()}
  title.oninput=()=>rename.disabled=!title.value.trim()
  actions.append(button('Hủy',close,'border'),rename)
  panel.append(title,node('p','','Tên tệp PDF gốc vẫn được giữ nguyên.'),actions)
  title.select()
}
function removeBook(item) {
  const panel=modal('Xóa khỏi thư viện?')
  panel.append(node('p','','Bản dịch “'+item.title+'” và ghi chú trong app sẽ bị xóa. Tệp PDF gốc vẫn ở trên máy.'))
  const actions=node('div','buttons')
  const remove=button('Xóa tài liệu',async()=>{
    remove.disabled=true
    try {
      await api(bookUrl(item)+'remove',{})
      close()
      await fetchBooks()
    } finally {remove.disabled=false}
  },'danger border')
  actions.append(button('Hủy',close,'border'),remove)
  panel.append(actions)
}
function bookMenu(item,anchor) {
  const menu=el('bookMenu')
  if (menu.matches(':popover-open')) menu.hidePopover()
  const option=(text,fn,glyph,cls='')=>button(text,()=>{menu.hidePopover();return fn()},cls,glyph)
  menu.replaceChildren(
    option(item.pinned?'Bỏ ghim':'Ghim lên đầu',()=>organize(item,{pinned:!item.pinned}),'pin'),
    option('Đổi tên',()=>renameBook(item),'pen-line'),
    option('Dịch lại',async()=>{await enterBook(item);await recompile()},'rotate-ccw'),
    option('Xóa khỏi thư viện',()=>removeBook(item),'trash-2','danger'))
  menu.showPopover()
  const rect=anchor.getBoundingClientRect()
  menu.style.left=Math.max(8,rect.right-menu.offsetWidth)+'px'
  menu.style.top=(rect.bottom+menu.offsetHeight+10>innerHeight?Math.max(8,rect.top-menu.offsetHeight-5):rect.bottom+5)+'px'
  menu.firstElementChild.focus({preventScroll:true})
  menu.ontoggle=()=>{if(!menu.matches(':popover-open') && !el('popup').open) anchor.focus({preventScroll:true})}
}
function card(item) {
  const row=node('article','bookRow')
  const read=button('',()=>enterBook(item),'bookName')
  read.title=item.title
  const thumb=node('img')
  thumb.alt=''
  thumb.loading='lazy'
  thumb.src='/api/'+bookUrl(item)+'image/1/en?width=150'
  thumb.onerror=()=>thumb.replaceWith(icon('file-text'))
  const summary=node('span','bookSummary')
  const name=node('strong','',item.title)
  if (item.pinned) name.prepend(icon('pin'))
  summary.append(name,node('small','',item.pages+' trang   ·   '+bookEngine(item)))
  read.append(thumb,summary)
  const complete=item.done===item.pages
  const review=Object.keys(item.review||{}).length
  const status=node('div','bookStatus')
  const caption=complete?'Đã dịch xong':item.paused?'Tạm dừng':item.errors.length?'Có trang lỗi':
    (item.rebuilding?'Dịch lại':'Đang dịch')+' '+item.done+'/'+item.pages
  const badge=node('span',complete?'done':'',caption)
  badge.prepend(icon(complete?'circle-check':item.paused?'pause':'rotate-ccw'))
  status.append(badge)
  if (!complete) {
    const meter=node('progress')
    meter.value=item.done
    meter.max=item.pages
    meter.ariaLabel='Số trang đã dịch'
    status.append(meter)
  } else if (review) status.append(node('small','',review+' trang cần kiểm tra'))
  const resume=button(item.page>1?'Đọc tiếp · Trang '+item.page:'Mở đọc',()=>enterBook(item),'readBook','book-open')
  const more=button('',()=>bookMenu(item,more),'icon moreBook','ellipsis')
  more.title=more.ariaLabel='Tùy chọn cho '+item.title
  more.setAttribute('aria-haspopup','true')
  row.append(read,status,resume,more)
  return row
}
function drawBooks() {
  const term=plain(el('findBook').value.trim())
  const sort=el('sortBooks').value
  const list=books.filter(b=>filters[bookFilter](b) && plain(b.title).includes(term))
  list.sort((a,b)=>Number(b.pinned)-Number(a.pinned) ||
    (sort==='name'?a.title.localeCompare(b.title,'vi',{numeric:true}):sort==='pages'?b.pages-a.pages:b.modified-a.modified))
  for(const b of document.querySelectorAll('[data-filter]')){
    b.setAttribute('aria-pressed',b.dataset.filter===bookFilter)
    b.querySelector('span').textContent=books.filter(filters[b.dataset.filter]).length
  }
  el('shelfTitle').textContent=term?'Kết quả tìm kiếm':titles[bookFilter]
  el('resultCount').textContent=list.length
  const panel=el('booksList')
  const existing=new Map([...panel.children].map(row=>[row.dataset.id,row]))
  const rows=list.map(item=>{
    const sig=JSON.stringify([item.title,item.pinned,item.page,item.done,item.paused,item.rebuilding,item.errors.length,Object.keys(item.review||{}).length])
    const old=existing.get(item.id)
    if (old && old.dataset.signature===sig) return old
    const row=card(item)
    row.dataset.id=item.id
    row.dataset.signature=sig
    return row
  })
  if (!rows.length) {
    const msg=term?'Không có tài liệu trùng tên.':bookFilter==='pins'?'Chọn dấu ba chấm bên cạnh tài liệu để ghim.':
      bookFilter==='active'?'Hiện không có tài liệu đang dịch.':bookFilter==='review'?'Chưa có tài liệu cần kiểm tra.':
      'Chọn PDF đầu tiên hoặc đọc bản mẫu để bắt đầu.'
    const empty=node('div','shelfEmpty',msg)
    empty.prepend(icon('library-big'))
    rows.push(empty)
  }
  if (rows.length!==panel.children.length || rows.some((row,i)=>row!==panel.children[i])) panel.replaceChildren(...rows)
  el('readDemo').hidden=books.some(item=>item.sample)
}
async function fetchBooks() {
  clearTimeout(homeTimer)
  const id=++listRequest
  const list=await api('books')
  if (!homeVisible() || id!==listRequest) return
  books=list
  drawBooks()
  if (list.some(filters.active)) homeTimer=setTimeout(()=>fetchBooks().catch(fail),1500)
}
async function library() {
  generation++
  clearTimeout(toastTimer)
  el('toast').hidden=true
  clearTimeout(timer)
  clearTimeout(resizeTimer)
  doc=record=null
  document.body.dataset.screen='home'
  document.title='Thư viện PDF — Lexora'
  close()
  await saveQueue
  await fetchBooks()
}
for (const b of document.querySelectorAll('[data-filter]')) b.onclick=()=>{
  bookFilter=b.dataset.filter
  el('findBook').value=''
  drawBooks()
}
el('sortBooks').onchange=el('findBook').oninput=drawBooks
el('pickFile').onclick=()=>el('file').click()
el('readDemo').onclick=()=>openFile()
el('homeApi').onclick=()=>openAI()
el('homeTerms').onclick=()=>dictionary()
el('homeTheme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark')
el('library').onclick=library
el('shelfScroll').onscroll=()=>{if(el('bookMenu').matches(':popover-open')) el('bookMenu').hidePopover()}

function backupSelection() {
  const list=el('backupList'), all=el('backupAll'), search=el('backupSearch')
  const options=books.map(book=>{
    const row=node('label'), check=node('input'), summary=node('span')
    check.type='checkbox'
    check.value=book.id
    const progress=book.done===book.pages?book.pages+' trang':'Đã dịch '+book.done+'/'+book.pages+' trang'
    summary.append(node('strong','',book.title),node('small','',progress+' · '+bookEngine(book)))
    row.append(check,summary)
    list.append(row)
    return {row,check,title:plain(book.title)}
  })
  const empty=node('p','','Không tìm thấy tài liệu.')
  list.append(empty)
  const matching=()=>options.filter(item=>!item.row.hidden)
  const selected=()=>options.filter(item=>item.check.checked).map(item=>item.check.value)
  function update() {
    const visible=matching(), count=selected().length
    const marked=visible.filter(item=>item.check.checked).length
    all.disabled=!visible.length
    all.checked=marked>0 && marked===visible.length
    all.indeterminate=marked>0 && marked<visible.length
    empty.hidden=!!visible.length
    el('backupCount').textContent='Đã chọn '+count+' / '+options.length
    el('backupExport').disabled=!count || count>2000
    el('backupStatus').textContent=count>2000?'Mỗi tệp ZIP có thể chứa tối đa 2.000 tài liệu.':''
  }
  search.oninput=()=>{
    const term=plain(search.value.trim())
    el('backupAllLabel').textContent=term?'Chọn kết quả':'Chọn tất cả'
    for (const item of options) item.row.hidden=!item.title.includes(term)
    list.scrollTop=0
    update()
  }
  all.onchange=()=>{
    for (const item of matching()) item.check.checked=all.checked
    update()
  }
  list.onchange=update
  update()
  return selected
}
function backupDialog() {
  modal('Sao lưu và khôi phục').append(el('backupTemplate').content.cloneNode(true))
  const panel=el('backupPanel'), status=el('backupStatus'), file=el('backupFile')
  const selected=backupSelection()
  function switchMode(restore) {
    pressed('backupTab',!restore)
    pressed('restoreTab',restore)
    el('backupBooks').hidden=el('backupExport').hidden=restore
    el('restoreBooks').hidden=el('backupImport').hidden=!restore
    status.textContent=''
  }
  function report(message,error=false) {
    status.classList.toggle('error',error)
    status.textContent=message
  }
  async function run(message,task) {
    if (panel.inert) return
    const trigger=document.activeElement
    panel.inert=el('dismiss').disabled=true
    report(message)
    try {
      await task()
    } catch (e) {
      report(e.message==='Failed to fetch'?'Mất kết nối với ứng dụng. Hãy mở lại Lexora.':e.message,true)
    } finally {
      panel.inert=el('dismiss').disabled=false
      if (!panel.hidden) trigger.focus()
    }
  }
  el('backupCancel').onclick=el('backupDone').onclick=close
  el('backupTab').onclick=()=>switchMode(false)
  el('restoreTab').onclick=()=>switchMode(true)
  el('backupTab').disabled=!books.length
  switchMode(!books.length)
  el(books.length?'backupSearch':'backupChoose').focus()
  // Creating a large archive can outlast the click that started it. A fresh
  // click lets Edge open its save dialog, then stream directly to that file.
  async function saveLargeArchive(response,filename,size) {
    const controls=node('div','buttons')
    report('Đã tạo bản sao lưu ('+Math.ceil(size/1024/1024)+' MB). Chọn nơi lưu tệp ZIP.')
    status.after(controls)
    panel.hidden=true
    try {
      const target=await new Promise((resolve,reject)=>{
        const choose=button('Chọn nơi lưu',()=>{
          window.showSaveFilePicker({suggestedName:filename,types:[
            {description:'Tệp ZIP',accept:{'application/zip':['.zip']}}
          ]}).then(resolve,reject)
        },'primary','folder-open')
        controls.append(button('Hủy',()=>resolve(null),'border'),choose)
        choose.focus()
      })
      controls.remove()
      if (!target) return report('Đã hủy lưu tệp ZIP.')
      report('Đang lưu tệp ZIP…')
      await response.body.pipeTo(await target.createWritable())
      report('Đã lưu '+target.name+'.')
    } catch (e) {
      if (e.name==='AbortError') return report('Đã hủy lưu tệp ZIP.')
      throw new Error('Không thể lưu tệp ZIP. Hãy kiểm tra dung lượng và quyền ghi thư mục.')
    } finally {
      controls.remove()
      panel.hidden=false
      await response.body.cancel().catch(()=>{})
    }
  }
  el('backupExport').onclick=()=>run('Đang tạo tệp ZIP…',async()=>{
    const response=await apiResponse('backups/export',{ids:selected()})
    const filename='SongNgu-'+new Date().toLocaleDateString('sv-SE')+'.zip'
    const size=Number(response.headers.get('Content-Length'))
    if (size>256*1024*1024 && window.showSaveFilePicker) return saveLargeArchive(response,filename,size)
    const link=node('a')
    link.download=filename
    link.href=URL.createObjectURL(await response.blob())
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    report('Đã tạo '+link.download+'. Xem tệp trong mục Tải xuống.')
  })
  el('backupChoose').onclick=()=>file.click()
  file.onchange=()=>{
    const zip=file.files[0]
    el('backupFilename').textContent=zip?.name || 'Chưa chọn tệp'
    const valid=zip?.size>0 && /\.zip$/i.test(zip.name)
    el('backupImport').disabled=!valid
    report(zip && !valid?'Hãy chọn tệp ZIP do Lexora hoặc Song Ngữ tạo.':'',!valid)
  }
  el('backupImport').onclick=()=>run('Đang khôi phục tài liệu…',async()=>{
    const {imported,skipped,paused}=await api('backups/import',file.files[0],{'Content-Type':'application/zip'})
    bookFilter='all'
    el('findBook').value=''
    let note='Đã bỏ qua '+skipped+' tài liệu trùng. '
    if (paused) note+=paused+' tài liệu dịch dở đang tạm dừng. Mở từng tài liệu để tiếp tục dịch.'
    try {
      await fetchBooks()
    } catch {
      note+=' Chưa tải được thư viện. Hãy mở lại ứng dụng để xem tài liệu.'
    }
    report('')
    panel.hidden=true
    el('backupResult').hidden=false
    const heading=$('#backupResult h2')
    heading.textContent='Đã khôi phục '+imported+' tài liệu'
    $('#backupResult p').textContent=note
    heading.focus()
  })
}
el('homeBackup').onclick=backupDialog

let saveQueue = Promise.resolve()
function save() {
  const url = endpoint()+'state', payload = {page, state:structuredClone(state)}
  saveQueue = saveQueue.then(()=>api(url,payload)).catch(fail)
  return saveQueue
}
function showBook(meta) {
  clearTimeout(homeTimer)
  document.body.dataset.screen='reader'
  doc = meta
  state = {notes:{}, bookmarks:[], highlights:[], sync:true, offset:0, mode:'both', crop:false, zoom:100, ...doc.state}
  lastStatus = null
  tab = 'toc'
  marking = false
  el('docName').textContent = doc.title
  document.title = doc.title + ' — Lexora'
  el('sampleMark').hidden = !doc.sample
  el('page').max = doc.pages
  el('total').textContent = '/ '+doc.pages
  el('mode').value = state.mode
  progress(doc)
  go(doc.page)
}
function tocEntry(title, n, level=1) {
  const b = button('', () => go(n), 'entry' + (n===page?' active':'')+(level>1?' sub':''))
  b.style.paddingLeft = (11 + Math.min(4,level-1)*15)+'px'
  b.append(node('span','',title),node('small','', n))
  return b
}
function drawSide() {
  const side = el('contents')
  const old = side.scrollTop
  side.replaceChildren()
  const toc = tab==='toc'
  el('tocTab').classList.toggle('active',toc)
  el('notesTab').classList.toggle('active',!toc)
  const notePages = Object.keys(state.notes)
  el('noteCount').textContent = notePages.length || ''
  if (toc) {
    if (doc.toc.length) {
      for (const [level, title, n] of doc.toc) side.append(tocEntry(title, n, level))
    } else {
      const start = Math.max(1, page-100)
      for (let n=start;n<=Math.min(doc.pages,start+199);n++) side.append(tocEntry('Trang '+n,n))
    }
  } else {
    side.append(button('Ghi chú trang '+page,()=>note(page),'add','square-pen'))
    const marked = [...new Set([...state.bookmarks, ...notePages.map(Number), ...state.highlights.map(s=>Number(s.split('-')[0]))])].sort((a,b)=>a-b)
    if (!marked.length) side.append(node('p','desc','Ghi chú, trang đánh dấu và đoạn tô sáng sẽ xuất hiện ở đây.'))
    for (const n of marked) {
      const row = node('div','row')
      const item = tocEntry(state.notes[n] || 'Trang '+n,n)
      if (state.bookmarks.includes(n)) item.prepend(icon('bookmark'))
      row.append(item)
      if (state.notes[n]) {
        const edit = button('',()=>note(n),'icon','pen-line')
        edit.title='Sửa ghi chú'
        row.append(edit)
      }
      side.append(row)
      const count = state.highlights.filter(id=>id.startsWith(n+'-')).length
      if (count) side.append(button(count+' đoạn tô sáng',()=>go(n),'entry sub','highlighter'))
    }
  }
  side.scrollTop = old
  const active = side.querySelector('.active')
  if (active && toc) active.scrollIntoView({block:'nearest'})
}
function setTab(name) {
  tab = name
  el('contents').scrollTop = 0
  drawSide()
}
el('tocTab').onclick = () => setTab('toc')
el('notesTab').onclick = () => setTab('notes')
function updateToolbar() {
  const pair = state.mode === 'both'
  el('panes').dataset.mode = state.mode
  el('sync').hidden = el('offsetBox').hidden = !pair
  pressed('sync', state.sync)
  pressed('crop', state.crop)
  pressed('highlight', marking)
  pressed('bookmark',state.bookmarks.includes(page))
  document.body.classList.toggle('marking', marking)
  el('page').value = page
  el('prev').disabled = page===1
  el('next').disabled = page===doc.pages
  el('offset').textContent = (state.offset>0?'+':'') + state.offset
  el('offsetMinus').disabled = pageVi()===1
  el('offsetPlus').disabled = pageVi()===doc.pages
  el('zoom').textContent = state.zoom+'%'
  el('zoomIn').disabled = state.zoom>=350
  el('zoomOut').disabled = state.zoom<=50
  el('enPage').textContent = 'Trang ' + page
  el('viPage').textContent = 'Trang ' + pageVi()
  el('editPage').disabled = !record?.en.length || !!lastStatus?.previous
  const issue = record?.issues.some((msg,i)=>msg && !record.edited.includes(i))
  const quality = el('quality')
  quality.hidden = !record || (record.en.length && !issue)
  quality.textContent = !record?.en.length ? 'Không có chữ' : record.ocr ? 'Kiểm tra OCR' : 'Cần kiểm tra'
}
function progress(s) {
  lastStatus = s
  const running=!!s.rebuilding && !s.paused && s.errors.length+s.done<s.pages
  const again=el('recompile')
  again.classList.toggle('running',running)
  again.disabled=running
  again.querySelector('span').textContent=running?'Đang dịch lại':'Dịch lại'
  again.title=running?'Còn '+s.rebuilding+' trang cần dịch lại':'Dịch lại (Ctrl + Enter)'
  el('engine').textContent = isCloud(s) ? 'Bản dịch Lexora AI' : 'Bản dịch ngoại tuyến'
  const issue=el('jobProblem')
  issue.hidden=!s.problem
  issue.textContent=s.problem
  issue.onclick=()=>openAI()
  const finished = s.done===s.pages
  el('meter').max = s.pages
  el('meter').value = s.done
  el('progress').textContent = running?'Đang dịch lại · Còn '+s.rebuilding+' trang':
    (s.paused && !finished?'Đã dừng · ':'Đã xử lý ')+s.done+' / '+s.pages+' trang'
  const pending = Object.keys(s.review||{})
  el('review').hidden = !pending.length
  el('review').textContent = pending.length+' trang cần kiểm tra'
  const b = el('pauseJob')
  b.hidden = finished || s.errors.length+s.done===s.pages
  b.replaceChildren(icon(s.paused ? 'play' : 'pause'))
  b.ariaLabel = b.title = s.paused ? 'Tiếp tục dịch' : 'Tạm dừng dịch'
  b.onclick = ()=>job(s.paused ? 'resume' : 'pause')
  el('retryJob').hidden = !s.errors.length
  el('retryJob').textContent = 'Dịch lại '+s.errors.length+' trang lỗi'
}
async function job(action) {
  if (action!=='pause' && isCloud(doc) && !(await getConnection()).connected) return openAI()
  const s = await api(endpoint()+action,{})
  progress(s)
  go(page,false)
}
el('retryJob').onclick = ()=>job('retry')
function loading(view, message, spin=true) {
  const box = view.querySelector('.await')
  box.classList.toggle('spin', spin)
  box.replaceChildren(node('span','',message))
  box.hidden = false
  return box
}
function arrange(view) {
  const paper = view.querySelector('.paper'), canvas = paper.firstElementChild
  const [x,y] = state.crop ? (view.data?.crop || [0,0]) : [0,0]
  const w = Math.round(view.clientWidth * state.zoom / 100)
  if (!w) return
  paper.style.width = w+'px'
  const full = Math.round(w/(1-2*x))
  canvas.style.width = full+'px'
  const img = view.querySelector('img')
  const h = img.naturalWidth ? full*img.naturalHeight/img.naturalWidth : 0
  canvas.style.transform = 'translate('+(-full*x)+'px, '+(-y*h)+'px)'
  paper.style.height = Math.round(h*(1-2*y))+'px'
}
function paint(view, force=false) {
  if (!view.clientWidth) return
  arrange(view)
  const gen = generation
  const n = pageOf(view)
  const lang = langOf(view)
  if (lang==='vi' && !view.data) return
  const w = view.clientWidth * state.zoom/100
  const width = clamp(Math.ceil(w*(state.crop ? 2.65 : 2)*Math.max(1,devicePixelRatio/1.5)/100)*100,1100,3750)
  const url = '/api/'+endpoint()+'image/'+n+'/'+lang+'?width='+width+'&v='+(lang==='en'?0:view.data.version)
  if (url === view.requested && !force) return
  view.requested = url
  const img = new Image()
  img.draggable = false
  img.alt = (lang==='en'?'Bản gốc tiếng Anh, trang ':'Bản dịch tiếng Việt, trang ')+n
  img.onload = () => {
    if (generation!==gen || view.requested!==url) return
    view.querySelector('img').replaceWith(img)
    view.querySelector('.paper').hidden = false
    view.querySelector('.await').hidden = true
    arrange(view)
    if (state.sync && lang==='vi' && state.mode==='both') syncFrom(views[0])
  }
  img.onerror = () => {
    if (generation!==gen || view.requested!==url) return
    const box = loading(view,'Không thể hiển thị trang này.',false)
    box.append(button('Thử lại',()=>paint(view,true),'border'))
  }
  img.src = url
}
function regions(view) {
  const data = view.data
  const panel = view.querySelector('.zones')
  panel.replaceChildren()
  if (!data) return
  const n = pageOf(view)
  const other = views.find(v=>v!==view)
  data.boxes.forEach(([l,t,r,b],i) => {
    const hit = node('div', 'zone')
    hit.dataset.idx = i
    Object.assign(hit.style,{left:l*100+'%',top:t*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%'})
    hit.classList.toggle('light',state.highlights.includes(ref(n,i)))
    hit.onmouseenter = () => {
      hit.classList.add('here')
      if (n===pageOf(other)) other.querySelector('.zones').children[i]?.classList.add('here')
    }
    hit.onmouseleave = () => document.querySelectorAll('.zone.here').forEach(z=>z.classList.remove('here'))
    hit.onclick = () => {
      if (marking) {
        toggle(state.highlights, ref(n,i))
        save()
        views.forEach(regions)
        drawSide()
      } else correct(i, data, n)
    }
    panel.append(hit)
  })
}
function displayTranslation(data) {
  record = data
  for (const view of views) {
    if (pageOf(view)===pageVi()) {
      view.data = data
      regions(view)
      paint(view)
    }
  }
  updateToolbar()
}
async function poll(gen) {
  if (gen!==generation) return
  const n = pageVi(), url = endpoint()
  const s = await api(url+'status?page='+n)
  if (gen!==generation) return
  const wasRebuilding=lastStatus?.rebuilding
  const wasPrevious=lastStatus?.previous
  progress(s)
  if (doc.toc_count!==s.toc_count || (wasRebuilding && wasRebuilding!==s.rebuilding)) {
    const refreshed = await api(url+'open',{})
    if (gen!==generation) return
    doc.toc = refreshed.toc
    doc.toc_count = refreshed.toc_count
    drawSide()
  }
  if ((s.ready && (!record || wasPrevious)) || (s.previous && !record)) {
    const data = await api(url+'page/'+n)
    if (gen!==generation) return
    displayTranslation(data)
  } else if (!s.ready && !s.previous) {
    const error = s.errors.includes(n)
    const paused = s.paused && s.active!==n
    const phase = {extract:'Đang đọc nội dung', draft:'Đang dịch', edit:'Đang hiệu đính', repair:'Đang đối chiếu', layout:'Đang dàn trang'}
    const msg = error ? 'Chưa dịch được trang này.' : paused ? s.problem||'Đang tạm dừng dịch.' :
      (s.active===n?phase[s.phase]||'Đang dịch':'Đang chờ dịch')+' trang '+n+(isCloud(s)?' · Lexora AI…':' trên máy…')
    const box = loading(views[1],msg,!paused&&!error)
    if (paused || error) {
      if (s.problem) await getConnection()
      if (gen!==generation) return
      if (isCloud(s) && !connection.connected) box.append(button('Kết nối OpenAI',()=>openAI(),'primary'))
      else box.append(button(error?'Dịch lại':'Tiếp tục dịch',()=>job(error?'retry':'resume'),'primary'))
    }
  }
  if (wasRebuilding && !s.rebuilding) toast('Đã dịch lại xong.')
  if (s.previous && (s.paused || s.errors.includes(n)) && !s.active) {
    toast(s.problem||'Dịch lại chưa hoàn tất. App đang hiển thị bản trước.',6000)
  }
  if (page!==n && !views[0].data) {
    const data = await api(url+'page/'+page).catch(()=>null)
    if (gen!==generation) return
    views[0].data = data
    regions(views[0])
    arrange(views[0])
  }
  if (s.done+s.errors.length!==s.pages && (!s.paused || s.active) ||
      (s.active && doc.toc_count < doc.toc.length)) {
    timer = setTimeout(()=>poll(gen), record?1250:500)
  }
}
function go(n, persist=true) {
  if (!doc) return
  page = clamp(Math.round(Number(n))||1, 1, doc.pages)
  if (persist) save()
  clearTimeout(timer)
  generation++
  record = null
  if (mobile.matches) sidebar(false)
  updateToolbar()
  drawSide()
  for (const v of views) {
    v.data = null
    v.requested = null
    v.querySelector('.paper').hidden = true
    v.scrollTo(0,0)
    regions(v)
    loading(v,langOf(v)==='en'?'Đang mở trang…':'Đang chuẩn bị bản dịch…')
  }
  paint(views[0])
  poll(generation)
}
el('prev').onclick = ()=>go(page-1)
el('next').onclick = ()=>go(page+1)
el('jump').onsubmit = e=>{e.preventDefault(); go(el('page').value);el('page').blur()}
el('page').onfocus = e=>e.target.select()
el('mode').onchange = e=>{state.mode=e.target.value;go(page)}
function changeOffset(n) {state.offset=n;go(page)}
el('offset').onclick = ()=>changeOffset(0)
el('offsetMinus').onclick = ()=>changeOffset(pageVi()-page-1)
el('offsetPlus').onclick = ()=>changeOffset(pageVi()-page+1)
function syncFrom(v) {
  if (!state?.sync || state.mode!=='both') return
  const other = views.find(x=>x!==v)
  const target = (v.scrollTop/Math.max(1,v.scrollHeight-v.clientHeight))*(other.scrollHeight-other.clientHeight)
  const left = (v.scrollLeft/Math.max(1,v.scrollWidth-v.clientWidth))*(other.scrollWidth-other.clientWidth)
  if (Math.abs(other.scrollTop-target)>1 || Math.abs(other.scrollLeft-left)>1) {
    other.mirror = [Math.round(target),Math.round(left)]
    other.scrollTo(left,target)
  }
}
for (const view of views) view.onscroll = () => {
  if (view.mirror && Math.abs(view.scrollTop-view.mirror[0])<2 && Math.abs(view.scrollLeft-view.mirror[1])<2) return
  view.mirror = null
  syncFrom(view)
}
el('sync').onclick = ()=>{state.sync=!state.sync; updateToolbar(); save(); syncFrom(views[0])}
let resizeTimer
function resize() {
  if (!doc) return
  views.forEach(arrange)
  clearTimeout(resizeTimer)
  resizeTimer=setTimeout(()=>views.forEach(v=>paint(v)),160)
}
new ResizeObserver(resize).observe(el('panes'))
function zoom(value) {
  state.zoom = clamp(value,50,350)
  save()
  updateToolbar()
  resize()
}
el('zoomIn').onclick = ()=>zoom(state.zoom+15)
el('zoomOut').onclick = ()=>zoom(state.zoom-15)
el('zoom').onclick = el('fit').onclick = ()=>zoom(100)
el('crop').onclick = ()=>{ state.crop=!state.crop; zoom(state.zoom) }
function toggle(list, x) {
  const i = list.indexOf(x)
  i<0 ? list.push(x) : list.splice(i,1)
}
el('highlight').onclick = ()=>{
  marking = !marking
  updateToolbar()
  if (marking) toast('Chọn đoạn cần tô sáng. Chọn lại để bỏ màu.')
}
el('bookmark').onclick = ()=>{
  toggle(state.bookmarks,page)
  updateToolbar()
  save()
  drawSide()
  toast(state.bookmarks.includes(page)?'Đã đánh dấu trang '+page:'Đã bỏ đánh dấu')
}
function theme(name) {
  localStorage.setItem('theme', name)
  document.documentElement.dataset.theme = name
  for (const b of document.querySelectorAll('#themeMenu [data-name]')) {
    b.classList.toggle('active',b.dataset.name===name)
    b.setAttribute('aria-pressed', b.dataset.name===name)
    b.onclick = ()=>{theme(b.dataset.name);el('themeMenu').hidePopover()}
  }
}
theme(localStorage.getItem('theme')||'light')
function note(n) {
  const body = modal('Ghi chú trang '+n)
  const text = node('textarea')
  text.maxLength = 10000
  text.placeholder = 'Nhập ghi chú…'
  text.ariaLabel = 'Ghi chú'
  text.value = state.notes[n] || ''
  const buttons = node('div','buttons')
  const done = async value=>{
    if (value) state.notes[n] = value
    else delete state.notes[n]
    await save()
    setTab('notes')
    close()
    toast(value?'Đã lưu ghi chú':'Đã xóa ghi chú')
  }
  if (state.notes[n]) buttons.append(button('Xóa',()=>done(''),'danger'))
  buttons.append(button('Hủy',close,'border'),button('Lưu ghi chú',()=>{
    if (text.value.trim()) done(text.value.trim())
    else text.focus()
  },'primary'))
  body.append(text,buttons)
  text.focus()
}
el('note').onclick = ()=>note(page)
function correct(i, data=record, n=pageVi()) {
  if (n===pageVi() && lastStatus?.previous) return toast('Đây là bản trước. Bạn có thể hiệu đính khi dịch lại xong.')
  if (!data?.en.length) return toast('Không tìm thấy văn bản để hiệu đính trên trang này.')
  const body = modal('Hiệu đính trang '+n)
  const row = node('div','row')
  const prev = button('',()=>correct(i-1,data,n),'icon border','chevron-left')
  prev.disabled = !i
  prev.title='Đoạn trước'
  const next = button('',()=>correct(i+1,data,n),'icon border','chevron-right')
  next.disabled = i+1===data.en.length
  next.title='Đoạn sau'
  row.append(prev,node('strong','','Đoạn '+(i+1)+' / '+data.en.length),next)
  const original = node('p','original',data.en[i])
  const text = node('textarea')
  text.id = 'correction'
  text.value = data.vi[i]
  const label = node('label','',data.edited.includes(i)?'Bản dịch đã sửa':'Bản dịch tiếng Việt')
  label.htmlFor = text.id
  body.append(row,original,label,text)
  if (data.issues[i]) body.append(node('div','warning',data.issues[i]))
  const buttons = node('div','buttons')
  const commit = button('Lưu bản dịch',async ()=>{
    if (!text.value.trim()) return text.focus()
    commit.disabled=true
    try {
      const updated = await api(endpoint()+'page/'+n+'/edit',{index:i,translation:text.value,version:data.version})
      if (n===pageVi()) displayTranslation(updated)
      else {views[0].data=updated;regions(views[0])}
      close()
      toast('Đã lưu bản dịch vào bộ nhớ của tài liệu')
      const meta = await api(endpoint()+'open',{})
      if (meta.id===doc.id) { doc.toc = meta.toc; drawSide(); progress(meta) }
    } finally {commit.disabled=false}
  },'primary','check')
  buttons.append(button('Hủy',close,'border'),commit)
  body.append(buttons)
}
el('editPage').onclick=el('quality').onclick=()=>correct(Math.max(0,record?.issues.findIndex((msg,i)=>msg&&!record.edited.includes(i))??0))
el('review').onclick=()=>{
  const container=modal('Trang cần kiểm tra')
  container.append(node('p','','Hãy đối chiếu những trang có cảnh báo về số liệu, đơn vị, ý phủ định, chữ tiếng Anh, nhận dạng từ ảnh hoặc bố cục.'))
  for (const [num,ids] of Object.entries(lastStatus.review||{})) {
    const row = node('div','row')
    row.append(button('Trang '+num+' · '+(ids[0]===-1?'Không tìm thấy chữ':ids.length+' đoạn'),()=>{
      close()
      state.offset=0
      state.mode='both'
      el('mode').value='both'
      go(Number(num))
    },'choice border','file-text'))
    container.append(row)
  }
}

async function dictionary() {
  const terms=await api('terms')
  const body=modal('Từ điển thuật ngữ')
  body.append(node('p','','App ưu tiên cụm từ dài nhất và dùng thuật ngữ y khoa theo ngữ cảnh. Mục bạn thêm được lưu trên máy và dùng cho các lần dịch sau.'))
  const search=node('input','termSearch')
  search.placeholder='Tìm theo tiếng Anh hoặc tiếng Việt'
  search.ariaLabel=search.placeholder
  const list=node('div','termList')
  const en=node('input'), vi=node('input')
  en.id='termEn'
  vi.id='termVi'
  const form=node('div','termForm')
  for (const [txt,field] of [['Tiếng Anh',en],['Tiếng Việt',vi]]) {
    const group=node('div')
    const label=node('label','',txt)
    label.htmlFor=field.id
    field.maxLength=field===en?128:260
    group.append(label,field)
    form.append(group)
  }
  const buttons=node('div','buttons')
  const clear=button('Bỏ tùy chỉnh',()=>storeTerm(''),'danger')
  clear.hidden=true
  function draw() {
    list.replaceChildren()
    const items=Object.entries({...terms.default,...terms.custom})
    items.sort(([a],[b])=>Number(b in terms.custom)-Number(a in terms.custom)||a.localeCompare(b))
    for (const [word,term] of items) {
      if (!(word+' '+term).toLowerCase().includes(search.value.toLowerCase().trim())) continue
      const item=button('',()=>{
        en.value=word;vi.value=term
        clear.hidden=!(word in terms.custom)
        vi.focus()
      },'word')
      item.append(node('span','',word),node('span','',term))
      if (word in terms.custom) item.classList.add('custom')
      list.append(item)
    }
    if (!list.children.length) list.append(node('p','','Chưa có mục phù hợp. Bạn có thể thêm bên dưới.'))
  }
  search.oninput=draw
  en.oninput=()=>{clear.hidden=!(en.value.trim().toLowerCase() in terms.custom)}
  const result=node('div','termStatus')
  result.role='status'
  async function storeTerm(value) {
    if(!en.value.trim()) return en.focus()
    if(value!=='' && !vi.value.trim()) return vi.focus()
    terms.custom=await api('terms',{en:en.value,vi:value})
    search.value=''
    en.value=vi.value=''
    clear.hidden=true
    result.textContent=value?'Đã lưu thuật ngữ.':'Đã bỏ tùy chỉnh.'
    draw()
    list.scrollTop=0
  }
  buttons.append(clear,button('Lưu thuật ngữ',()=>vi.value.trim()?storeTerm(vi.value):vi.focus(),'primary','check'))
  const refresh=button('Dịch lại tài liệu này',()=>recompile(true),'border','rotate-ccw')
  const controls=node('div','buttons')
  if (doc) controls.append(refresh)
  controls.append(button('Đóng',close,'border'))
  body.append(search,list,form,buttons,result,controls)
  draw()
}
el('terms').onclick=dictionary

async function recompile(fromDictionary=false) {
  if (!doc || el('recompile').disabled) return toast('App đang xử lý bản dịch.')
  if (isCloud(doc) && !(await getConnection()).connected) return openAI()
  const n=pageVi(), url=endpoint()
  const body=modal('Dịch lại')
  const label=node('label','','Phạm vi')
  const scope=node('select')
  scope.id='refreshScope'
  label.htmlFor=scope.id
  scope.add(new Option('Trang hiện tại · Trang '+n,'current'))
  if (doc.pages>1) scope.add(new Option('Toàn bộ tài liệu · '+doc.pages+' trang','all'))
  if (fromDictionary && doc.pages>1) scope.value='all'
  const replace=node('input')
  replace.id='includeEdited'
  replace.type='checkbox'
  const option=node('label','refreshOption','Dịch lại cả các đoạn đã hiệu đính')
  option.prepend(replace)
  const message=node('p')
  message.id='refreshDescription'
  message.role='status'
  function describe() {
    const edited=scope.value==='current' && record?.edited.length
    message.classList.toggle('warning',replace.checked)
    message.textContent=replace.checked?
      'Bản dịch mới sẽ thay các đoạn sửa tay trong phạm vi đã chọn. Ghi chú, dấu trang và phần tô sáng vẫn được giữ.':
      edited?'Giữ nguyên '+edited+' đoạn đã sửa tay trên trang này. Các đoạn còn lại sẽ dùng từ điển mới nhất.':
      'Áp dụng từ điển mới nhất và giữ nguyên các đoạn bạn đã sửa tay.'
  }
  replace.onchange=scope.onchange=describe
  describe()
  const note=node('p','apiNotice',isCloud(doc)?
    'Lexora AI sẽ dịch và hiệu đính lại. Văn bản được gửi tới OpenAI và có thể phát sinh phí API.':
    'Dịch ngoại tuyến từ PDF gốc trên máy. Bản hiện tại vẫn đọc được trong lúc chờ.')
  const bar=node('div','buttons')
  const submit=button('Dịch lại',async()=>{
    submit.disabled=true
    try {
      await saveQueue
      const meta=await api(url+'refresh',{page:scope.value==='current'?n:null,include_edited:replace.checked})
      if (url!==endpoint()) return
      if (bar.isConnected) close()
      clearTimeout(timer)
      progress({...meta,previous:!!record})
      updateToolbar()
      poll(generation)
    } finally { submit.disabled=false }
  },'primary','rotate-ccw')
  submit.id='startRefresh'
  bar.append(button('Hủy',fromDictionary?dictionary:close,'border'),submit)
  body.append(note,label,scope,option,message,bar)
  scope.focus()
}
el('recompile').onclick=()=>recompile()

function exportDialog() {
  const body=modal('Xuất PDF')
  const formats=node('select')
  formats.id='format'
  formats.add(new Option('Song ngữ Anh – Việt, hai cột','both'))
  formats.add(new Option('Chỉ bản dịch tiếng Việt','vi'))
  const scope=node('select')
  scope.id='scope'
  const all=new Option('Toàn bộ tài liệu ('+doc.pages+' trang)','all')
  all.disabled=lastStatus.done!==doc.pages
  const single=new Option('Trang '+pageVi(),'current')
  single.disabled=!record||!!lastStatus.previous
  scope.add(all)
  scope.add(single)
  scope.value=all.disabled?'current':'all'
  for (const [desc,select] of [['Bố cục',formats],['Phạm vi',scope]]) {
    const label=node('label','',desc)
    label.htmlFor=select.id
    body.append(label,select)
  }
  if (all.disabled) body.append(node('div','warning','Khi dịch xong, bạn có thể xuất toàn bộ tài liệu.'))
  body.append(node('br'),node('p','','Bản xuất gồm các đoạn đã hiệu đính. Ghi chú, màu tô và độ lệch trang chỉ dùng trong trình đọc.'))
  const buttons=node('div','buttons')
  const download=button('Tải PDF',async()=>{
    const piece=scope.value==='current'
    const url='/api/'+endpoint()+'export/'+formats.value+(piece?'?page='+pageVi():'')
    const filename=doc.title+' - '+(formats.value==='both'?'EN VI':'VI')+(piece?' - '+pageVi():'')+'.pdf'
    download.disabled=true
    download.textContent='Đang xuất…'
    try {
      const r=await fetch(url)
      if (!r.ok) throw new Error((await r.json()).detail)
      const link=node('a')
      link.href=URL.createObjectURL(await r.blob())
      link.download=filename
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),60000)
      if (body.contains(download)) close()
      toast('Đã tạo PDF. Xem tệp trong mục Tải xuống.')
    } finally {
      download.disabled=false
      download.textContent='Tải PDF'
    }
  },'primary','download')
  download.disabled=all.disabled&&single.disabled
  buttons.append(button('Hủy',close,'border'), download)
  body.append(buttons)
}
el('savePdf').onclick=exportDialog
document.onkeydown=e=>{
  if (el('popup').open || e.target.matches('input,select,textarea')) return
  if (e.ctrlKey && e.key==='o') {e.preventDefault();el('file').click();return}
  if (!doc) {
    if (e.ctrlKey && e.key==='f') {e.preventDefault();el('findBook').focus()}
    return
  }
  if (e.ctrlKey && e.key==='Enter') {e.preventDefault();recompile();return}
  if (e.key==='Escape' && marking) el('highlight').click()
  if (e.altKey||e.ctrlKey||e.metaKey) return
  if (e.key==='ArrowLeft') el('prev').click()
  if (e.key==='ArrowRight') el('next').click()
}
async function startup() {
  const params=new URLSearchParams(location.hash.slice(1))
  const token=params.get('session')
  if (token) {
    history.replaceState(null,'',location.pathname+location.search)
    const session=await api('session',{token})
    sessionStorage.setItem('readerSession',session.writeToken)
  }
  await getConnection()
  await library()
}
setInterval(()=>getConnection().catch(()=>{}),15000)
startup()

// U03: checks run only from this dialog after an explicit click.
function approvedDesktopDownload(value, hosts) {
  try {
    if (typeof value !== 'string' || /[\\\s]/.test(value) || !value.startsWith('https://')) return false
    const u = new URL(value)
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') && hosts.includes(u.hostname)
  } catch { return false }
}
async function desktopAbout() {
  const body = modal('Giới thiệu Lexora Desktop')
  const info = await api('desktop/about')
  if (!el('popup').open) return
  body.append(node('p', '', `Phiên bản đang chạy: ${info.current_version} · Kênh ${info.channel} · ${info.os} ${info.arch}`))
  const status = node('p', '', 'Kiểm tra bản mới khi bạn sẵn sàng. Sách cục bộ luôn đọc được khi mất mạng.')
  status.setAttribute('role', 'status')
  const notes = node('pre', 'releaseNotes', '')
  notes.style.whiteSpace = 'pre-wrap'
  const actions = node('div', 'desktopUpdateActions')
  const download = node('a', 'primary', 'Mở trang tải chính thức')
  download.hidden = true
  download.target = '_blank'
  download.rel = 'noopener noreferrer'
  const check = button('Kiểm tra cập nhật', async () => {
    check.disabled = true
    status.textContent = 'Đang kiểm tra…'
    download.hidden = true
    try {
      const result = await api('desktop/check-update', {})
      if (!el('popup').open) return
      status.textContent = result.message + (result.latest_version ? ` Phiên bản trên kênh: ${result.latest_version}.` : '')
      notes.textContent = result.release_notes || ''
      if (result.status === 'update_available' && result.channel === info.channel &&
          approvedDesktopDownload(result.download_url, info.allowed_download_hosts) &&
          !(info.channel === 'stable' && result.latest_version.includes('-'))) {
        download.href = result.download_url
        download.hidden = false
      }
    } catch {
      status.textContent = 'Mất mạng hoặc dịch vụ chưa sẵn sàng. Bạn vẫn đọc được sách cục bộ.'
    } finally { check.disabled = false }
  }, 'primary')
  download.onclick = event => {
    if (!approvedDesktopDownload(download.href, info.allowed_download_hosts)) event.preventDefault()
  }
  actions.append(check, download, button('Để sau', close))
  body.append(status, notes, actions)
}
el('homeAbout').onclick = el('readerAbout').onclick = desktopAbout
