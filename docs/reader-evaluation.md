# Đánh giá Reader

## Hợp đồng Browser v1

`eval/reader/v1/inputs.json` là mảng case có `id`, `group`, `asset`, `locale`, `tags`, `setup` và `turns`. Mỗi turn có `query` và `scope`. Scope có `type` và `asset`, thêm `page` và `anchor` khi áp dụng. `setup` ghi điều kiện dịch, phiên bản hoặc preflight. `oracle.json` tách khỏi dữ liệu gửi ứng viên. Chỉ runner và Neon dùng kỳ vọng hành vi để đo. Chỉ gửi query và scope qua giao diện sản phẩm.

Một file observation cho mỗi case. Dùng `schema: reader-observation.v1`, `case_id`, `fingerprint` do plan cấp, `kind` là `offline`, `replay`, `live_api`, hoặc `live_reader`, và `turns`. Thứ tự turn bắt đầu từ 1. Mỗi turn có `index`, `turn_id`, `run_id`, `conversation_id`, `status`, `scope`, `rendered_text`, `blocks`, `actions`, `citations`, `browser_errors` và `evidence`. Block ghi một mục trên mỗi khối thật, gồm `kind` và `count`, hoặc gộp nhiều khối cùng loại với tổng `count`. Mỗi `action` có `name`, `passed`, `expected`, `actual`. Citation có `asset`, `page`, `anchor`, `opened`. Bằng chứng dùng đường dẫn tương đối, không gửi cookie hay HAR. `scope` phản ánh phạm vi gửi thật, ánh xạ từ ID tài liệu test đã biết sang asset. `status` lưu terminal state thật, kể cả lỗi.

Tên thao tác dùng trong oracle gồm `answer_quiz`, `reveal_flashcard`, `inspect_diagram`, `open_citation`, `expand_chat`, `reload`, `return_to_reader`, `switch_version`, `select_passage`. Nếu UI không thực hiện được, ghi kết quả thực tế và `passed:false`. Không thêm thao tác giả cho định dạng chưa hỗ trợ.

Receipt server dùng `reader-receipt.v1` và được thu riêng. Các khóa đối chiếu là `case_id`, `fingerprint`, `turn_id`, `run_id`, `conversation_id`, `scope`, `status`. Receipt mang provenance và attempt/ledger. SSE hay một phần tử DOM chỉ là bằng chứng trình duyệt.

## Chạy trước khi có ngân sách

Chạy từ worktree backend. Dùng Python đã cài phụ thuộc Web của repo. Các lệnh này không gọi Luna hoặc judge.

```powershell
$env:PYTHONUTF8 = '1'
python -m scripts.reader_dev_snapshot
python -m scripts.reader_dev_snapshot --report
python -m scripts.reader_eval verify
python -m scripts.reader_eval offline
python -m scripts.reader_eval budget --cohort smoke
python -m scripts.reader_eval budget --cohort full
python -m scripts.reader_eval budget --cohort full --group teaching
python -m scripts.reader_eval budget --cohort full --case R1-P01
python -m pytest -q tests/test_reader_eval.py
```

Để chạy backend offline thử ingestion và Chat API, dùng PostgreSQL test đang hoạt động. Lấy DSN bên dưới mà không in thông tin đăng nhập. Server chạy ở cổng 8127 với schema Reader riêng. Nhấn Ctrl+C ở cửa sổ đó để dừng.

```powershell
$dbMeta = docker inspect lexora-26-test | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $dbMeta[0].State.Running) { throw 'DB test chưa hoạt động' }
$dbVars = @{}
foreach ($entry in $dbMeta[0].Config.Env) {
    $keyName, $value = $entry -split '=', 2
    $dbVars[$keyName] = $value
}
$u = [uri]::EscapeDataString($dbVars['POSTGRES_USER'])
$p = [uri]::EscapeDataString($dbVars['POSTGRES_PASSWORD'])
$env:LEXORA_READER_TEST_DATABASE_URL = 'postgresql://' + $u + ':' + $p + '@127.0.0.1:15426/chat_test'
$offline = python -m scripts.reader_eval plan --cohort smoke --kind offline | ConvertFrom-Json
python -m scripts.reader_eval_runtime serve --run $offline.run
```

