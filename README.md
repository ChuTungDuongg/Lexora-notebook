# Song Ngữ cho Windows

Giải nén **SongNgu-1.2.0-Windows-x64.zip**, chạy **SongNgu-Setup-1.2.0-x64.exe** và mở **Song Ngữ Notebook** trong menu Bắt đầu. Bộ cài dành cho Windows x64, gồm mô hình dịch và dữ liệu OCR. Gỡ ứng dụng vẫn giữ thư viện cá nhân.

## Cài lại hoặc cập nhật từ 1.2.0

1. Dùng cùng tài khoản Windows và bộ cài cùng phiên bản hoặc mới hơn. Chờ các tác vụ hoàn tất hoặc tạm dừng dịch, sau đó đóng Song Ngữ. Bạn có thể giữ nguyên bản đang cài.
2. Chạy bộ cài mới. Kiểm tra đường dẫn được gợi ý hoặc nhấn **Duyệt...** để chọn đúng thư mục chứa `SongNgu.exe` của bản cài trước. Đường dẫn mặc định là `%LOCALAPPDATA%\Programs\SongNguNotebook`.
3. Tiếp tục cài đặt. Nếu ứng dụng còn chạy ngầm, đợi khoảng 2 phút rồi thử lại. Bộ cài sẽ từ chối thư mục lạ, thư mục con của bản cài và phiên bản mới hơn.

Thư viện của tài khoản Windows nằm riêng tại `%LOCALAPPDATA%\SongNgu\library`. Cài lại hoặc cập nhật giữ sách, bản dịch và ghi chú tại thư mục đó. Để cài mới, chọn thư mục trống.

## Sao lưu và chuyển sách sang máy khác

- Từ bản 1.2.0, vào **Thư viện PDF → Sao lưu và khôi phục**. Tạm dừng những tài liệu còn đang dịch và đợi thao tác hiện tại kết thúc. Tích chọn từng sách hoặc tìm theo tên và nhấn **Chọn kết quả**. Chọn **Xuất ZIP** để lưu chung một tệp.
- Mỗi sách gồm PDF gốc, các trang đã dịch, hiệu đính, bộ nhớ dịch riêng, mục lục, ghi chú, tô sáng, dấu trang và vị trí đọc. Mỗi nhóm tối đa 2.000 sách và 16 GiB tổng dữ liệu. Tệp ZIP không mã hóa, hãy giữ kín nếu có dữ liệu riêng tư. Khóa API và từ điển chung của máy nằm ngoài tệp sao lưu.
- Trên máy nhận, cài Song Ngữ, vào **Sao lưu và khôi phục → Khôi phục → Chọn tệp ZIP**. Chọn ZIP sách bạn đã xuất rồi nhấn **Khôi phục**. Thư viện trống mở sẵn phần này. Chỉ dùng bản sao lưu từ nguồn tin cậy.
- Sách có cùng PDF gốc và cùng chế độ dịch sẽ được bỏ qua để bảo vệ hiệu đính trên máy nhận. Bản ngoại tuyến và bản OpenAI của cùng một PDF được lưu riêng. Đọc các trang đã dịch không cần khóa. Sách dịch dở sẽ tạm dừng cho đến khi bạn chọn tiếp tục.

## Thư viện PDF

Mở **Song Ngữ** để vào **Thư viện PDF**. Bấm **Chọn PDF** hoặc kéo thả tệp tiếng Anh vào cửa sổ. App nhận PDF đã mở khóa, tối đa 1 GB mỗi tệp. Nếu bạn nhập lại cùng một PDF ở cùng chế độ, app mở bản đã lưu.

- Tìm theo tên, có thể gõ không dấu. Lọc theo tài liệu đã ghim, đang dịch hoặc cần kiểm tra.
- Chọn dấu ba chấm cạnh tài liệu để ghim, đổi tên, dịch lại hoặc xóa khỏi thư viện. Đổi tên trong app vẫn giữ nguyên tên tệp gốc.
- Chọn **Mở đọc** hoặc **Đọc tiếp** để trở lại trang đã lưu. Nút **Thư viện** ở góc trên bên trái đưa bạn về màn hình chính.

## Chọn cách dịch

**Ngoại tuyến là mặc định.** VinAI Translate chạy trên CPU, dùng từ điển và đọc chữ từ ảnh bằng OCR khi cần. App dịch theo từng đoạn, giữ các ký hiệu và số liệu rồi dàn chữ vào trang. Máy mới có thể dịch ngay mà không cần khóa hoặc kết nối Internet.

