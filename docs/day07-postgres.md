# PostgreSQL cho Lexora Web

Backend Web dùng PostgreSQL 17, Python 3.12, psycopg 3 và pool đồng bộ. SQLite chỉ phục vụ công cụ chuyển dữ liệu và phiên bản Web cũ lúc quay lui. Desktop vẫn dùng kho cục bộ riêng. Các PDF, tệp staging và khóa publication của Web nằm trên cùng một máy. Không đưa chúng vào DB.

## Khởi động trên Windows

Chạy PowerShell từ gốc worktree backend. Dùng Python của môi trường Web, ví dụ sau khi kích hoạt venv. Docker Desktop phải ở chế độ Linux. Trên máy đã cấu hình, nạp tệp môi trường riêng đã bảo vệ của dự án. Không tạo lại mật khẩu của volume đã có. Các lệnh sau dành cho **volume dev mới**. Nhập một mật khẩu ngẫu nhiên từ trình quản lý mật khẩu và giữ lại ngoài Git.

```powershell
python -m pip install -r requirements-web.txt
$env:LEXORA_PG_PORT = '15437'
python -c "import socket; socket.socket().bind(('127.0.0.1',15437))"
if ($LASTEXITCODE) { throw 'Đổi cổng trước khi tiếp tục' }
$pw = Read-Host 'Mật khẩu PostgreSQL dev' -AsSecureString
$env:LEXORA_PG_PASSWORD = [Net.NetworkCredential]::new('', $pw).Password
docker compose -f compose.postgres.yaml up -d --wait
docker compose -f compose.postgres.yaml exec -T postgres pg_isready -U lexora -d lexora_dev
$env:LEXORA_ENV = 'development'
$env:LEXORA_AI_PROVIDER_MODE = 'mock'
$env:LEXORA_AI_ONLINE_BUDGET_TOKENS = '0'
$env:LEXORA_DATABASE_URL = 'postgresql://lexora:' + [uri]::EscapeDataString($env:LEXORA_PG_PASSWORD) + '@127.0.0.1:' + $env:LEXORA_PG_PORT + '/lexora_dev'
$env:LEXORA_PRIVATE_STORAGE_DIR = (Read-Host 'Đường dẫn tuyệt đối tới kho PDF Web')
python -m lexora_web.postgres migrate
```

Compose chỉ mở loopback. Tên volume có hậu tố `_pgdata`. Giữ cùng thư mục hoặc cùng tên project Compose khi khởi động lại. Không đưa biến server vào client, tệp ví dụ, lệnh có giá trị bí mật, log hay ảnh chụp. Tránh in `docker compose config`. Giữ cố định `LEXORA_SESSION_SECRET` bên ngoài Git khi chạy nhiều tiến trình. Tài khoản khởi tạo của Compose chỉ dành cho dev cô lập.

Trên máy đã thiết lập Day 07, lệnh `. "$env:LOCALAPPDATA\LexoraDay07\test.ps1"` nạp môi trường test riêng. File `dev.ps1` cùng thư mục nạp dev. Các file này nằm ngoài Git, dùng DPAPI của chủ tài khoản Windows. Kiểm tra biến kho PDF trong từng process, đặc biệt khi chạy ở worktree khác.

**Cơ sở test mới** dùng role riêng. Chỉ chạy bước tạo trên cluster dev cô lập mới, sau khi khởi động Compose. Sau khi tạo, dùng terminal test riêng.

```powershell
docker compose -f compose.postgres.yaml exec postgres createuser -U lexora --pwprompt lexora_test
docker compose -f compose.postgres.yaml exec -T postgres createdb -U lexora -O lexora_test lexora_test
docker compose -f compose.postgres.yaml exec -T postgres psql -U lexora -d lexora_dev -c 'REVOKE CONNECT ON DATABASE lexora_dev FROM PUBLIC'
$tpw = Read-Host 'Mật khẩu test' -AsSecureString
$env:LEXORA_DATABASE_URL = 'postgresql://lexora_test:' + [uri]::EscapeDataString([Net.NetworkCredential]::new('', $tpw).Password) + '@127.0.0.1:15437/lexora_test'
$env:LEXORA_ENV = 'test'
python -m pytest -q tests/test_day07_postgres.py
```

