# Day 07 · Nghiệm thu backend Lexora

Worktree riêng trên nhánh `feat/day07-context-postgres` từ `origin/main` sau fetch, PR #9, SHA `1d94bae89b0e8e70fe426653f4c62582b69e3593c385efa40d8648657a8b61f4`. Checkout ban đầu ở d50b62c không có commit riêng cần nhập. Chỉ có AGENTS.md trong apps/web. Đã đối chiếu sprint trang 3, báo cáo kỹ thuật trang 105, 119, 154 và 179 cùng audit trước Day 07 và hồ sơ Day 06. Mục C23 có thêm ví dụ về trí nhớ. Hai ngành ở đây theo yêu cầu Day 07 là truy xuất và an toàn sản phẩm.

## Mốc PostgreSQL · Đã chuyển dev local

- Python 3.12.16, Windows, PostgreSQL 17.12 qua Docker Desktop trên loopback, psycopg 3.3.10. Đã diễn tập nhập lặp và restore ra DB riêng trước khi chuyển. [Quy trình, inventory và EXPLAIN](day07-postgres.md).
- Không có cấu hình DB Web ghi đè hoặc API, worker cũ chạy lúc đóng băng. Nguồn mặc định trên checkout cũ có 35 bảng. Bảng admin_model_mappings trước đây tạo khi mở màn quản trị chưa có và được đối chiếu rỗng. Không có job đang chạy hoặc UNKNOWN. Đã giữ snapshot WAL nhất quán và bản sao kho riêng gồm cả staging ngoài Git. Không gửi được thông báo ngắt ghi cho Neon vì thiếu CLI.
- Đích lexora_dev trống trước migration. Dry-run, import và verify bằng kho đang dùng cho ba manifest giống hệt nhau. **36 bảng nghiệp vụ, 558 dòng, 3/3 PDF đúng SHA-256**, không lệch checksum hay FK. Có 5 user, 5 grant, 107 session, 6 release và 6 bút toán. Một owner/kỳ đã qua verify_ledger_invariants, 2 operation settled, 900 token đã chốt, 0 giữ, 0 trợ giá. Tổng không đổi sau smoke. So sánh 558 dòng là tại thời điểm chuyển, trước các ghi mới.
- Đã kiểm đọc PDF và ledger trước khi mở ghi, sau đó kiểm ghi tài khoản thử rồi rollback. API local cổng 8000, ingestion và translation chạy riêng với cùng dev.ps1, mock và ngân sách online 0. Phiên đăng nhập tài khoản mẫu qua HTTP được xác nhận trên PostgreSQL, hai PDF của tài khoản khớp hash, đọc usage và đăng xuất thành công. Cả hai heartbeat còn hiệu lực. Không có orphan hoặc staging cũ trong kiểm kê khởi động.
- **Đã phát sinh ghi mới** gồm session, audit và heartbeat. Không khởi động backend SQLite cũ cùng lúc hoặc trỏ lại SQLite trực tiếp. Xem phương án phục hồi PostgreSQL trong runbook. Không seed đích đã nhập.

## Mốc Reader · Backend đạt kiểm thử, UI chờ Neon

[Contract và JSON từ fixture](day07-reader-contract.md) · [Đánh giá VinAI offline](day07-language.md) · [Bàn giao chưa gửi](day07-neon-handoff.md).

| Ca | Bằng chứng local |
|---|---|
| PG01–03 | Cài mới, nâng 001 lên 002, chạy đồng thời, phát hiện checksum lỗi. Fixture WAL có grant đã thu hồi, bản dịch hiệu đính, ledger và mapping. Thử ngắt COPY, chạy lại, sửa sai dữ liệu và từ chối đích không trống. |
| PG04 | Khôi phục pg_dump trên DB khác, verify lại. Fixture SQLite đọc lại được bản sửa và ledger. Không diễn tập chuyển ngược dữ liệu sau ghi mới. |
| PG05 | API và hai worker dùng PostgreSQL. Test ngắt kết nối PostgreSQL của chính fixture, pool cấp connection khác và không sinh SQLite. |
| PG06–08 | Connection độc lập tranh cùng key, số dư cuối, bucket Pro và cap Free. Claim SKIP LOCKED, kiểm lease cũ, crash sau dispatch, UNKNOWN, ACK đến muộn lặp hai lần. Không tự phát lại. |
| PG09 | Auth, phiên, Staff, Admin, mapping, release stable/beta, FinOps, Monitoring, MLOps và quản lý alias khóa. Tổng SUM(bigint) được chuyển thành số nguyên tại API. |
| CT01 | R1–R4 và cặp mới qua VinAI offline, có và không có thuật ngữ. Hai nghĩa đúng với thuật ngữ, một số câu còn thô. R5 trả general kèm GLOSSARY_UNAVAILABLE. R6 qua mock và kiểm hình học. |
| CT02–03 | Upload chỉ đọc, tự dịch, dự toán, khóa trùng, đổi ngữ cảnh, đổi hash, page, selection, full_document, bản sửa, lịch sử theo job. Không tái dùng mock cho Luna. |
| CT04–05 | Cảnh báo đổi số, đảo đơn vị, mất dấu, phủ định và công thức. 12.5 thành 12,5 được chấp nhận. Transport Luna giả lập thử ID đảo thứ tự, thiếu, thừa, trùng, sai và khóa tắt. Chưa gọi Luna trả phí. |
| SRC01–02 | 27/27 câu ở 23 đoạn và 2 trang đúng vùng, 0 fallback, 0 nhầm trên fixture đủ hình học. Đối chiếu bốn cạnh trong 0,01 pt ở zoom 0,5 / 1 / 2,5. Kiểm riêng crop, xoay 90°, tọa độ lỗi, scan và sửa nội dung. |
| SEC01 | Kiểm user khác, Staff, phiên hết hạn, đổi quyền hoặc vô hiệu hóa giữa các batch. |
| E2E01 | TCP Uvicorn, phiên dev_idp và hai CLI worker độc lập. 2 batch mock, 1 operation, 1 lần settle_plan. Sau restart API, JSON và số dư không đổi. Dữ liệu cũ trên DB dev không có job dịch, nên đường đọc sau import được kiểm trên fixture riêng. |
| UI01 | PENDING. Không có agy trên PATH hoặc trong các thư mục cài đặt đã kiểm. Chỉ có helper desktop. Chưa gửi, chưa nhận ACK, chưa có bằng chứng nhấp, cuộn, zoom hay mobile từ Neon. |