**OpenAI là tùy chọn.** Chọn **OpenAI** trong thư viện hoặc trên thanh công cụ khi đọc, dán khóa API của bạn và chọn **Kết nối và bật**. App kiểm tra quyền dùng [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) bằng một câu mẫu. Chỉ khi thành công, nút trên thanh công cụ mới chuyển thành **GPT-6 Luna** và các PDF mới sẽ dùng API. Bản mẫu luôn dịch trên máy.

- Khi bật, app gửi văn bản trích xuất, ngữ cảnh lân cận, tiêu đề, thuật ngữ phù hợp và bản nháp cho OpenAI. PDF gốc, ảnh trang, ghi chú cá nhân và các tệp thư viện nằm trên máy. Hãy loại bỏ thông tin có thể nhận dạng người bệnh và chỉ gửi nội dung bạn được phép chia sẻ.
- Kiểm tra khóa và dịch có thể phát sinh phí API trên tài khoản của bạn. Mỗi nhóm đoạn có một lượt dịch và một lượt hiệu đính. App có thể yêu cầu sửa các đoạn có dấu hiệu sai số liệu, bỏ ý, mất phủ định hoặc còn tiếng Anh. Nếu chưa xử lý được, app đánh dấu để người đọc đối chiếu. Với tài liệu dài, hãy kiểm tra ngân sách API trước khi mở.
- Bật OpenAI không tự gửi các bản ngoại tuyến đã lưu. Để dịch lại tài liệu ngoại tuyến đang đọc, chọn **OpenAI** rồi **Mở bản GPT-6 Luna**. App tạo bản riêng từ PDF gốc nếu chưa có, giữ bản ngoại tuyến và ghi chú. Chọn **Thư viện** để chuyển giữa các bản.
- Mỗi người dùng tự nhập khóa. Mặc định khóa chỉ có trong phiên chạy máy chủ. Nếu chọn **Mã hóa và lưu khóa cho tài khoản Windows này**, Windows DPAPI mã hóa khóa trong hồ sơ người dùng. App không trả khóa về giao diện. Khi dùng chung tài khoản Windows, hãy xóa khóa trước khi rời máy.
- Chọn **GPT-6 Luna** rồi **Xóa khóa và dùng ngoại tuyến** để trở về chế độ mặc định. Bản dịch API đang làm sẽ tạm dừng, yêu cầu đã gửi vẫn có thể được tính phí. Khi gặp lỗi mạng, hết hạn mức hoặc mất quyền, app báo lỗi và giữ các trang đã dịch. Kết nối lại khi cần và chọn **Tiếp tục dịch**. Bạn vẫn đọc được những trang đã lưu.

## Đọc và đối chiếu

- Dùng mũi tên trái, phải hoặc nhập số trang rồi nhấn Enter. App ưu tiên trang đang đọc và dịch tiếp các trang khác theo chế độ đã chọn cho tài liệu.
- **Đồng bộ** liên kết vị trí cuộn hai bên. **Hiển thị** có nền sáng, sepia, tối, cắt lề, vừa ngang và độ lệch trang.
- Nhấp vào đoạn văn để xem câu gốc và sửa bản dịch. **Tô sáng** chuyển sang chế độ đánh dấu theo đoạn. Bấm lại để thoát.
- **Đã xử lý** đếm số trang chạy xong. **Trang cần kiểm tra** chỉ ra trang có cảnh báo về OCR, bố cục, số liệu hoặc nghi còn nguyên tiếng Anh. Kiểm tra tự động không phát hiện hết sai sót ngữ nghĩa.
- **Xuất PDF** tạo bản chỉ tiếng Việt hoặc hai bản cạnh nhau trên mỗi trang. Mặc định giữ số trang tương ứng giữa hai bản. Ghi chú, tô sáng, màu nền và vị trí cuộn chỉ dùng trong app. Khi xuất toàn bộ tệp, app dùng mục lục có sẵn hoặc gợi ý mục từ các tiêu đề.

## Từ điển và bộ nhớ

**Từ điển thuật ngữ** ở cuối bảng bên có tìm kiếm, bổ sung và sửa quy ước dịch. Cụm dài khớp trước, có các mục chuyên biệt khi đoạn nằm trong ngữ cảnh tim mạch. Phần mềm bảo vệ một số đơn vị, chữ viết tắt và chỉ số dưới rồi kiểm tra lại số liệu. Nếu bộ dịch làm sai một ký hiệu, app thử lại ở phạm vi hẹp hơn. Khi không thể dịch đáng tin cậy, một phần văn bản có thể được giữ nguyên để đối chiếu.

