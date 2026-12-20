# Lexora Chat v1 · Chạy thử cục bộ

Mốc tích hợp là `44e385b` trên origin/main. Backend và kiểm thử ở `codex/chat-26`, giao diện ở `codex/neon-26`. Hai phần chạy chung qua HTTP. Kế hoạch bàn giao đưa cả hai phần vào cùng một PR hướng vào main. Hướng dẫn dưới dùng hai cây làm việc cục bộ. Xem [hợp đồng HTTP](chat-v1-contract.md), [kiểm thử](chat-evaluation.md) và [bàn giao Neon](chat-v1-neon-handoff.md).

## Chạy lại trên máy phát triển

Dùng Python 3.12, PostgreSQL 17 và Docker Linux. Cơ sở dữ liệu dành riêng cho demo có tên chat_test ở cổng 15426. Lệnh dưới áp dụng cho container thử và môi trường Python đã tạo trong thư mục Lexora-26. Đặt LEXORA_DATABASE_URL trong phiên shell trỏ đến cơ sở dữ liệu thử, với địa chỉ 127.0.0.1. Giữ thông tin kết nối ngoài Git.

```powershell
Set-Location C:\Users\ADMIN\Lexora-26
docker start lexora-26-test
$env:LEXORA_ENV = "test"
$env:LEXORA_PRIVATE_STORAGE_DIR = "$PWD\tmp\chat-demo"
$env:LEXORA_CHAT_SANDBOX = "1"
$env:LEXORA_DEMO_MCP_FIXTURE = "1"
$env:PYTHONUTF8 = "1"
docker build -t lexora-chat-job:1 backend/chat/isolated
.\.venv\Scripts\python.exe -m backend.chat.worker --self-test
.\.venv\Scripts\python.exe -m scripts.chat_demo
```

Nếu dựng môi trường mới, cài requirements-web.txt, pytest, httpx, mypy và ruff. Demo tự nâng schema thử, nạp tài khoản mẫu và khởi động các worker. Chỉ phục vụ API tại 127.0.0.1:8126. Chỉ định nguồn API trước khi khởi động hoặc build Web.

```powershell
Set-Location C:\Users\ADMIN\Lexora-26-Neon
$env:LEXORA_API_ORIGIN = "http://127.0.0.1:8126"
npm.cmd --prefix frontend/web run dev -- --hostname 127.0.0.1 --port 3126
```