Pytest tạo schema ngẫu nhiên, truyền search_path cho cả tiến trình con, rồi dọn chính schema đó. Tên DB phải kết thúc bằng `_test`. Chỉ dùng `python -m lexora_web.postgres seed` với dev/test mới cần mẫu và đã migrate. Lệnh tạo tài khoản, quyền, bản phát hành, thư viện mẫu và PDF. Không seed sau import.

## Từ SQLite sang PostgreSQL

Đường mặc định trên checkout **cũ** là `tmp/lexora-web.sqlite3`, kho là `tmp/private_storage`. Xác định override cũ `LEXORA_DB_PATH` và `LEXORA_PRIVATE_STORAGE_DIR` trước. Không khởi động phiên bản cũ ở worktree trống để tìm nguồn. Chọn thư mục backup mới, riêng tư trên ổ đã bảo vệ, ngoài Git. Lặp quy trình trước trên đích thử sạch. Giữ độc lập dữ liệu dev với test.

1. Báo cửa sổ ngắt ghi. Chặn yêu cầu ghi mới, đợi các job có thể hoàn tất, dừng API, cả hai worker và mọi writer của riêng stack này. Chờ quá ba chu kỳ heartbeat. Không phát lại dispatch chưa rõ kết quả và không tự giải phóng UNKNOWN.
2. Sao lưu kho PDF kèm staging trong lúc ngừng ghi. Tạo snapshot bằng SQLite backup API có xét WAL. Nếu thử nghiệm trong khi nguồn đang chạy, phải đối chiếu lại snapshot cuối sau khi dừng ghi.
3. Nạp cấu hình PostgreSQL đích. Chạy từng lệnh và dừng ngay khi exit code khác 0. Lệnh import yêu cầu schema ở head và đích trống hoặc trùng chính manifest đã commit.

```powershell
$src = (Resolve-Path (Read-Host 'SQLite Web nguồn')).Path
$root = (Resolve-Path (Read-Host 'Kho Web nguồn')).Path
$safe = New-Item -ItemType Directory -Path (Read-Host 'Thư mục backup mới ngoài Git')
$frozen = Join-Path $safe.FullName 'web.sqlite3'
$files = Join-Path $safe.FullName 'private_storage'
Copy-Item -LiteralPath $root -Destination $files -Recurse
python -m lexora_web.postgres --help
python -m lexora_web.postgres dry-run --source $src --storage $files --snapshot $frozen
if ($LASTEXITCODE) { throw 'Snapshot chưa hợp lệ' }
python -m lexora_web.postgres migrate
if ($LASTEXITCODE) { throw 'Migration lỗi' }
python -m lexora_web.postgres import --source $frozen --storage $files
if ($LASTEXITCODE) { throw 'Import lỗi' }
python -m lexora_web.postgres verify --source $frozen --storage $env:LEXORA_PRIVATE_STORAGE_DIR
if ($LASTEXITCODE) { throw 'Không chuyển cấu hình khi verify lỗi' }
```

Công cụ đọc nguồn chỉ đọc, kiểm integrity, FK, owner, version, trạng thái, hash và kích thước từng PDF. Mỗi bảng có số dòng và SHA-256 của các hàng JSON UTF-8 theo khóa duy nhất, hoặc theo rowid cũ với bảng có thứ tự tạo. Đích dùng COPY theo phụ thuộc, lô 256 hàng. Sequence tự cấp khi COPY theo thứ tự cũ. Khoảng trống sau rollback là hợp lệ. Toàn bộ import và manifest nằm trong một transaction dưới khóa migration và khóa bảng. Khi bị ngắt, chạy lại từ đầu. Khi đã commit, chạy lại chỉ xác minh. So sánh tổng theo bucket `total` và so sánh từng bucket theo user/kỳ với ledger, tránh cộng lặp bucket con. Không import khi có heartbeat còn hiệu lực. Giữ timestamp của heartbeat cũ, hạn quyền, thời điểm thu hồi, phiên và mã đã dùng hoặc hết hạn. Chúng tiếp tục chịu kiểm tra thời hạn. Không làm mới quyền hay phát lệnh AI.