`reader_dev_snapshot --report` tổng hợp checkpoint `dialogue-20` với `--batches 0` qua runner cũ. Giữ nguyên bytes của tệp tiền nhiệm khi thử xác minh CRLF trong bộ nhớ. Nếu về sau chủ dự án yêu cầu tiếp tục judge cũ, lệnh gốc là `python -m scripts.chat_benchmark --judge-revision 6.2 report --dev round6-68c3001e568a4e598541d42284fdc8d0 --batches 36`. Lệnh đó chấm thật bằng quota Codex, phải chạy trong bản harness khớp byte manifest và chỉ xử lý điểm còn thiếu. Lượt này không chạy.

Để kiểm tra replay với fixture do Neon soạn, chạy từ `C:/Users/ADMIN/Lexora-26-Neon/frontend/web`.

```powershell
node --check reader-eval-browser.mjs
node --test reader-eval-observation.test.mjs
node reader-eval-browser.mjs --mode=replay
```

Để đọc một bộ ghi Reader-50 đã được phép dùng, đóng băng plan replay, đưa recording cho Neon và nhập observation về runner. Lệnh không được tạo response mới.

```powershell
$repo = 'C:/Users/ADMIN/Lexora-LOCAL-Main'
$neon = 'C:/Users/ADMIN/Lexora-26-Neon/frontend/web'
Set-Location -LiteralPath $repo
$result = python -m scripts.reader_eval plan --cohort full --case R1-V01 --kind replay | ConvertFrom-Json
$run = $result.run
$dir = Join-Path $env:USERPROFILE ".lexora-eval/reader-v1/$run"
node "$neon/reader-eval-browser.mjs" --mode=replay --case R1-V01 --input "$repo/eval/reader/v1/inputs.json" --oracle "$repo/eval/reader/v1/oracle.json" --plan "$dir/plan.json" --recordings "$dir/recordings.json" --out-dir "$dir/incoming"
python -m scripts.reader_eval ingest --run $run --case R1-V01
python -m scripts.reader_eval resume --run $run
python -m scripts.reader_eval report --run $run
```

`recordings.json` phải chứa đầu ra được phép dùng với đúng case ID. Thiếu recording là thiếu bằng chứng. `report` ghi JSON ra stdout. `resume` trả ca còn thiếu và reservation đang dở. Chỉ xóa reservation qua reconciliation hoặc điều tra thủ công với server ledger, tránh gửi lặp. Tệp đã lưu không chấm đè.

## Live có thể phát sinh chi phí

Hiện chưa có ngân sách được cấp cho chiến dịch Reader. 9 hành trình smoke cần tối đa 12 lượt, trần kế hoạch **215.000 token**. 49 hành trình đầy đủ cần tối đa 70 lượt, trần **1.253.000 token**. Cộng thêm một ca thiếu xác thực không gọi provider ở mỗi tập. Không có OCR, dịch, Vision hoặc xác minh trả phí ngoài lượt đã khóa. Bảng giá Luna chưa được xác nhận. Có thể truyền giá được chủ dự án cung cấp vào `budget --input-per-million` và `--output-per-million`. Chấm tối đa 11 lượt Codex gồm 1 hiệu chuẩn, tối đa 9 lô chính và 1 chấm lặp. Hạn mức này độc lập token Luna.

Chỉ chạy sau khi đồng thời có ngân sách, bản dựng Neon xác định được, các asset được nạp đúng phiên bản và dữ liệu dịch sẵn theo từng ca. `report` vẫn ghi riêng các ca còn thiếu thay vì giảm mẫu số. Các tài liệu thay thế tổng hợp vẫn ở trạng thái `BLOCKED_ASSET` đối với nghiệm thu tài liệu thực. Các ca cần bản dịch thật sẵn có cũng bị chặn cho tới khi có bản dịch test được phép dùng. Không lấy nội dung hoặc tài khoản demo thật để lấp.

