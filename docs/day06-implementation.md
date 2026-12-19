# Day 06 — Dịch PDF bền vững và vận hành

Baseline: `origin/main` / PR #7, commit `2ccc36202c5deb91a476fee7fcc9aa7063eaca33c53edb40b8551995cc2c396c`.
Nhánh local: `feat/day06-pdf-translation-admin-ops`. Không push, merge, PR hoặc deploy.
Đã đọc đặc tả Day 06, hướng dẫn repository/Next cục bộ, tài liệu Day 04–05 và hai PDF sprint/VSF (23–24/12, U03, F12, F16, C7, C9, C11).

Codex chính sở hữu dịch, ledger, worker, tích hợp, U03 và nghiệm thu. Tối đa hai agent phụ cùng lúc: giao diện và API vận hành/review độc lập; không có agent lồng nhau. Dùng model kế thừa phiên hiện tại, không tự chọn alias `gpt-6.1-sol`. Giao diện áp dụng UI UX Pro Max và ví dụ shadcn MCP; menu profile dùng Radix DropdownMenu.

## Hành vi sản phẩm

- Upload mặc định **Chỉ lưu để đọc**. Chọn **Tự động dịch sau khi tải lên**, xem model/ngôn ngữ/phạm vi/dự toán và xác nhận. Tùy chọn nhớ lựa chọn theo tài khoản chỉ được lưu khi chủ động bật; xác nhận gửi vẫn rõ ràng. Upload-only không gọi AI.
- Ý định dịch, reservation và upload cùng giao dịch SQLite. Fingerprint `v2` gồm mode và cấu hình; khóa cũ upload-only còn tương thích. Cùng khóa đổi mode trả 409. Khóa mới yêu cầu dịch dùng lại PDF/version/lượt tải cũ.
- Sau extraction, worker độc lập lấy intent bền vững. Đóng tab không ngắt job. Checkpoint batch và kết quả block, usage, tiến độ cùng transaction; mạng nằm ngoài transaction. Lease token/generation chặn worker cũ. Sau crash ở dispatch, chuyển UNKNOWN, không tự gửi lại; đối soát qua `TranslationWorker.reconcile_batch` phía server tin cậy.
- Một `ai_operation` cho yêu cầu logic, `ai_attempts` cho batch; chỉ chốt ledger một lần. Giữ quyền hỗ trợ Free một lần, giới hạn ngân sách trước tiếp nhận, lưu usage provider độc lập và chênh lệch vượt dự toán. Không sinh nợ vào kỳ sau. Hủy từ lịch sử AI cũ đi qua control job để không trả reservation trước khi worker kết thúc.
- Lưu block ID, version, trang, bbox, ngôn ngữ, model, context, prompt version và cấu hình provider. Hai đoạn trùng chữ vẫn là hai ID. Kiểm thiếu/thừa/trùng ID; không xuất bản kết quả sai. Không ghi đè block đã hiệu đính. Dịch trang rồi toàn bộ chỉ gửi các block còn thiếu theo đúng cấu hình; không dùng mock làm bản dịch Luna.
- Reader hai cột, mobile Gốc/Bản dịch; nhấp đoạn dịch chuyển trang và tô bbox. Tiến độ hiển thị cả trong thư viện. Mở lại bản lưu không tự POST hay tính phí. Có tạm dừng/tiếp tục/hủy, lỗi credential/quota và trạng thái scan cần OCR.

## Giao diện sau phản hồi của chủ sản phẩm

User header chỉ còn logo Lexora về thư viện, theme, VI/EN và profile. **Tài khoản & hạn mức** nằm trong profile; **Lexora Desktop** ở landing `/#desktop`. Bỏ tab Thư viện đứng riêng, bỏ nhãn Notebook thừa và chuyển bộ chọn notebook xuống toolbar nội dung. Thêm PDF là hành động chính; tạo notebook là thao tác phụ; bảng thông tin mặc định đóng. Font giao diện workspace dùng hệ font hỗ trợ tiếng Việt, không đổi nhận diện xanh lá. Reader gom công cụ PDF vào một hàng/menu, ẩn mã kỹ thuật trong phần Chi tiết, nội dung dịch trình bày như đoạn đọc. VI/EN đổi nhãn thực tế và được giữ sau reload.

Admin sidebar cây có nhóm mở/thu, lưu trạng thái theo user, deep link `?view=...`, Back/refresh, bàn phím và drawer mobile. Nút thu gọn cùng hàng logo. Mỗi view tải dữ liệu riêng; lỗi view không kéo sập shell. Staff giữ shell cũ.

| Màn | Đường dẫn | Dữ liệu |
|---|---|---|
| FinOps | `/admin?view=finops` | Ledger total, usage delta chống trùng, model/gói/kỳ, mock/thật riêng; chưa có rate card nên không tạo hóa đơn |
| Monitoring | `/admin?view=monitoring` | Job/Gateway, tuổi hàng đợi, UNKNOWN, audit allow/deny, phiên hiện hoạt; heartbeat chưa biết được ghi rõ |
| MLOps | `/admin?view=mlops` | Metadata/prompt, fixture có version/input/expected, lịch sử chạy mô phỏng; không tự đặt điểm chất lượng |
| API Keys | `/admin?view=provider-keys` | Tham chiếu alias được cấp sẵn, xác nhận/CSRF/audit, không đưa secret vào API/DB/browser |