4. Đặt cùng cấu hình server và kho đang hoạt động cho API và hai worker. Chạy smoke chỉ đọc trước, sau đó kiểm tra ghi bằng tài khoản thử riêng. Kiểm tra heartbeat và đọc lại bản dịch sau restart. Từ lúc API ghi session, audit hoặc worker ghi heartbeat, đã có dữ liệu mới. Không chạy writer cũ cùng lúc.

```powershell
# Ba terminal riêng nạp cùng cấu hình dev
python -m uvicorn lexora_web.app:create_web_app --factory --host 127.0.0.1 --port 8000 --no-access-log
python -m lexora_web.ingestion.worker
python -m lexora_web.translation.worker
```

Trên máy Day 07, chạy từ worktree backend và dùng một terminal riêng cho mỗi lệnh dịch vụ. Tệp dev.ps1 đã trỏ tới kho PDF của checkout cũ và khóa phiên lưu bằng DPAPI. Dùng lại container hiện có nếu đã tắt. Không chạy API hoặc worker từ checkout cũ. Không chạy seed sau cutover.

```powershell
. "$env:LOCALAPPDATA\LexoraDay07\dev.ps1"
$python = (Resolve-Path ..\SongNgu-Notebook\.runtime\Scripts\python.exe).Path
docker compose -f compose.postgres.yaml up -d --wait
& $python -m uvicorn lexora_web.app:app --host 127.0.0.1 --port 8000 --no-access-log
# Terminal 2 và 3 nạp lại dev.ps1 và $python
& $python -m lexora_web.ingestion.worker --poll-interval 1
& $python -m lexora_web.translation.worker --poll-interval 1
```

Khi đặt proxy, bỏ query string ở access log vì tham số context có thể chứa nhãn tự do. Nếu máy đã có tiến trình chạy thì chỉ kiểm tra GET /api/health và heartbeat. Chế độ local dùng mock với ngân sách online bằng 0.

## Đối chiếu schema và vận hành

DDL chi tiết gồm cột, CHECK trạng thái, khóa, quan hệ xóa và chỉ mục trong [SQLite Day 06](../tests/fixtures/day06.sqlite.sql), [001](../lexora_web/migrations/001_day06.sql) và [002](../lexora_web/migrations/002_reader.sql). Không có view hay trigger nghiệp vụ ở nguồn. Revision 001 có 36 bảng và 23 chỉ mục tường minh. Bảng admin_model_mappings có thể vắng trên nguồn chưa mở màn quản trị. Các bảng khác phải đủ. Cột TEXT giữ nguyên cả ID, giá trị JSON, dấu tiếng Việt và fingerprint. INTEGER thành BIGINT kể cả cờ 0/1, số byte, token và epoch giây. REAL thành DOUBLE PRECISION. Giữ kỳ thanh toán YYYY-MM UTC. Không đổi chuỗi ISO của release. Không có chính sách xóa mới.

| Nguồn và đích cùng tên | Xử lý bổ sung ở 002 |
|---|---|
| users, staff_grants, auth_transactions, dev_idp_codes, sessions, audit_logs, desktop_releases | Thứ tự bền vững cho audit, chỉ mục từ chối và session |
| notebooks, documents, document_versions, document_processing_progress, citations, resource_access_grants | Giữ khóa owner ghép và đường dẫn logic đến PDF |
| upload_operations, notebook_content_dedup, ingestion_jobs, document_pages, document_blocks, upload_usage | Thứ tự claim, sentences_json trên block, usage tồn tại sau khi xóa tài liệu |
| user_plan_states, token_buckets, ai_operations, ai_attempts, ai_usage_events, token_ledger_entries, free_translation_subsidies, subsidy_budget_caps | Chỉ mục FinOps theo kỳ, trạng thái và model |
| translation_jobs, translation_batches, translated_blocks, translation_request_keys | created_seq, profile_json, sentences_json, trigger điền version và hai FK ghép ngăn ghép chéo |
| worker_heartbeats, storage_reconciliation, provider_key_controls, mlops_evaluation_runs, admin_model_mappings | Giữ trạng thái, không chạy lại seed |
| Chỉ ở PostgreSQL | schema_revisions có SHA-256 từng revision, sqlite_imports lưu manifest |