1. Neon khởi chạy bản test trên `3127` hướng tới `8127`. Ghi hash bản dựng phía Neon. Lệnh `identify` xác minh mã backend đang import và ghi `reader-runtime.json` dưới khu Reader riêng. Không lấy hash của checklist hoặc hash Git để thay bản dựng frontend.
2. Đặt `LEXORA_READER_TEST_DATABASE_URL` đến PostgreSQL test cục bộ `127.0.0.1:15426/chat_test`. `serve` tạo schema riêng theo ID Reader, giới hạn một worker và nạp Luna từ file server cũ. Nếu thiếu khóa, lệnh dừng. Không thay đổi cổng demo và dữ liệu Reader đang dùng. Nạp bản sao của asset khóa vào tài khoản test, chọn tải lên không dịch. Khi ca cần hai phiên bản, dùng cùng một tài liệu với phiên bản 2 thực tế. Tích hợp alias asset và quy trình nạp bản dịch còn cần xác nhận ở Neon.
3. Với từng ca, `permit` kiểm trần chung và tạo reservation trước. Chạy một ca qua trình duyệt rồi `ingest` và `collect`. Backend đối chiếu câu hỏi đã khóa, scope theo hash tài liệu, run ID, attempts, nguồn và dữ liệu usage. Nếu tiến trình bị ngắt và chưa có bằng chứng đối soát, giữ reservation. Không gửi lại Luna cho ca đã có observation hoặc receipt.

```powershell
# Chỉ chạy khi biến này đến từ quyết định cấp ngân sách của chủ dự án.
if (-not $env:LEXORA_READER_APPROVED_TOKENS -or -not $env:LEXORA_READER_APPROVAL_REF) {
    throw 'Chưa cấp ngân sách Reader live'
}
python -m scripts.reader_eval_runtime identify --frontend-build $env:LEXORA_READER_FRONTEND_SHA256
$result = python -m scripts.reader_eval plan --cohort smoke --kind live_reader --provenance reader-runtime.json --live-approved-tokens $env:LEXORA_READER_APPROVED_TOKENS --authorization $env:LEXORA_READER_APPROVAL_REF | ConvertFrom-Json
$run = $result.run
$dir = Join-Path $env:USERPROFILE ".lexora-eval/reader-v1/$run"
# Chạy serve ở PowerShell riêng và giữ đúng cùng Run ID.
python -m scripts.reader_eval_runtime serve --run $run
```

Sau khi môi trường và asset sẵn sàng, ở terminal backend điều phối từng ca. Ví dụ là một ca trong smoke. Để lập plan 50, thay `--cohort smoke` bằng `--cohort full` và dùng khoản duyệt riêng tương ứng.

```powershell
$case = 'R1-V01'
python -m scripts.reader_eval_runtime catalog --run $run
if ($LASTEXITCODE -ne 0) { throw 'Chưa lập được danh mục PDF' }
python -m scripts.reader_eval permit --run $run --case $case
if ($LASTEXITCODE -ne 0) { throw 'Reader preflight đã chặn' }
node "$neon/reader-eval-browser.mjs" --mode=live --allow-live "--luna-budget=$env:LEXORA_READER_APPROVED_TOKENS" --case $case --input "$repo/eval/reader/v1/inputs.json" --oracle "$repo/eval/reader/v1/oracle.json" --plan "$dir/plan.json" --assets "$dir/assets.json" --out-dir "$dir/incoming" --evidence-dir "$dir/evidence"
if ($LASTEXITCODE -ne 0) { throw 'Giữ reservation để đối soát' }
python -m scripts.reader_eval ingest --run $run --case $case
if ($LASTEXITCODE -ne 0) { throw 'Chưa nạp được quan sát Reader' }
python -m scripts.reader_eval_runtime collect --run $run --case $case
python -m scripts.reader_eval judge --run $run --batches 0
# Hai lệnh dưới dùng quota Codex có sẵn, không gọi Luna. Chỉ chạy khi đủ bằng chứng live.
python -m scripts.reader_eval judge --run $run --batches 1
python -m scripts.reader_eval judge --run $run --repeat --batches 1
python -m scripts.reader_eval report --run $run
```

Ca có tham số âm thiếu khóa dùng recorder kỹ thuật riêng, không được ghi thành lượt live. `--batches 0` chỉ đếm hồ sơ chấm đã lưu, còn số dương có thể bắt đầu hiệu chuẩn và chấm thật. Human Evaluation dùng [phiếu riêng](reader-human-evaluation.md). Điểm Reader, DEV và người dùng không cộng chung.

`report --run $run --baseline $baseline` chỉ so sánh cùng tập ca, dữ liệu và loại bằng chứng. `human.json` có thể lưu cạnh `plan.json` dưới dạng mảng có `id`, `participant_code`, `observation`, `completed`, `helpful`, `clear`, `critical`. H11–H15 cần `participant_question`. Giữ file ngoài Git. Đối chiếu bất đồng người dùng và judge sau khi cả hai đã đánh giá độc lập.
