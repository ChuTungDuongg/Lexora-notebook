# Day 08 · Tìm và mở nguồn

Mã API ở `backend/`. Giao diện Next.js ở `frontend/web/`, giao diện trình đọc cục bộ ở `frontend/desktop/`. Gói Python `songngu/` vẫn khởi chạy Desktop, cung cấp bộ đọc PDF dùng chung và dịch ngoại tuyến. Các lệnh Python chạy từ thư mục gốc. Xem [khởi động PostgreSQL](day07-postgres.md), [API tìm kiếm](day08-search-contract.md) và [Vision](day08-vision.md).

## Truy xuất

- Revision [003](../backend/migrations/003_retrieval.sql) bổ sung chỉ mục GIN trên biểu thức tìm kiếm của block nguồn và block dịch, cùng liên kết ô trên hàng. PostgreSQL lập chỉ mục dữ liệu cũ lúc migrate và tự cập nhật khi ghi. Không sao chép corpus sang một kho thứ hai. [004](../backend/migrations/004_vision.sql) thêm loại thao tác, job Vision, khóa gọi lại và bảng giá có thời hạn. Kiểm thử nâng từ 002 có dữ liệu, chạy lại migration và cài schema mới. Chưa migrate DB dev.
- Dịch vụ kiểm phiên, phiên bản quyền, notebook, tài liệu, phiên bản và grant còn hạn trước khi xếp hạng. Tìm theo thư viện hoặc notebook chọn phiên bản sẵn sàng mới nhất được phép. Danh sách phiên bản chỉ dùng các ID đã chọn. Kiểm lại quyền trước khi trả và khi mở nguồn. Trang thiếu checkpoint hoặc lỗi bị loại. Dữ liệu OCR chưa duyệt nằm ngoài chỉ mục.
- A tìm từ gốc. B mở rộng tiếng Việt qua từ điển cụm từ và tháng sang từ khóa tiếng Anh. C chỉ dùng bản dịch thật tương thích ngôn ngữ, profile, model và prompt, có liên kết về nguồn. D hợp nhất theo RRF với hằng số 60 và tối đa 20 ứng viên mỗi nhánh. Khử trùng theo vị trí thay vì nội dung, giữ các câu trùng chữ ở các vị trí khác nhau. Không cài pgvector hoặc sinh embedding. Xem [kế hoạch truy vấn](../eval/day08/report/explain.txt) trên corpus nhỏ.
- Với Market Days, PyMuPDF có đủ số trong lớp chữ. Bộ dàn trang đã bỏ các khối chỉ có số. Ingestion Web nay lưu cả bốn ô dưới dạng `table_number`, nối tiêu đề và giá trị khi hàng, cột khớp rõ. Chỉ dùng tọa độ lấy từ tệp. Bảng gộp ô và bố cục phức tạp vẫn cần kiểm tra. Với bản cũ, `python -m scripts.day08_cells VERSION_ID 1` chạy thử, thêm `--apply` để ghi sau khi kiểm hash và bố cục. Công cụ bảo toàn ID cũ và từ chối khi bố cục thay đổi.

## Chạy lại trên Windows

Dùng Python 3.12, PostgreSQL 17 và các phụ thuộc backend theo CI. Đặt `LEXORA_TEST_DATABASE_URL` trong phiên riêng, chỉ trỏ tới database có tên kết thúc bằng `_test`. Trình chạy tạo schema tên ngẫu nhiên, tạo dữ liệu mẫu riêng, upload qua HTTP, chạy ingestion, kiểm nhãn, mở lại từng hit và tự hủy schema cùng kho PDF tạm khi thoát bình thường.

```powershell
$env:LEXORA_ENV = 'test'
$env:LEXORA_AI_PROVIDER_MODE = 'mock'
$env:LEXORA_AI_ONLINE_BUDGET_TOKENS = '0'
$env:LEXORA_VISION_ENABLED = '0'
python -c "from scripts.day08_labels import load; print(len(load()[0]))"
python -m scripts.day08_eval --case T01 --out tmp/t01
python -m scripts.day08_eval --out tmp/day08
python -m pytest -q tests/test_day08_eval.py tests/test_day08_retrieval.py tests/test_day08_vision.py
```

Các lệnh demo `python -m scripts.day08_demo` và `python -m scripts.day08_demo --scan` dùng chung cổng 18108, chạy từng lệnh riêng. Tùy chọn thứ hai tạo trang scan từ Market Days. Cả hai dùng mock. Từ thư mục gốc, đặt `$env:LEXORA_API_ORIGIN='http://127.0.0.1:18108'` khi khởi động Web từ `frontend/web`.
