# Tiến độ Lexora · 18/12/2026

[Trang chính](../README.md) · [Tầm nhìn P0–P3](vision.md) · [Bộ PDF đối chiếu](sample.md)

**Ngày 01 đã đạt.** Mục tiêu hôm nay là xác nhận bản Desktop hiện có đủ dùng làm mốc so sánh cho các thay đổi tiếp theo. Kế hoạch dành 2 giờ cho hai PDF và 1 giờ cho U01. Đây là thời lượng dự kiến của sprint.

## Bản gốc và kết quả

- Nhánh `refactor/architecture-solid-design-patterns`, commit gốc `8646aaae3941762034954a66c34180c2c63a1211f2e2373a758ae7feef5c4d33`. Đây là mốc trước khi đổi tên và thêm hai ca kiểm thử.
- Môi trường Windows x64, Python 3.12.16, Edge, FastAPI trên máy và VinAI chạy trên CPU. Các lần kiểm tra dùng thư viện tạm.
- Bộ thử gốc đạt **244/244**. Sau thay đổi, bộ thử đạt **246/246**. Starlette có một cảnh báo về việc dùng `httpx` trong TestClient.

| Hạng mục | Kết quả quan sát được | Cách kiểm tra lại |
|---|---|---|
| Quang học | 3/3 trang. Mở trang 2, so sánh các đường sóng và bản dịch. | [Ảnh chụp giao diện](images/lexora-reader.png) và Q01–Q04 trong [bộ mẫu](sample.md) |
| Kinh tế | 1/1 trang. Bản dịch giữ mức tăng 25% và ý thiếu chi phí. | K01–K04 trong [bộ mẫu](sample.md) |
| Mở lại PDF đã xuất | Bản song ngữ có đủ số trang và đoạn gốc đối chiếu trên từng trang. | `test_demo_documents_offline` trong [test_server.py](../tests/test_server.py) |
| Giao diện | Đọc, hiệu đính, dịch lại, đổi chế độ, quản lý sách và sao lưu ZIP đều qua kiểm thử Edge. | [ui_smoke.py](../tests/ui_smoke.py) và [ui_backup.py](../tests/ui_backup.py) |
| Cài lại | 247 tệp cài đặt khớp với bản dựng dùng để thử. Đọc lại được sách sau cài lại và khôi phục ZIP. | [Test-Wizard.ps1](../installer/Test-Wizard.ps1) |

**Đã chạy thật** gồm nhập hai tệp trong cùng thư viện, dịch ngoại tuyến, xem trang, xuất PDF và kiểm tra bộ cài gốc. Lần mở hai PDF dùng 0 lượt gọi đám mây. OCR được thử riêng bằng trang quét trong bộ kiểm thử.

**Đã mô phỏng** phản hồi OpenAI trong bài kiểm tra giao diện. **Sẽ mô phỏng** thao tác giữ và chốt token cùng thông báo có phiên bản mới. Chưa có kết quả hỏi đáp, đối soát hóa đơn, đo chi phí API thật hay nâng cấp tự động.

<a id="u01"></a>
## U01 · Nhận diện bản cài và thư viện

| Thành phần | Giá trị đối chiếu |
|---|---|
| Bộ cài gốc trên máy kiểm thử | `output\SongNgu-Setup-1.2.0-x64.exe` · Song Ngữ Notebook · 1.2.0.0 |
| SHA-256 của bộ cài gốc | `2A92378A0704AF6D46B38D2F9CBC56F0EDE0A998549D22D4F1FE406B6D8C390B` |
| AppId của Inno Setup | `{F27E949E-BB31-4637-9464-28BE90B1D9B6}` |
| Thư mục cài mặc định | `%LOCALAPPDATA%\Programs\SongNguNotebook` |
| Tệp thực thi và dấu phiên bản trong thư mục cài | `SongNgu.exe` và `SongNgu.version` chứa `1.2.0` |
| Thư viện mặc định | `%LOCALAPPDATA%\SongNgu\library`. Biến `SONGNGU_DATA` thay thế toàn bộ đường dẫn này. |
| Thư viện mẫu khi làm theo README | `tmp\dev-library\<mã sách>\source.pdf` và `book.json` trong cùng thư mục sách |
| Nguồn hai mẫu | `sample.pdf` đi kèm Desktop. `docs\samples\market-days.pdf` cần nhập từ kho mã. |

Bộ cài gốc từ chối thư mục thiếu dấu phiên bản, bản thấp hơn 1.2.0 hoặc mới hơn bộ cài. Kiểm thử cài lại giữ nguyên PDF, bản dịch, hiệu đính, trạng thái đọc và từ điển. Bộ thử đã gỡ bản cài tạm sau khi hoàn tất.

Tên hiển thị mới nằm trong mã nguồn. Chưa phát hành bộ cài Lexora mới. Khi dựng lại, giữ AppId, tên tệp, đường dẫn và cấu trúc ZIP theo [ADR 005](engineering/adr/005-compatibility.md) và [ADR 006](engineering/adr/006-python-package-and-installer-floor.md). Trước khi phát hành cần chạy lại bộ thử trên chính bản đóng gói mới.

## Các mốc tiếp theo đến 01/01/2027

Kế hoạch gồm 49 giờ trong 15 ngày. Ngày thường dành 3 giờ, cuối tuần 4 giờ mỗi ngày. Tất cả các dòng dưới đây đều là mục tiêu sắp tới.

| Ngày | Việc chính | Điều kiện để đánh dấu hoàn thành |
|---|---|---|
| 19/12 | Ba màn hình, phiên đăng nhập và U02 | Người dùng, nhân viên và Admin vào đúng màn hình. API phiên bản phân biệt hệ điều hành, kiến trúc, kênh và bản đang chạy. |
| 20/12 | Cô lập hai thư viện | B nhập trực tiếp mã PDF của A vẫn không đọc được trang, trạng thái hay tệp xuất. |
| 21/12 | Nhập PDF và phục hồi | Sau gián đoạn, mở lại đúng tài liệu và tiếp tục từ phần chưa xong. |
| 22/12 | Sổ token và tra phiên bản | Gửi lại cùng yêu cầu chỉ ghi nợ một lần. Hai thư viện độc lập. Desktop nhận được phản hồi từ API bản phát hành. |
| 23–27/12 | U03–U04, đọc và hỏi có dẫn nguồn | Thử đường dẫn tải và lỗi phiên bản. Chấm 24 câu theo ngành, mở đúng đoạn và đối chiếu số dư. |
| 28–30/12 | Tài khoản thử, quyền và U05 | Kiểm tra mời Free/Plus, thu hồi quyền, môi trường Demo và bản Windows đóng gói. Chỉ mở thử khi đáp ứng điều kiện về dữ liệu và chi phí. |
| 31/12–01/01 | U06, diễn tập và bàn giao | Giả lập thông báo 1.3.0 từ 1.2.0, mở lại PDF, quay bản dự phòng và ghi giới hạn còn tồn tại. |

Các mốc 19–22/12 phụ thuộc vào việc tái sử dụng được dịch vụ định danh và bộ đọc PDF. Nếu chưa cô lập được dữ liệu hoặc còn trừ token lặp, chỉ trình diễn trong môi trường riêng với phản hồi AI mô phỏng.
