# Phát triển Lexora Desktop

[Trang chính](../README.md) · [Mốc kiểm tra](progress.md) · [Kiểm tra hai PDF](sample.md)

Mã ứng dụng nằm trong `songngu/`. Thư mục `scripts/` chứa công cụ phát triển, còn `installer/` chứa quy trình dựng bộ cài Windows.

Từ thư mục gốc của kho mã, dùng PowerShell trên Windows với Python 3.12 x64 và uv. Chạy các lệnh sau để cài thư viện, tải mô hình dịch đã ghim phiên bản và chuẩn bị trình khởi chạy Windows.

```powershell
uv venv --python 3.12 .runtime
uv pip install --python .runtime/Scripts/python.exe -r requirements.txt
.\.runtime\Scripts\python.exe scripts/fetch_model.py
.\.runtime\Scripts\python.exe -m installer.distribution --prepare-runtime .runtime
$env:SONGNGU_DATA = Join-Path $PWD "tmp\dev-library"
.\.runtime\Scripts\pythonw.exe -m songngu.desktop
```

Tệp mô hình khoảng 435 MB được tải một lần và xác minh SHA-256. Dữ liệu OCR tiếng Anh đi kèm từ [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast). Đặt `SONGNGU_DATA` khi cần thư viện riêng cho phát triển. Trình khởi chạy kiểm tra loại tệp thực thi để tránh mở thêm Terminal khi mở ứng dụng.

```powershell
uv pip install --python .runtime/Scripts/python.exe pytest httpx
.\.runtime\Scripts\python.exe -m pytest tests -q
```

Để kiểm tra thêm giao diện trên Microsoft Edge, cài Playwright rồi chạy hai kịch bản dưới đây. Cả hai dùng thư viện tạm. Kịch bản thứ nhất mô phỏng phản hồi OpenAI và dịch ngoại tuyến hai mẫu thật. Kịch bản thứ hai kiểm tra sao lưu và khôi phục ZIP.

```powershell
uv pip install --python .runtime/Scripts/python.exe playwright
.\.runtime\Scripts\python.exe tests/ui_smoke.py
.\.runtime\Scripts\python.exe tests/ui_backup.py
```

Xem [mô hình](model.md), [dàn trang](layout.md) và [sách mẫu](sample.md). Biểu tượng Lucide, dữ liệu Tesseract và mô hình dịch có giấy phép riêng trong các thư mục `web`, `tessdata` và `models`.

Xem [cách tạo và kiểm tra bộ cài Windows](../installer/README.md) và [giấy phép các thành phần](../installer/THIRD-PARTY.md). Quy trình dựng dùng danh sách tệp cho phép. Khóa, tệp phiên, PDF riêng, bộ nhớ dịch, từ điển cá nhân, ghi chú và dữ liệu thử đều nằm ngoài bộ cài.

Xem [kiến trúc](engineering/architecture-overview.md), [kiểm tra chất lượng](engineering/code-quality.md) và [báo cáo refactor](engineering/refactoring-report.md) để phát triển và kiểm chứng thay đổi.
