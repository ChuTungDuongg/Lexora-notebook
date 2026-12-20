# Lexora

**Đọc PDF song ngữ, hỏi theo tài liệu và ôn tập ngay trong cuộc trò chuyện.**

Lexora Web đặt PDF tiếng Anh, bản dịch tiếng Việt và trợ lý AI cạnh nhau. Lexora Desktop chạy trên Windows, dịch ngoại tuyến, cho phép hiệu đính và xuất bản PDF song ngữ.

[Xem demo Web](#demo-web) · [Chạy thử Web](#chay-web) · [Cài và chạy Desktop](#chay-thu) · [Kiến trúc](docs/engineering/architecture-overview.md)

<a id="demo-web"></a>
## Demo Lexora Web

### Đọc PDF song ngữ và mở trích dẫn

Trong *Fetal and Perinatal Circulation*, câu hỏi về nơi trao đổi khí được giới hạn ở trang đang đọc. Bấm trích dẫn để đối chiếu đoạn gốc với bản dịch ngay trong Reader. Bản dịch giữ bố cục PDF và có thể chuyển sang dạng văn bản.

![Lexora Reader hiển thị PDF tuần hoàn thai nhi, bản dịch tiếng Việt và trợ lý AI với đoạn trích được đánh dấu ở cả hai bản](docs/images/lexora-web-reader-bilingual.jpg)

[Xem sơ đồ tuần hoàn ở trang 2](docs/images/lexora-web-reader-circulation.jpg) · [Xem thêm một góc Reader](docs/images/lexora-web-reader-reference.png)

### Ôn tập tương tác theo PDF

Từ trang đang đọc, yêu cầu Chat AI tạo một câu điền khuyết. Chọn đáp án để xem phản hồi, thử lại hoặc hỏi tiếp về phần chưa hiểu. Trích dẫn đưa bạn về đúng trang trong Reader.

![Bài điền khuyết về trao đổi khí ở thai nhi giải thích vì sao đáp án phổi chưa đúng](docs/images/lexora-web-quiz-incorrect.png)

[Xem bài tập trước khi trả lời](docs/images/lexora-web-quiz-question.png) · [Xem phản hồi khi chọn đúng](docs/images/lexora-web-quiz-correct.png) · [Xem giao diện Chat AI](docs/images/lexora-web-chat.png)

### Tổng quan quản trị

Trang quản trị tổng hợp tình trạng API, tài khoản, tài liệu và sự kiện truy cập. Menu bên trái mở các mục phân quyền, vận hành AI, FinOps và hạn mức.

![Trang tổng quan quản trị Lexora với biểu đồ tài khoản, hoạt động truy cập và phân bố tài nguyên](docs/images/lexora-web-admin.jpg)

*Ảnh chụp từ bản xem trước cục bộ. Demo Reader dùng bản dịch và hội thoại đã lưu. Trang quản trị dùng dữ liệu mẫu.*

## Lexora Desktop

Đọc và dịch PDF ngoại tuyến bằng mô hình VinAI trên CPU. Desktop hỗ trợ OCR tiếng Anh, đồng bộ trang, hiệu đính, xuất PDF song ngữ và sao lưu thư viện.

![Lexora Desktop đối chiếu bản gốc và bản dịch tiếng Việt của trang minh họa sóng ánh sáng](docs/images/lexora-reader.png)

<a id="chay-web"></a>
## Chạy thử Web

Cần Python 3.12, Node.js 22 và PostgreSQL 17. Dùng [hướng dẫn cấu hình PostgreSQL](docs/day07-postgres.md) để chuẩn bị cơ sở dữ liệu cục bộ. [Hướng dẫn demo Chat AI](docs/chat-implementation.md) mô tả cách chạy với cơ sở dữ liệu thử riêng và bật chế độ mô phỏng.

Khi API demo đã chạy ở cổng 8126, mở PowerShell tại thư mục gốc của kho mã và chạy giao diện.

```powershell
npm.cmd --prefix frontend/web ci
$env:LEXORA_API_ORIGIN = 'http://127.0.0.1:8126'
npm.cmd --prefix frontend/web run dev -- --hostname 127.0.0.1 --port 3126
```

Mở [Lexora Web cục bộ](http://127.0.0.1:3126), chọn tài khoản mẫu Võ Lan để đọc [Market Days](docs/samples/market-days.pdf) hoặc nhập PDF riêng vào notebook thử nghiệm. Mở Reader và chọn **Chat AI** để hỏi theo toàn bộ PDF, trang hiện tại hoặc đoạn đã chọn.

<a id="chay-thu"></a>
## Cài và chạy Desktop

Nếu đã có bộ cài Windows x64 1.2.0, chạy `SongNgu-Setup-1.2.0-x64.exe`. Bộ cài này mang tên **Song Ngữ Notebook**. Mã nguồn hiện dùng tên **Lexora** và đọc được thư mục dữ liệu của bản cài cũ. [Hướng dẫn cài đặt và chuyển thư viện](docs/desktop.md)

Để chạy từ mã nguồn, dùng PowerShell trên Windows x64 cùng Python 3.12, uv và Microsoft Edge. Lần đầu cần mạng để tải thư viện và mô hình khoảng 435 MB. Ví dụ dưới đây dùng thư viện thử riêng.

```powershell
uv venv --python 3.12 .runtime
uv pip install --python .runtime/Scripts/python.exe -r requirements.txt
.\.runtime\Scripts\python.exe scripts/fetch_model.py
.\.runtime\Scripts\python.exe -m installer.distribution --prepare-runtime .runtime
$env:SONGNGU_DATA = Join-Path $PWD 'tmp\dev-library'
.\.runtime\Scripts\pythonw.exe -m songngu.desktop
```

Mở [Light and Color](sample.pdf), chọn **Ngoại tuyến** và chuyển đến trang 2 để so sánh hai đường sóng. Thử sửa một đoạn bằng **Hiệu đính**, rồi xuất PDF song ngữ. [Câu hỏi và đoạn gốc để đối chiếu](docs/sample.md)

Chế độ ngoại tuyến xử lý PDF trên máy. Chế độ OpenAI dùng khóa cá nhân và gửi văn bản cùng ngữ cảnh cần dịch đến nhà cung cấp. [Cách quản lý khóa và dữ liệu](docs/desktop.md)

## Đánh giá AI

Trên **300 ca DEV v6**, Luna dialogue-19 đạt **283/300 (94,3%) về ngữ nghĩa** và **280/300 (93,3%) khi tính thêm hành vi được kiểm chứng**. Codex chấm mù. Điều kiện xử lý câu thiếu căn cứ còn một ca chưa đạt và hai ca còn chờ duyệt. Bộ heldout vẫn khóa. [Báo cáo đánh giá chất lượng AI](docs/chat-ai-evaluation.md)

Các phép kiểm tra về API, sổ chi phí, thực thi công cụ và giao diện được ghi trong [báo cáo kiểm thử backend](docs/chat-backend-test-report.md).

## Mã nguồn và tài liệu

| Thư mục | Nội dung |
| --- | --- |
| `frontend/web/` | Giao diện Next.js cho thư viện, Reader, Chat AI và quản trị |
| `backend/` | API FastAPI, PostgreSQL, worker xử lý PDF, dịch và Chat AI |
| `songngu/`, `frontend/desktop/` | Ứng dụng đọc và dịch ngoại tuyến trên Windows |
| `eval/`, `tests/` | Giao thức đánh giá AI và kiểm thử kỹ thuật |
| `installer/` | Đóng gói và dựng bộ cài Windows |

[Kiến trúc](docs/engineering/architecture-overview.md) · [Phát triển và kiểm thử](docs/development.md) · [Tiến độ](docs/progress.md) · [Lộ trình](docs/vision.md)

Mã dự án dùng [giấy phép MIT](LICENSE). Mô hình, phông chữ và các thành phần đi kèm có [điều khoản riêng](installer/THIRD-PARTY.md).
