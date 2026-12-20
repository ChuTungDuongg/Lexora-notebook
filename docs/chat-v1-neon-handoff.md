# Tích hợp Chat AI và Reader với Neon

Hai nhánh cục bộ dùng chung mốc `44e385b64c0c4aa1f0e3adaaa05e7ddc927113299c742889cf12781f864d299b`. Codex phụ trách API, worker, migration, đánh giá và tài liệu trong Lexora-26 trên codex/chat-26. Neon phụ trách frontend/web và kiểm thử trình duyệt trong Lexora-26-Neon trên codex/neon-26. Chưa gộp nhánh.

Đã liên lạc qua Antigravity CLI 1.6.1 với model gemini-4-neon-high. Phiên Neon xác nhận `ACK n424y9uyzuk` và nhận LEXORA-CHAT-v1. Đây là model dùng khi phát triển giao diện. Người dùng chat qua API của Lexora.

## Cấu hình phối hợp

- [Hợp đồng](chat-v1-contract.md) và [dữ liệu minh họa](chat-v1-fixture.json). Bản 1.1 bổ sung phản hồi HTTP 202, chờ duyệt từ khóa, tiến độ học và thống kê quản trị.
- Web 127.0.0.1 cổng 3126 chuyển tiếp /api đến 127.0.0.1 cổng 8126. [Cách chạy lại](chat-implementation.md). Đặt LEXORA_DEMO_MCP_FIXTURE=1 khi khởi động API để kiểm thử đủ bước duyệt. Chỉ dùng tài khoản mẫu minh.nguyen@lexora.local và lan.vo@lexora.local.
- Từ Chat AI có thể gửi câu hỏi chung. Từ Reader mở Light của Minh hoặc Market Days của Lan và đặt câu hỏi theo tài liệu. Thử mở rộng, quay lại, mở trích dẫn, lưu thẻ và làm bài tập.
- Bộ nhớ ban đầu tắt. Sau khi bật, item_limit giới hạn 500 ký tự Unicode sau chuẩn hóa NFC cho từng mục. Tổng dung lượng lấy từ limit_chars. Giao diện có cảnh báo ở 80% và khi đầy.

## Bằng chứng do Neon ghi nhận

Các lệnh sau chạy từ thư mục gốc của nhánh giao diện. Dành riêng cổng 3126 cho bài thử và dùng PostgreSQL thử nghiệm. API, worker xử lý ảnh và Docker cần chạy trước.

```powershell
$env:LEXORA_API_ORIGIN = "http://127.0.0.1:8126"
npm.cmd --prefix frontend/web ci
npx.cmd --prefix frontend/web tsc --noEmit -p frontend/web/tsconfig.json
npm.cmd --prefix frontend/web run lint
npm.cmd --prefix frontend/web run build
node frontend/web/chat-browser-qa.mjs
```

TypeScript, ESLint và bản dựng Next.js đều đạt. Lần tắt tra cứu có 20 ca đạt và 1 ca bỏ qua. Lần bật MCP nội bộ có **21 đạt, 0 bỏ qua, 0 lỗi**. Bộ thử Chrome kiểm tra gửi một lần, tải lại, ảnh không kèm chữ, chú thích Unicode, biểu đồ, quy trình, bộ nhớ, từ chối góp ý, duyệt tra cứu, chat tạm, chuyển Reader và Chat AI, trích dẫn, lưu thẻ, bài tập, màn hình hẹp 320/390 px và tách hai tài khoản. Không ghi nhận lỗi trang chưa xử lý.

Các số trên chỉ phản ánh tích hợp cục bộ với model và nguồn tra cứu giả lập. Chưa đánh giá nội dung do Luna sinh, dịch vụ Crossref thật hoặc thiết bị di động vật lý. Xem thêm [kết quả backend và điều kiện nghiệm thu](chat-evaluation.md).

## Kiểm tra sau khi hoàn tất phần bài học

Để chạy các ca tự động, dùng `python -m scripts.chat_ui_qa` trên backend đã cấu hình PostgreSQL `chat_test` cục bộ và Docker. Máy chủ chiếm cổng 8126 thay cho bản demo trong lúc thử. Nó dùng schema tạm riêng và chỉ cho phép mô hình mô phỏng. Sau khi hoàn tất, dừng máy chủ thử nghiệm và chạy lại `python -m scripts.chat_demo` để trở về dữ liệu demo. Frontend dùng cùng cổng 3126 và địa chỉ API như trên.

```powershell
node frontend/web/chat-browser-qa.mjs
node frontend/web/chat-browser-qa.mjs --navigation-only
node frontend/web/chat-browser-qa.mjs --lesson-only
node frontend/web/chat-browser-qa.mjs --proposals-only
```

Đã kiểm tra 28 tình huống tích hợp và 11 kiểm tra điều hướng, logo, favicon và màn hình hẹp. Đã thử riêng bốn phần bài học với 25 thao tác cục bộ, ghi nhận 0 yêu cầu tạo lượt bổ sung trước khi gửi. Đã kiểm tra hai trích đoạn sau khi đặt lại, tải lại, bảng thay cho biểu đồ và nút ảnh ở chiều rộng 390 px. Đã chạy phép tính từ đề xuất, sửa từ khóa từ phiên bản 1 sang 2 trước khi duyệt và từ chối góp ý. Phần xác nhận dùng backend thật với đề xuất dựng sẵn, máy chủ MCP cục bộ và dữ liệu thử. Kết quả đánh giá khả năng AI nằm trong báo cáo riêng.
