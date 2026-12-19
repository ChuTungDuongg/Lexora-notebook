# Day 06 — Báo cáo QA

Đối chiếu baseline `2ccc362` sau PR #7. Không thay đổi assertion Free hai PDF 120.000 token, không tự gọi provider trả phí.

## Lỗi tái hiện và sửa

Trước sửa: PDF text ba trang, `auto_translate=true`, chạy ingestion xong có **0 ai_operations, 0 provider calls**; cùng khóa đổi sang false vẫn reused. Sau sửa intent/reservation được lưu bền vững cùng upload, mode/configuration thay đổi trả 409.

Review tích hợp phát hiện và sửa: schema response Day 05 chưa nhận các cột provider mới; overrun phải giữ contract Day 05 đồng thời bảo toàn số đo provider; hủy từ API cũ phải đi qua job; generic usage-final không được chốt sớm toàn PDF; cache mock không được dùng thay Luna; source scroll không tự snap khi observer đổi trang. UI sửa menu rối, nút collapse lạc hàng, ngôn ngữ chưa đổi toàn nhãn. Locator được đổi theo điều hướng mới; assertion mẫu quota Day 02 được cập nhật thành ledger thật đã có từ Day 05, không thay assertion tài chính.

## Kết quả đã xác nhận

| Phạm vi | Kết quả |
|---|---|
| Regression toàn bộ Python, không gồm browser riêng | **698 passed, 2 skipped, 0 failed**; 2 skip do quyền symlink Windows |
| Day 06 Playwright | **4 passed**: Admin bốn view/deep link, upload đóng tab/worker/mở lại, Staff, VI/EN + reload |
| Day 02 live browser | **19 passed** trong lượt chạy chung ban đầu; không có lỗi Day 02 |
| Day 03–04 live browser | **18 passed**; ca grant chạy riêng **1 passed** |
| Day 05 live browser | **7 passed**: hai cửa sổ/QA + dịch, reload không POST lại, cách ly/đăng xuất; Free 0 + hỗ trợ 40.000 ở 1440/390/375, light/dark |
| U03 browser trên Desktop source runtime Windows | **1 passed**; chạy riêng do xung đột event loop nếu ghép với session fixture Playwright Day 02 |
| Frontend | lint, typecheck, build thành công; 9 routes |
| Static Python | Ruff phần mới, mypy 7 modules, node check Desktop JS thành công |
| Pre-commit và dependency | cả 5 hook passed; pip check không có dependency hỏng |

Lượt regression đầu có 1 lỗi overrun contract; đã sửa và lượt toàn bộ cuối ở trên xanh. Lượt browser đầu có locator exact-text khoảng đo và xung đột vòng lặp Playwright; đã đổi sang combobox label và chạy Desktop riêng. Day 05 phát hiện thiếu refresh số dư trong browser không báo focus: Reader thêm GET định kỳ 3 giây, không POST; kiểm lại 7 ca đạt. Locator mở assistant/profile và đóng drawer được cập nhật, giữ nguyên assertion token và cách ly. Không tính các lượt lỗi ban đầu là pass.

## Bằng chứng upload ba trang

`output/day06-ui/evidence.json`, DB thử riêng `tmp/day06-final2/lexora.db`:

```text
version_id: ver_1658e49644e0406ea2c6ed6ef50eccfb
operation_id: 6b5b21a8ad20498ba540bf4c1b2b921f
job_id: tr_6add6cd20ce44f1b99801efbdb48f335
checkpoint: 3/3 batches; 6 blocks; 3 provider attempts; completed
reservation: 8.967; usage mock: 1.350; release: 7.617
số dư trước/sau: 198.650 → 197.300
ledger: 1 hold, 1 settle_plan, 1 release
nguồn: MOCK — chưa dịch thật
```

Đóng page trước ingestion, chạy hai CLI worker, mở lại đúng trang/bbox, reload không thêm POST/usage. Upload-only 0 call; mode409; intentional key mới dùng version/lượt cũ. Hai worker subprocess tiếp tục checkpoint; crash sau dispatch vào UNKNOWN, không resend; late usage chống lặp. Hai request tranh số dư cuối chỉ một được nhận. Trang scan được đánh dấu needs_ocr/partial. Thiếu ID không lưu kết quả nhưng usage đã đo vẫn được giữ. Khóa tắt/owner đình chỉ trước batch kế tiếp chặn gửi.

Ảnh tự kiểm tra: `output/day06-ui/` gồm Admin FinOps/Monitoring/MLOps/API Keys, User, Reader tại 1440/1366/390 px, light/dark, Reader EN. Codex chính trực tiếp dùng browser kiểm lại bố cục User, profile, đổi EN và Reader trên production local. U03: `output/day06/desktop-u03.png`. Không có secret trong ảnh/API; kiểm sentinel giả qua bộ test API Keys.

## Phân biệt nguồn dịch và giới hạn

- **Dịch thật đã kiểm chứng:** VinAI offline có model local hợp lệ, ba câu tổng hợp; nhớ lại/thu hồi và số/đơn vị/phủ định đúng trong phép thử nhỏ. Đây không phải kiểm định chất lượng toàn PDF.
- **Đã tích hợp, thiếu quyền gọi thật:** Luna qua Gateway/ledger, transport fixtures kiểm Responses/IDs/usage/model/timeout; chưa có credential/model access/budget được cấp nên không gọi mạng trả phí.
- **Chỉ mock:** toàn luồng auto-translate live, ledger simulation và MLOps fixture; nhãn rõ, không tính là hóa đơn hay điểm chất lượng thật.

Heartbeat worker độc lập và giá tiền chưa có dữ liệu; UI ghi rõ. OCR thực, đánh giá chuyên ngành và sync hai chiều đến từng block còn việc 24/12; U05 bản đóng gói chưa nghiệm thu. CI remote chưa chạy lại vì không push.
