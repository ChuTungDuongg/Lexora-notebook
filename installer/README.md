# Dựng Song Ngữ Notebook 1.2.0 cho Windows x64

Dùng PowerShell ở thư mục gốc của kho trên Windows x64, Python 3.12 x64 có thư mục Include và libs, uv và Node.js có npm. Bản dựng đã kiểm tra sử dụng Python 3.12.13. Các thư mục tmp và output chỉ dành cho bản dựng cục bộ.

```powershell
uv venv --python 3.12 .runtime
$py = '.runtime\Scripts\python.exe'
uv pip install --python $py -r requirements.txt
uv pip install --python $py cython==3.2.9 ziglang==0.13.0 pyinstaller==6.22.3
npm.cmd install --prefix tmp/build-tools --no-save --no-audit --no-fund esbuild@0.25.12
& $py fetch_model.py
& $py installer/build_release.py
& $py installer/test_release.py tmp/release/dist/SongNgu/SongNgu.exe
& .\installer\Build-Wizard.ps1
& .\installer\Test-Wizard.ps1
& $py installer/archive.py
```

Cython và Zig biên dịch các mô-đun ứng dụng thành phần mở rộng Windows x64. esbuild thu gọn JavaScript và CSS trước khi nhúng chúng vào mô-đun giao diện. PyInstaller đóng gói bộ chạy, lệnh stage thêm tài nguyên từ danh sách cho phép. Không phát hành thư mục tmp. Thư viện cá nhân, khóa OpenAI và các tệp phát triển nằm ngoài bộ cài. Mã giao diện đã thu gọn vẫn có thể được đọc khi ứng dụng chạy.

Trình kiểm thử khởi động ứng dụng với hồ sơ Windows giả lập trong thư mục tạm, kiểm tra dịch ngoại tuyến, OCR, xem trước và xuất PDF. Để kiểm tra bộ cài, dùng một thư mục thử hoàn toàn mới cùng các tham số `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /NOICONS /ISOLATEDTEST=1 /DIR="đường dẫn tuyệt đối"`. Chạy lại trình kiểm thử trên SongNgu.exe vừa cài, sau đó chạy unins000.exe tại đúng thư mục thử với `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART`.

Nếu có `output/SongNgu-Setup-1.1.0-x64.exe` từ lần phát hành trước, `Test-Wizard.ps1` cài bản đó vào thư mục tạm có dấu tiếng Việt, tạo và hiệu đính tài liệu thử rồi cập nhật tại chỗ. Kịch bản kiểm tra dữ liệu, nhập ZIP vào hồ sơ mới, từ chối thư mục không hợp lệ, tệp đang dùng và hạ phiên bản. Dùng `-FreshOnly` để kiểm tra cài mới riêng. Các lần thử đều cách ly với hồ sơ thật.

Giữ nguyên AppId và vị trí thư viện khi nâng cấp. Wizard nhận diện bản 1.1.0 đã phát hành qua SHA-256 của SongNgu.exe vì bản đó chưa lưu số phiên bản. Từ 1.2.0, bộ cài ghi tệp SongNgu.version vào thư mục ứng dụng.

Tạo ZIP từ commit đã đẩy lên GitHub. Tệp hướng dẫn đi kèm chứa đường dẫn đến phiên bản mã nguồn tương ứng. Xem [thông báo thành phần và giấy phép](THIRD-PARTY.md). Bộ cài chưa được ký mã.