Thuật ngữ tự thêm dùng cho các lần dịch tiếp theo. Chọn **Dịch lại** trên thanh trên hoặc nhấn **Ctrl + Enter** để dịch lại trang tiếng Việt đang đọc hoặc toàn bộ tài liệu từ PDF gốc. Trong từ điển, nút **Dịch lại tài liệu này** mở cùng lựa chọn và chọn sẵn toàn bộ tài liệu.

App dùng chế độ của bản đang mở, kể cả khi bạn vừa đổi cài đặt cho PDF mới. Các trang cũ vẫn đọc được trong khi chờ. Mặc định, app giữ từng đoạn bạn đã sửa và dùng bộ nhớ của tài liệu cho đoạn trùng nguyên văn. Chọn **Dịch lại cả các đoạn đã hiệu đính** nếu muốn thay cả phần sửa tay trong phạm vi đã chọn. Ghi chú, tô sáng và dấu trang vẫn được giữ.

Với bản quét, phông hiếm, công thức, biểu đồ hoặc đoạn vắt qua hai cột, có thể cần sửa lại. Chất lượng văn phong và nghĩa của thuật ngữ phụ thuộc vào ngữ cảnh. Tài liệu y khoa cần người có chuyên môn kiểm tra trước khi sử dụng cho mục đích chuyên môn.

## Dữ liệu cục bộ

Bản chạy thử nằm ở `%LOCALAPPDATA%\Programs\SongNgu`. Dữ liệu nằm tại `%LOCALAPPDATA%\SongNgu\library`, gồm bản sao PDF, chữ trích xuất, bản dịch, hiệu đính và ghi chú. Các tài liệu này không mã hóa riêng. Xóa tài liệu trong thư viện sẽ xóa bản sao và ghi chú trong app, giữ nguyên tệp gốc. App chạy bằng Edge trong cửa sổ riêng, kết nối với máy chủ cục bộ trên 127.0.0.1. Đóng cửa sổ vẫn để công việc dịch tiếp tục, kể cả các yêu cầu có phí. Để dừng, chọn nút tạm dừng trước khi đóng. Khi hết việc, máy chủ tự thoát sau khoảng hai phút không hoạt động.

## Phát triển

Mã ứng dụng nằm trong `songngu/`. Thư mục `scripts/` chứa công cụ phát triển, còn `installer/` chứa quy trình dựng bộ cài Windows.

Từ thư mục gốc của kho mã, dùng PowerShell trên Windows với Python 3.12 x64 và uv. Chạy các lệnh sau để cài thư viện, tải mô hình dịch đã ghim phiên bản và chuẩn bị trình khởi chạy Windows.

```powershell
uv venv --python 3.12 .runtime
uv pip install --python .runtime/Scripts/python.exe -r requirements.txt
.\.runtime\Scripts\python.exe scripts/fetch_model.py
.\.runtime\Scripts\python.exe -m installer.distribution --prepare-runtime .runtime
.\.runtime\Scripts\pythonw.exe -m songngu.desktop
```

Tệp mô hình khoảng 435 MB được tải một lần và xác minh SHA-256. Dữ liệu OCR tiếng Anh đi kèm từ [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast). Đặt `SONGNGU_DATA` khi cần thư viện riêng cho phát triển. Trình khởi chạy kiểm tra loại tệp thực thi để tránh mở thêm Terminal khi mở ứng dụng.

```powershell
uv pip install --python .runtime/Scripts/python.exe pytest httpx
.\.runtime\Scripts\python.exe -m pytest tests -q
```

Để kiểm tra thêm giao diện trên Microsoft Edge, cài Playwright rồi chạy `tests/ui_smoke.py`. Kịch bản dùng thư viện tạm và mô phỏng phản hồi API.

```powershell
uv pip install --python .runtime/Scripts/python.exe playwright
.\.runtime\Scripts\python.exe tests/ui_smoke.py
```

Xem [mô hình](docs/model.md), [dàn trang](docs/layout.md) và [sách mẫu](docs/sample.md). Biểu tượng Lucide, dữ liệu Tesseract và mô hình dịch có giấy phép riêng trong các thư mục `web`, `tessdata` và `models`.

Xem [cách tạo và kiểm tra bộ cài Windows](installer/README.md) và [giấy phép các thành phần](installer/THIRD-PARTY.md). Quy trình dựng dùng danh sách tệp cho phép. Khóa, tệp phiên, PDF riêng, bộ nhớ dịch, từ điển cá nhân, ghi chú và dữ liệu thử đều nằm ngoài bộ cài.

Xem [kiến trúc](docs/engineering/architecture-overview.md), [kiểm tra chất lượng](docs/engineering/code-quality.md) và [báo cáo refactor](docs/engineering/refactoring-report.md) để phát triển và kiểm chứng thay đổi.
