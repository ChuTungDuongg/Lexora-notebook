# Reader Evaluation · Bàn giao quy trình

Đánh giá kỹ thuật cục bộ trên worktree `Lexora-LOCAL-Main`, nền `f8ca175`. Phần sửa Reader có trước đợt này được giữ lại. Đợt này thêm bộ đo, tài liệu thử nghiệm và hợp đồng quan sát. Chưa đủ bằng chứng nghiệm thu chất lượng sản phẩm.

## Trạng thái từng tầng

| Tầng | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Smoke-10 | 1 ca kỹ thuật đạt offline, 9 hành trình ứng viên chưa chạy | R1-A05 chặn thiếu khóa trong cấu hình test và 0 attempt. 4 bản ghi lỗi tổng hợp được chạy qua replay để kiểm bộ đo, cùng nằm trong smoke. |
| Reader-50 | 50 ca và 50 oracle đã khóa, 49 hành trình chưa chạy live | 21 ca nhiều lượt, 49 ca có nhiều năng lực, 6 PDF gồm 5 tài liệu và một phiên bản thay thế. Bốn asset dựng riêng có nhãn `synthetic_replacement`, trạng thái nghiệm thu dữ liệu thực là `BLOCKED_ASSET`. |
| Người dùng | `PENDING_HUMAN`, 0/15 | Có phiếu độc lập. Năm mục dành cho người tham gia tự đặt câu hỏi. |
| DEV 300 | Giữ đóng băng | Cả 10 nhóm và 333 tệp checkpoint kiểm hash trước/sau. Báo cáo chỉ đọc xác nhận dialogue-20 đã chấm 120, đạt đầy đủ 112, lô tiếp theo `batch-024.json`. |
| Heldout | `OWNER_EMBARGO` | Chưa mở. |

## Các lỗi lớp đo đã bắt trong replay

| Case | Dữ liệu kiểm tra | Điểm lỗi được ghi |
| --- | --- | --- |
| R1-T02 | Trả đoạn tiếng Anh đúng nguồn cho người mới hỏi bằng tiếng Việt | Sai ngôn ngữ, chỉ trích đoạn, thiếu giải thích |
| R1-S01 | Trả nhãn hình của một trang cho yêu cầu tóm tắt cả tài liệu | Thiếu ý đại diện các phần |
| R1-P01 | Có một quiz thao tác được khi yêu cầu năm câu | Thiếu bốn câu và thiếu lần thao tác |
| R1-V01 | Bản ghi API có sơ đồ nhưng khung UI trống | Mất kết quả và block tương tác dù API báo hoàn tất |

Replay có lỗi được tạo trước để kiểm bộ đo. Không có điểm chất lượng ứng viên hoặc baseline live tương thích. Các kiểm thử Python còn kiểm tra nhầm hội thoại, nhầm scope, mock hoặc cache giả live, receipt thiếu, bất đồng judge, checkpoint nguyên vẹn, ngân sách và gửi trùng.

Backend offline trên PostgreSQL schema riêng nhận PDF fixture sáu trang, lập chỉ mục và gọi Chat API ở chế độ mô phỏng. API trả block chữ cho ca sơ đồ đang gắn PDF. Guard chặn yêu cầu dịch trả phí. Đã chạy 19 kiểm thử Python, Ruff và kiểm tra cú pháp sáu khối lệnh PowerShell. Đây là kiểm tra đường chạy, chưa phải live Reader E2E.

Neon đã xác nhận worktree `Lexora-26-Neon` và bàn giao runner, bộ chuyển quan sát và fixture. Đã trực tiếp chạy kiểm tra cú pháp Node, 13 unit test và 6 fixture replay tổng hợp trên mã bàn giao. Reader hiện chưa có control flashcard và chuyển phiên bản thủ công. Proxy replay đa ca qua trình duyệt chưa sẵn sàng. Cần thử chọn đáp án, đi đúng nguồn, schema quan sát và nhất quán khi mở lại ở browser thật trên stack tách biệt khi có quyền.

## Ngân sách và checkpoint

- Đợt triển khai này dùng 0 token Luna và 0 lượt Codex Judge. Live Reader chưa chạy vì chưa được cấp trần cho chiến dịch này.
- Trần kế hoạch offline tính trước là 215.000 token cho smoke và 1.253.000 token cho Reader-50, chưa quy đổi tiền vì chưa có đơn giá. Các phép thử thiếu khóa và replay không phát sinh chi phí Luna.
- Manifest DEV trước/sau `4a76359aeb18df1e209896a0dad5bd857b7b231bd0b2cdfa0213834a887038f3`. Digest tài sản DEV `8ce4b2485de687aa0498de8ebd9be196d5eee9de4cdae4877f32dec719c0e5b1`. Digest checkpoint `655c01e71bf15a1300f05a37194e368b6d9b6d11cc3938addfd28fddc6f8982d`. Hai tệp v5 lệch newline trong checkout đã được đối chiếu với hash cũ bằng biến thể CRLF trong bộ nhớ.
- Báo cáo replay ở `%USERPROFILE%/.lexora-eval/reader-v1/reader-144fc25cc8cb424685380c1ee9966d2c/report.json`. Lệnh và điều kiện chạy nằm trong [hướng dẫn Reader](reader-evaluation.md). Chỉ mở rộng sau khi smoke ổn định. Không chạy lại DEV 300 để bù thiếu bằng chứng trải nghiệm.
