# Day 08 · Kết quả kiểm tra cục bộ

Nhánh `feat/day08-authorized-retrieval` dựa trên `50c0500fbdf4d9da2066dda75220941cde42c400cae6035fcd1cbe0d960e52a7`. Đo trước Vision ở `03e4e8ca` (003), sau Vision và chuyển thư mục ở `c17046229b87e27ef38b6efc90927765271b7c6ff0dc1453f6b56a4c18ad20f6` (004). Windows, Python 3.12, PostgreSQL 17, DB thử riêng. Không chạy CI từ xa.

## Corpus và đánh giá

[Manifest](../eval/day08/manifest.json) khóa hash hai PDF và tệp nhãn. Light and Color 3 trang, Market Days 1 trang. Đọc cục bộ cả 4 trang, 0 lượt Vision, 0 token online, ledger trước và sau giống nhau. 24 câu gồm 12 trực tiếp, 6 cần ghép nguồn và 6 thiếu dữ liệu. Tất cả 22 vị trí tham chiếu được liên kết với DB và tọa độ. Không có đánh giá độc lập của người gán nhãn thứ hai.

[Điểm theo câu](../eval/day08/report/ranks.md) · [Danh sách kết quả, nhãn thiếu và thời gian](../eval/day08/report/results.json) · [Ví dụ API](../eval/day08/report/examples.json)

| Nhánh | Recall@5 trên 18 câu | MRR@10 trên 18 câu | Đủ nguồn bảng trong top 5 |
|---|---:|---:|---:|
| A nguyên văn | 0,05556 | 0,01111 | 1/6 |
| B mở rộng thuật ngữ | 1 | 0,74074 | 6/6 |
| C bản dịch thật | Chưa đo | Chưa đo | Độ phủ 0/2 PDF |
| D hợp nhất mặc định | 1 | 0,71296 | 6/6 |

Recall là trung bình tỷ lệ nhóm bằng chứng tìm đủ trong 5 hạng đầu mỗi câu. MRR là trung bình nghịch đảo hạng đúng đầu tiên, 0 nếu vắng trong top 10. D đạt 18/18 và 12,83333/18, vượt mốc 0,80 và 0,70. MRR trực tiếp 0,69444, nhóm bảng 0,75. Quang học 0,81481, kinh tế 0,61111. B xếp tốt hơn D trong bộ nhỏ này. Lượt đầu D đạt 0,64815. Đã xử lý số tháng dễ trùng số hình và thứ tự từ lặp, giữ nguyên nhãn. Cần kiểm thêm tập độc lập trước khi chọn trọng số.

Cả 72 danh sách của A/B/D giữ nguyên thứ tự nguồn giữa hai revision. Mở lại qua API 21 + 203 + 203 = 427 lượt, đối chiếu từng version, vị trí và rect. Không thấy rò nguồn trong bộ kiểm quyền. P50/P95 của D là 24,884/69,926 ms cho 24 truy vấn nội bộ khi máy đang chạy kiểm thử. Chưa đo tải máy chủ. D03 đúng hạng 1. T01 có ba nhóm ở hạng 1, 1, 2. Hàng April có 6 vùng, gồm 150 giỏ và 1.500 USD doanh thu.

| Ca thiếu dữ liệu | Hit gần chủ đề trong top 10 | Rủi ro |
|---|---:|---|
| N01 | 5 | Thiếu chi phí để suy ra lợi nhuận tháng 4 |
| N02 | 10 | Suy diễn số giỏ tháng 5 |
| N03 | 6 | Gán chi phí thuê quầy bằng 0 |
| N04 | 10 | Đọc bước sóng tuyệt đối từ hình chỉ so sánh |
| N05 | 10 | Gán chiết suất từ kiến thức ngoài |
| N06 | 2 | Bịa độ phân giải camera |

Sáu ca này nằm ngoài mẫu số. Chưa sinh câu trả lời hoặc chấm khả năng từ chối.

## Kiểm thử và phạm vi

- Xem [cách chạy và sửa dữ liệu cũ](day08-implementation.md) và [suite CI backend](../.github/workflows/backend-postgres.yml). Chạy `python -m pytest -q` với danh sách tệp trong workflow, tách 3 tệp Day 08. 28 ca Day 08 đạt. 493 ca hồi quy backend đạt, 2 ca Day 03 và 04 bỏ qua vì host Windows không cho tạo symlink. Tổng cộng 549 đạt, 0 lỗi và 2 bỏ qua khi tính cả 28 ca Desktop. TestClient có cảnh báo deprecation của Starlette. Quyền gồm cấp đọc notebook, tài liệu, version, thu hồi giữa truy vấn, truy cập chéo tài khoản, bản cũ, restart và mở lại qua TCP. Vision gồm scan tạo từ ảnh PDF, watermark, trang hỗn hợp, xoay, crop, bảng thứ hai, khóa trùng, quota, hủy, hết lease, phản hồi muộn, cách ly cache, duyệt, dịch và giá thử. Chưa đánh giá chất lượng Luna thật hay bảng phức tạp.
- Desktop chạy `python -m pytest -q tests/test_server.py tests/test_desktop_session.py tests/test_distribution.py tests/test_architecture_regressions.py`. Ban đầu 5 ca thiếu tệp VinAI. Đã xác minh SHA-256 và sao chép 3 tệp có sẵn sang thư mục models được Git bỏ qua. Chạy lại đạt 28/28. Chưa đóng gói bản phát hành.
- Ruff kiểm backend và các tệp Day 08, mypy kiểm 20 tệp được chọn. Đổi đường dẫn import, điểm mount Desktop, bộ cài, test và CI theo cấu trúc mới. 96 tệp giao diện được Git xác nhận chuyển nguyên nội dung trong commit đổi tên. Phần giao diện của Neon được đưa vào commit riêng sau khi chuyển thư mục.
- CLI agy 1.6.1 đã xác minh Neon qua ping và nhận phản hồi cho cả hai lượt giao việc. Neon báo typecheck, lint và build đạt. Chrome 19/19 cho Reader, ngữ cảnh, câu lặp, cuộn, tìm kiếm, đổi tài khoản, offline và giao diện 390/1366/1440. Lỗi 403 khi mở nguồn được mô phỏng trong trình duyệt, kiểm thu hồi thật ở backend. Chrome 13/13 cho Vision, gồm chỉ đọc, xác nhận, bấm đúp, thử lại cùng khóa, cache, quota, FinOps và màn hình 390 px. Kiểm thử trên hai server demo mock, trước khi bỏ liên kết tạm từ đường dẫn Web cũ. Chưa build lại từ checkout sạch sau di chuyển.
- Bằng chứng cục bộ do Neon tạo tại `tmp/day08-neon.md`, `tmp/day08-neon-vision.md`, `tmp/day08-qa-results.json`, `tmp/day08-vision-qa-results.json` và `tmp/qa-screenshots/`. Hai server demo đã dừng. Đường dẫn trong báo cáo gốc là vị trí Web tại lúc giao việc.
