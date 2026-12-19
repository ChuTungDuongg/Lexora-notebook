# LEXORA-D07-READER · Chưa gửi

Không tìm thấy CLI agy trên PATH, trong hồ sơ người dùng hay bin của Antigravity Desktop. Không có ACK hoặc bằng chứng UI. Xem [contract backend](day07-reader-contract.md) và lệnh tạo fixture.

> Neon, bạn sở hữu độc quyền frontend và browser QA của Lexora Day 07. Chỉ sửa phần giao diện cần thiết cho Upload và Reader, giữ nguyên nhận diện, bố cục, điều hướng, dark mode và chức năng hiện có. Đừng chạm backend, DB, schema, dữ liệu hoặc khởi động lại backend do Codex quản lý.
>
> Tận dụng Reader hiện tại. Cho phép chọn Tổng quát, Truy xuất thông tin, An toàn sản phẩm và nhập ngành khác. Truyền cùng context qua dự toán, xác nhận dịch thủ công và tự dịch khi upload. Hiện rõ trường hợp dùng tổng quát vì chưa có từ điển. Mọi thay đổi lựa chọn chỉ cập nhật dự toán. Chỉ gửi lệnh dịch có phí sau xác nhận. Giữ nhận diện mock, lỗi quota, trạng thái tiến độ, pause/resume/cancel.
>
> Với kết quả mới, bấm từng câu dịch để tới đúng trang, tô đúng vùng của câu nguồn. Phân biệt hai câu trùng chữ. Dùng ID và danh sách tọa độ từ backend. Khi chỉ có vùng đoạn, hiển thị mức đoạn. Giữ Reader hai cột và đồng bộ cuộn hai chiều theo vị trí đọc, tránh vòng lặp hoặc giật khi zoom, resize, đổi trang. Trên mobile giữ pane Gốc/Bản dịch và vị trí khi chuyển qua lại. Không phá tài liệu cũ, trang scan hoặc bản đã hiệu đính.
>
> Kiểm thử trên trình duyệt với fixture của Codex ở desktop 1440 px và 1366 px, mobile 390 px. Chạy lint, typecheck, build và browser regression phù hợp. Trả qua agy trạng thái nhận việc, file thay đổi, kết quả test, bằng chứng trước/sau khi nhấp câu trùng và lỗi API nếu có. Không tự thêm dữ liệu giả để báo đạt.

Backend đã chuyển sang PostgreSQL local. Trong thời gian chuyển không phát hiện API hay worker dev cũ. Không thể thông báo trước qua agy. API chạy tại http://127.0.0.1:8000 trong worktree feat/day07-context-postgres, mock, ngân sách online 0. Chỉ dùng tài khoản QA và PDF tổng hợp. Kiểm tra cả trường hợp thay đổi profile sau khi có bản đã sửa.