Vào [Chat AI](http://127.0.0.1:3126/app/chat). Dùng tài khoản dev Minh Nguyễn hoặc Võ Lan. Đọc thử Market Days trong thư viện của Lan. Khi chạy QA trình duyệt tự động, dành cổng 3126 cho script Neon. Dùng Ctrl+C trong từng cửa sổ để dừng dịch vụ. Container thử có thể dừng bằng `docker stop lexora-26-test`.

## Dữ liệu và ranh giới

- LEXORA_CHAT_ENABLED mặc định tắt. Reader giữ luồng QA cũ khi tắt cờ. Bật chat chỉ gọi một POST tạo lượt. Theo dõi sự kiện thật qua SSE và lấy lại trạng thái qua GET khi cần. Một lượt đang xử lý trên mỗi hội thoại. Khóa ghi thuộc tài khoản, yêu cầu khác nội dung trả 409.
- Revision 006 cho phép duy nhất loại chat không gắn tài liệu. Bút toán, lần gửi và phép đo thuộc sổ hiện có. Lượt thường dùng một lần gọi khi cần mô hình. Luồng nhiều tác nhân ghi các bước riêng theo revision 008. Đặt tên trích từ câu hỏi đã lọc, không phát sinh lần gọi đặt tên. Tác vụ không rõ chi phí giữ token, đợi đối soát và không tự gửi lại. Dọn bản ghi riêng khi xóa chat. Dữ liệu tối thiểu phục vụ tính phí và chống lặp còn lại.
- LangGraph và PostgresSaver lưu mã tham chiếu nội bộ. Lịch sử sản phẩm, nguồn, ảnh và sở thích được đọc riêng. Tắt tracing cho graph. Tác vụ góp ý và tra cứu đợi xác nhận có hạn. Admin chỉ đọc nội dung ticket. Các thống kê tổng hợp nằm ở /api/admin/finops và /api/admin/chat/metrics.
- Chat chung dùng tối đa 16 tin gần đây cùng phạm vi và cùng revision bộ nhớ. Khi đổi phạm vi, loại lịch sử cũ khỏi đầu vào. Hỏi theo tài liệu dùng Retrieval và kiểm lại phiên bản, quyền, vùng và nội dung. Máy chủ trả trích đoạn có nguồn và tính chênh lệch khi xác định được hai số đo cùng đơn vị. Khi không thể kiểm tra lại nguồn, từ chối trả dữ liệu phụ thuộc. Không tự OCR. Với kho lớn, phân biệt số tệp đã chạy tìm kiếm và số tệp thực sự có đoạn đưa vào model.
- Bộ nhớ mặc định tắt, tối đa 20.000 ký tự mỗi người theo LEXORA_CHAT_MEMORY_LIMIT, 500 ký tự mỗi mục. Chuẩn hóa NFC và khóa bản ghi khi sửa. Chat tạm chỉ dành cho phiên đang dùng, hết hạn sau một giờ. Ảnh chưa gắn cũng hết hạn sau một giờ.
- Revision 007 bổ sung hàng đợi PostgreSQL cho tác vụ cô lập. Chỉ tiến trình backend.chat.worker gọi Docker. API không truy cập socket Docker. Container không có mạng, không gắn thư mục, chạy UID 65532, hệ thống tệp chỉ đọc, 1 CPU, RAM 512 MiB, 64 PID, vùng tạm 64 MiB, tối đa 30 giây. Chỉ hỗ trợ hàm định trước. Tệp được kiểm tra bằng Pillow trong container. Không dùng môi trường này để thực thi mã tùy ý.
- LEXORA_CHAT_RESEARCH mặc định off. Chế độ fixture chạy máy chủ MCP cục bộ qua stdio. Chế độ crossref chỉ tra thông tin thư mục theo từ khóa hoặc DOI được duyệt. Không dùng chế độ này để kết luận nội dung toàn văn. Bản demo luôn tắt truy vấn ra ngoài. LEXORA_DEMO_MCP_FIXTURE=1 bật riêng bước xác nhận và trả kết quả mẫu khi thử giao diện. Nếu bỏ biến này, giao diện ẩn tùy chọn tra cứu.
- LEXORA_CHAT_ONLINE_BUDGET_TOKENS và LEXORA_AI_ONLINE_BUDGET_TOKENS đều mặc định 0. Muốn dùng Luna thật phải có cấu hình provider đã xác minh và cả hai trần còn đủ ngân sách. Không đưa API key vào Web hoặc tài liệu. Chưa có dữ liệu giá thì báo chưa xác định.

## Bài học tương tác

Trong Chat AI, chọn Không chọn PDF, giữ Tự động và thử “CI/CD hoạt động thế nào? Cho mình thử khi một bài kiểm thử bị lỗi.” Bản mô phỏng có bài CI/CD soạn sẵn. Thử gây lỗi một bước, chọn tầng kiểm thử, đổi số worker và làm câu đố. Hỏi về phần này đưa lựa chọn vào ô soạn. Chỉ khi gửi câu hỏi, máy chủ mới lấy lại ngữ cảnh từ phiên bản khối đã lưu. Nội dung tương tác là dữ liệu được kiểm tra kiểu. Trình duyệt không chạy HTML do mô hình sinh.

Chat AI toàn màn hình và trợ lý trong Reader dùng chung câu hỏi luyện tập. Với PDF, máy chủ dựng chỗ trống từ câu đã kiểm quyền, đối chiếu bản dịch đúng phiên bản của người dùng nếu có, kiểm từng lựa chọn và gắn nguồn cho đáp án lẫn phương án nhiễu. Không gửi câu trả lời lúc chọn. Với biểu đồ tác vụ, người học có thể đổi số tác vụ, số bộ xử lý, thời gian khởi động và thời gian mỗi tác vụ, rồi xem số đợt, hàng đợi và số việc ở đợt cuối. Khi hỏi tiếp, máy chủ tính lại từ các tham số đã kiểm tra.

Các đề xuất tính toán, từ khóa và bản nháp hết hạn sau 10 phút. Khi chọn đề xuất, máy chủ kiểm tra phiên bản và tham số với tin nhắn gốc trong hội thoại. Gửi góp ý và tra cứu còn cần quyết định duyệt riêng.

## Giới hạn của bản này

Phản hồi chung ở chế độ mô phỏng chỉ xác nhận luồng và trạng thái. Đây chưa phải nghiệm thu năng lực hội thoại của Luna. Ảnh thật được thử riêng trên DEV. Bản mô phỏng không gọi mô hình trả phí. Chưa xác nhận cắt vùng PDF trên máy chủ, đọc URL tùy ý, tìm web, tóm tắt dài hạn, chỉnh sửa rẽ nhánh hay tạo lại có tính phí. Xem riêng [kết quả kỹ thuật](chat-backend-test-report.md) và [chất lượng AI](chat-ai-evaluation.md). Phần học tập gồm trích dẫn, thẻ, bảng trích đoạn và câu điền khuyết. Chưa có đánh giá tương đương metric, đồ thị quan hệ giữa bài báo hay tạo lộ trình học. Không dùng demo cho dữ liệu thật.
