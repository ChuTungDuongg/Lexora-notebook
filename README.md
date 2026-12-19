# Lexora

**Đọc tài liệu tiếng Anh, đối chiếu bản dịch tiếng Việt ngay trên trang gốc.**

Lexora Desktop giúp người đọc theo dõi một lập luận qua văn bản, bảng số liệu và hình minh họa. Bạn có thể đọc hai bản cạnh nhau, sửa một đoạn dịch và xuất PDF để dùng tiếp khi ngoại tuyến.

[Chạy thử](#chay-thu) · [Hướng dẫn sử dụng](docs/desktop.md) · [Tiến độ](docs/progress.md) · [Tầm nhìn và lộ trình](docs/vision.md) · [Kiến trúc](docs/engineering/architecture-overview.md)

![Lexora trên Windows hiển thị trang 2 của Light and Color với ba đường sóng và hai cột tiếng Anh, tiếng Việt](docs/images/lexora-reader.png)

*Trang 2 của [Light and Color](sample.pdf) trên Edge. Hai hình giữ nguyên tỷ lệ để người đọc so sánh bước sóng với lời giải thích ở từng ngôn ngữ.*

## Tiến độ đến 18/12/2026

**Đã đạt mục tiêu ngày 01 của sprint 1.** Hai PDF thuộc hai ngành đã mở và dịch ngoại tuyến đủ 4 trang. Bộ cài Windows 1.2.0 đã qua thử nghiệm cài lại và khôi phục thư viện. Sau khi đổi tên, 246/246 ca kiểm thử Python đạt. Các bài kiểm tra giao diện đọc và sao lưu trên Edge cũng đạt.

| Phạm vi | Hiện trạng |
|---|---|
| **Đọc và dịch trên Windows x64** | Đã chạy với VinAI trên CPU. Có OCR tiếng Anh, đọc hai cột, đồng bộ trang, hiệu đính và xuất PDF tiếng Việt hoặc song ngữ. |
| **Thư viện cá nhân** | Đã có tìm kiếm, ghim sách, ghi chú, tô sáng, dấu trang, từ điển và sao lưu ZIP. Dữ liệu lưu theo tài khoản Windows. |
| **Lexora AI** | Desktop có kết nối OpenAI bằng khóa cá nhân. Lần kiểm tra này mô phỏng phản hồi API, chưa đo chất lượng hay chi phí dịch trực tuyến. |
| **Mục tiêu 22/12** | Tách thư viện theo tài khoản Lexora, kiểm tra ba vai trò, chống trừ token hai lần và tra phiên bản Desktop qua API. |
| **Định hướng Web** | Hỏi đáp có trích dẫn, quản trị mô hình, gói thuê bao và tìm tài liệu qua MCP còn trong [lộ trình P0–P3](docs/vision.md). |

Xem [biên bản kiểm tra và kế hoạch đến 01/01/2027](docs/progress.md) để biết từng hạng mục đã được thử bằng cách nào.

<a id="chay-thu"></a>
## Chạy thử

**Nếu đã có bộ cài 1.2.0**, giải nén gói Windows x64 và chạy `SongNgu-Setup-1.2.0-x64.exe`. Bản gốc vẫn có tên **Song Ngữ Notebook**. Nhánh mã nguồn này dùng tên **Lexora** và giữ nguyên thư mục dữ liệu cũ. Xem [cách cài, cập nhật và chuyển sách](docs/desktop.md).

**Nếu chạy từ mã nguồn**, dùng PowerShell tại thư mục gốc trên Windows x64 với Python 3.12, uv và Microsoft Edge. Lần đầu cần mạng để tải thư viện và mô hình khoảng 435 MB. Lệnh dưới đây dùng một thư viện thử riêng.

```powershell
uv venv --python 3.12 .runtime
uv pip install --python .runtime/Scripts/python.exe -r requirements.txt
.\.runtime\Scripts\python.exe scripts/fetch_model.py
.\.runtime\Scripts\python.exe -m installer.distribution --prepare-runtime .runtime
$env:SONGNGU_DATA = Join-Path $PWD "tmp\dev-library"
.\.runtime\Scripts\pythonw.exe -m songngu.desktop
```

### Thử trong ba phút

1. Giữ chế độ **Ngoại tuyến**. Chọn [Light and Color](sample.pdf), mở trang 2 và so sánh đường sóng đỏ với đường xanh lam.
2. Trở lại **Thư viện**, nhập [Market Days](docs/samples/market-days.pdf). Đọc bảng 1 rồi thử giải thích vì sao doanh thu tháng 4 chưa đủ để tính lợi nhuận.
3. Chọn **Hiệu đính** để sửa một đoạn. Xuất PDF song ngữ và mở lại để đối chiếu với [8 câu hỏi kèm đoạn gốc](docs/sample.md).

> **Dữ liệu riêng tư** · Chế độ ngoại tuyến xử lý tài liệu trên máy. Khi bật OpenAI, ứng dụng gửi văn bản và ngữ cảnh để dịch, có thể phát sinh phí. Hãy đọc [cách quản lý khóa và dữ liệu](docs/desktop.md) trước khi dùng tài liệu nhạy cảm.

## Cấu trúc mã nguồn

```text
.
├── songngu/                  Mã Python của Lexora Desktop
│   ├── desktop.py            Khởi chạy ứng dụng và mở Edge
│   ├── desktop_session.py    Kiểm tra phiên của trình đọc cục bộ
│   ├── server.py             API FastAPI trên máy người dùng
│   ├── config.py             Đường dẫn dữ liệu và tài nguyên
│   ├── runtime.py            Quản lý tác vụ dịch và trạng thái chạy
│   ├── books/                Thư viện, lưu dữ liệu và sao lưu ZIP
│   ├── pdf/                  Đọc PDF, OCR, dàn trang và xuất tệp
│   └── translation/          VinAI, OpenAI, thuật ngữ và kiểm tra bản dịch
├── backend/                  API FastAPI, worker, PostgreSQL, tìm kiếm và Vision
├── frontend/
│   ├── desktop/              HTML, CSS và JavaScript cho trình đọc cục bộ
│   └── web/                  Ứng dụng Next.js cho Web
├── models/                   Thông tin mô hình và trọng số tải về
├── fonts/                    Phông chữ dùng để dàn trang
├── tessdata/                 Dữ liệu OCR tiếng Anh
├── installer/                Đóng gói, cài đặt và thử cài lại trên Windows
├── scripts/                  Tải mô hình và tạo PDF mẫu
├── tests/                    Kiểm thử Python và giao diện Edge
├── docs/
│   ├── engineering/adr/      Các quyết định kiến trúc
│   ├── images/               Ảnh giao diện thật
│   └── samples/              PDF mẫu về kinh tế
├── .github/workflows/        Kiểm tra chất lượng trên Windows
├── sample.pdf                PDF quang học đi kèm ứng dụng
└── requirements.txt          Thư viện chạy ứng dụng
```

Tên gói `songngu`, tệp `SongNgu.exe` và định danh bộ cài được giữ để nhận ra bản cài và thư viện hiện có. Thư mục `frontend/desktop/` hiện phục vụ giao diện Desktop qua `127.0.0.1`. Chạy API Web từ thư mục gốc bằng `python -m uvicorn backend.app:app` sau khi [cấu hình PostgreSQL](docs/day07-postgres.md). Chạy Next.js trong `frontend/web/`.

## Phát triển và kiểm tra

- [Chuẩn bị môi trường và chạy kiểm thử](docs/development.md) · [Chiến lược kiểm thử](docs/engineering/testing-strategy.md) · [Quy trình kiểm tra chất lượng](docs/engineering/code-quality.md)
- [Kiến trúc](docs/engineering/architecture-overview.md) · [Quyết định kỹ thuật](docs/engineering/adr/) · [Báo cáo tái cấu trúc](docs/engineering/refactoring-report.md)
- [Mô hình dịch ngoại tuyến](docs/model.md) · [Dàn trang PDF](docs/layout.md) · [Dựng bộ cài Windows](installer/README.md)

Mã dự án dùng [giấy phép MIT](LICENSE). Mô hình, phông chữ và các thành phần đi kèm có [điều khoản riêng](installer/THIRD-PARTY.md).