## Provider và điều kiện dịch thật

`backend/translation/provider.py` tái sử dụng parser ID nghiêm ngặt của `songngu.translation.openai_luna`; engine PDF dùng adapter Desktop hiện có. Prompt `lexora-general-v1` tổng quát; lĩnh vực chưa hỗ trợ dùng tổng quát. Không áp y khoa cho mọi tệp, không lấy khóa Desktop, không retry lồng nhau, không tự đổi model.

Mặc định `LEXORA_AI_PROVIDER_MODE=mock`, nhãn mô phỏng rõ ở kết quả/FinOps. Adapter Luna dùng Responses API, `store=false`, ID batch ổn định, usage input/output/total thật; HTTP/timeout mơ hồ thành UNKNOWN. Chưa có credential/model access/ngân sách được cấp phép nên **chưa kiểm chứng Luna thật**. Transport fixture không được tính là bản dịch thật.

Để triển khai server được cấp phép, cấu hình trong secret environment của **API và worker**, không nhập secret vào UI:

```text
LEXORA_AI_PROVIDER_MODE=luna
LEXORA_AI_LUNA_MODEL_ID=<mã Luna đã kiểm chứng quyền và hợp đồng Responses>
LEXORA_AI_LUNA_MODEL_VERIFIED=true
LEXORA_AI_ONLINE_BUDGET_TOKENS=<trần token server được chủ sản phẩm cấp phép>
LEXORA_SERVER_LUNA_API_KEY=<secret server cho luna-primary>
LEXORA_SERVER_LUNA_API_KEY_NEXT=<secret đã cấp cho luna-secondary nếu có>
```

Chỉ hai alias cố định được phép chọn. Admin có thể bật/tắt/chọn alias đã cấu hình; thay giá trị khóa ở server rồi khởi động lại worker. Không có secret store nên chưa hỗ trợ xoay tự động. Tắt chặn lần gửi mới; đối soát đang chạy không cần secret. Không tự gọi kiểm tra có phí. Demo/Free không mở Terra/Sol.

VinAI offline đã kiểm chứng riêng tại máy: hai nghĩa recall (nhớ lại/thu hồi), phủ định và `5 mg`, `12.5 mm`; bằng chứng `output/day06/offline-smoke.json`. Không thay thế ngầm provider Luna, không ghi usage online.

## Chạy local

Dùng cùng các biến DB/private storage/provider cho API và cả hai worker:

```powershell
$env:LEXORA_DB_PATH = "$PWD\tmp\day06-local\lexora.db"
$env:LEXORA_PRIVATE_STORAGE_DIR = "$PWD\tmp\day06-local\private"
$env:LEXORA_AI_PROVIDER_MODE = 'mock'
# Terminal API
.\.runtime\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
# Terminal extraction
.\.runtime\Scripts\python.exe -m backend.ingestion.worker --poll-interval 0.5
# Terminal translation
.\.runtime\Scripts\python.exe -m backend.translation.worker --poll-interval 0.5
# Terminal frontend
Set-Location frontend\web
npm.cmd run dev
```

`--once` drain hàng đợi; worker dịch có `--max-batches 1` để dừng tại checkpoint khi kiểm khôi phục. Các biến môi trường cần được đặt lại ở từng terminal mới.

## U03 và CI

Desktop thật (`songngu/server.py`, `frontend/desktop/`) có Giới thiệu/cập nhật; version từ `songngu/build_metadata.py`, đối chiếu installer 1.2.0, kênh stable, OS/arch thực tế. Chỉ gọi `/v1/releases/latest` khi bấm Kiểm tra. Notes là text, không HTML; cùng bản/thấp hơn/sai kênh/offline không mời cài. Client kiểm lại HTTPS exact host allowlist trước mở link. Không tải/chạy installer, không chặn startup. Đã test source runtime Windows; **chưa test gói U05**.

Run CI mới nhất kiểm tra là #50496544190: Windows thành công, frontend checkout lỗi trước lint/build vì SHA-256 64 ký tự. Đã thêm `GIT_DEFAULT_HASH=sha256`, checkout ref và kiểm revision cho Ubuntu frontend như job Windows. Chưa rerun GitHub vì không push.

Phạm vi auto-translate toàn tệp, bốn màn vận hành và chỉnh lại User theo phản hồi vượt lịch tham chiếu 3 giờ. Việc 24/12 còn lại: smoke Luna khi được cấp quyền/budget, đánh giá dịch thật đa ngành có người duyệt, kiểm đồng bộ cuộn hai chiều đến từng block, OCR thực sự và đóng gói U05 theo lịch. Quá dài một block hiện báo lỗi rõ thay vì gửi vượt giới hạn. UNKNOWN dùng hook server tin cậy, chưa có đối soát tự động từ provider.