## Kiểm thử và giới hạn

Baseline SQLite chạy trên bản trích Git riêng và bổ sung các test cần tệp tĩnh từ checkout ban đầu với DB tạm. 466 đạt, 2 bỏ qua. Không dùng lần chạy chồng lên lúc thay backend để so sánh, khi đó 14 test subprocess nạp hai phiên bản khác nhau. Bản trích ban đầu thiếu trang tĩnh cho một test đọc contract, ca đó được chạy lại từ checkout đầy đủ.

Kết quả PostgreSQL **515 đạt, 0 lỗi, 2 bỏ qua** trong 213,06 giây. Windows thiếu quyền tạo symlink cho hai ca Day 03 và 04. Có một cảnh báo deprecation của Starlette TestClient. Đã sửa cảnh báo phủ định giả do nhãn mock chứa “chưa” và chạy lại 48 ca dịch/HTTP. Sau khi bổ sung barrier, chạy lại nhóm 69 ca ledger, PostgreSQL, Reader và HTTP, đều đạt. Các nhóm chạy lại không cộng vào tổng. Không chạy test trình duyệt. Đã thêm CI backend PostgreSQL và bước cấp DB riêng cho Python Windows. Chưa chạy CI từ xa, không push.

Từ worktree backend trong PowerShell, với DB test dùng riêng có tên kết thúc bằng _test, chạy như sau.

```powershell
. "$env:LOCALAPPDATA\LexoraDay07\test.ps1"
$py = (Resolve-Path ..\SongNgu-Notebook\.runtime\Scripts\python.exe).Path
$lint = (Resolve-Path ..\SongNgu-Notebook\.venv\Scripts\python.exe).Path
$tests = @(Get-ChildItem tests/test_day0*.py | Where-Object Name -NotMatch 'e2e' | ForEach-Object FullName)
& $py -m pytest -q -rs --tb=short @tests tests/test_releases_unit.py tests/test_web_auth_rbac.py tests/test_releases_u02.py
& $lint -m ruff check lexora_web
& $lint -m ruff check --select E9,F63,F7,F82 lexora_web @tests
& $lint -m mypy
& $lint -m mypy --python-executable $py lexora_web/database.py lexora_web/migrations lexora_web/postgres.py lexora_web/config.py lexora_web/translation/quality.py lexora_web/translation/sentences.py lexora_web/translation/profiles.py lexora_web/ingestion/extraction.py
uv pip check --python $py
git diff --check origin/main HEAD
git diff --name-only origin/main HEAD
git status --short --branch
```

Ruff đạt, mypy đạt 7 file cấu hình repo và 9 file kiểm thêm, uv kiểm 54 package tương thích. Chỉ thay Python backend, test Python không dùng browser, fixture SQL, hạ tầng PostgreSQL, CI backend và tài liệu. Không sửa frontend, mã Desktop hoặc lockfile client.

## Đo thời gian

[Script đo](../scripts/day07_benchmark.py) dùng tài khoản mẫu trong DB tạm đã migrate, LEXORA_ENV=test và mock. Chạy cùng script trên baseline SQLite và PostgreSQL với kho mới, không tính thời gian kết nối ban đầu. Mỗi bên tạo 50 thao tác QA đã release và 3 tài liệu có 3 trang, 30 block mỗi tệp. Đo median bằng perf_counter, mỗi lượt đọc lấy 50 mục lịch sử hoặc toàn bộ bản dịch.

| Thao tác | Số mẫu mỗi bản | SQLite PR #9 (ms) | PostgreSQL Day 07 (ms) |
|---|---:|---:|---:|
| Lịch sử | 20 | 2,09 | 8,39 |
| Đọc 30 block | 20 | 4,68 | 15,44 |
| Worker dịch mock sau ingestion | 3 | 80,17 | 123,18 |

Day 07 chậm hơn trong phép đo này. Có thêm dữ liệu câu và kết nối TCP tới container, chưa tách chi phí từng phần. Lịch sử vẫn dùng tối đa 3 SELECT ở repository và 5 SELECT qua HTTP. Không suy rộng ra số người dùng đồng thời.