Migration khóa advisory theo schema, chạy tuần tự trong một transaction. API và worker kiểm revision và checksum khi khởi động. Không tự migrate hoặc tự tạo SQLite. Pool mỗi process 0–8 kết nối, chờ pool 5 giây, connect 4 giây, lock 5 giây, statement 30 giây, idle trong transaction 60 giây. Một API và hai worker dùng tối đa 24, cộng 1 cho migration, 1 cho đối soát, 8 cho smoke và 10 dự phòng là 44 trên 100 kết nối đã đo. Khi nhân process cần tính lại. Log chậm chỉ có loại SQL và thời gian từ 500 ms, chờ pool từ 100 ms hoặc giữ kết nối từ 1 giây. Không dùng ID hay nội dung làm nhãn.

## Khôi phục

Trước khi có ghi mới, dừng toàn bộ tiến trình mới, phục hồi bản backend cũ với SQLite và kho đã đóng băng, kiểm file và ledger rồi mới mở ghi. Sau khi phát sinh ghi mới, dừng ghi và bảo toàn PostgreSQL cùng bản sao kho tại cùng thời điểm. Khôi phục vào đích sạch hoặc sửa tiến. Không chuyển lại SQLite cũ. Đặt tên DB khôi phục mới và khóa quyền truy cập. Dưới đây là ví dụ một lần trên Compose dev. Dùng thư mục backup riêng và kiểm exit code sau từng lệnh.

```powershell
docker compose -f compose.postgres.yaml exec -T postgres sh -ec 'umask 077 && pg_dump -U lexora -Fc -d lexora_dev -f /tmp/web-backup.dump'
docker compose -f compose.postgres.yaml cp postgres:/tmp/web-backup.dump "$safe/web-backup.dump"
docker compose -f compose.postgres.yaml exec -T postgres createdb -U lexora lexora_restore_check
docker compose -f compose.postgres.yaml exec -T postgres psql -U lexora -d lexora_restore_check -c 'REVOKE CONNECT ON DATABASE lexora_restore_check FROM PUBLIC'
docker compose -f compose.postgres.yaml exec -T postgres pg_restore -e --single-transaction -U lexora -d lexora_restore_check /tmp/web-backup.dump
```

Xác minh restore bằng snapshot nếu chưa có ghi mới. Nếu đã có ghi mới, đối chiếu với dữ liệu PostgreSQL tại thời điểm backup, kiểm ledger, PDF và smoke trước khi chuyển cấu hình. Không xóa volume hay nguồn gốc.

## Bằng chứng diễn tập cục bộ

- PostgreSQL 17.12 Docker Desktop, Python 3.12.16, psycopg 3.3.10. Nguồn 606.208 byte, 35 bảng và 1 bảng mapping chưa tạo. Hai lần import, verify độc lập, rồi pg_dump định dạng custom và pg_restore một transaction sang DB thử riêng đều khớp 558 dòng, 3 PDF, 2 operation settled, held 0, settled 900, subsidy 0. Nguồn không có job dịch. Bản chỉnh sửa, job dịch, lỗi giữa import, sai checksum và đọc lại snapshot cũ được kiểm bằng fixture SQLite riêng trong tests/test_day07_postgres.py.
- EXPLAIN ANALYZE với TIMING OFF, 1 lần mỗi truy vấn mẫu, 10.000 dòng mỗi bảng ai_operations, translation_jobs, ingestion_jobs, 101 job queued mỗi hàng đợi. Lịch sử 50 mục một owner/kỳ dùng idx_ai_ops_owner_history (0,039 ms), job mới nhất theo version dùng idx_translation_history (0,016 ms), claim với SKIP LOCKED theo thời điểm và created_seq dùng idx_translation_claim (0,071 ms) và idx_ingestion_claim (0,030 ms). Đây là thời gian thực thi phía DB trên dữ liệu tổng hợp, không phải số đo tải hay độ trễ HTTP.
