"""Create the shareable ZIP, with no development or private files."""
from hashlib import file_digest
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZIP_STORED


root = Path(__file__).resolve().parents[1]
output = root / "output"
setup = output / "SongNgu-Setup-1.2.0-x64.exe"
archive = output / "SongNgu-1.2.0-Windows-x64.zip"
commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
source = f"https://github.com/ChuTungDuongg/SongNgu-Notebook/tree/{commit}"
with setup.open("rb") as binary:
    digest = file_digest(binary, "sha256").hexdigest()

guide = f"""SONG NGỮ NOTEBOOK 1.2.0 · Windows x64

CÀI MỚI HOẶC CẬP NHẬT TỪ 1.2.0

Nếu đã cài Song Ngữ từ 1.2.0, hãy dùng cùng tài khoản Windows, chờ dịch xong hoặc
tạm dừng rồi đóng ứng dụng. Dùng bộ cài cùng phiên bản hoặc mới hơn để cập nhật tại chỗ.

1. Giải nén ZIP và chạy {setup.name}.
2. Để cập nhật, kiểm tra thư mục gợi ý hoặc bấm Duyệt... rồi chọn thư mục cũ
   chứa SongNgu.exe. Nếu ứng dụng vẫn chạy ngầm, đợi khoảng 2 phút rồi thử lại.
   Để cài mới, chọn thư mục trống. Thư viện cá nhân được lưu riêng.
3. Mở Song Ngữ Notebook từ menu Bắt đầu hoặc lối tắt trên màn hình.

CHUYỂN SÁCH GIỮA HAI MÁY

1. Từ bản 1.2.0, vào Thư viện PDF → Sao lưu và khôi phục. Chọn các sách muốn
   chuyển rồi nhấn Xuất ZIP. Tạm dừng sách đang dịch trước khi sao lưu.
2. Trên máy nhận, mở Sao lưu và khôi phục → Khôi phục → Chọn tệp ZIP.
   Chọn tệp sách đã xuất và nhấn Khôi phục. ZIP bộ cài chỉ dùng để cài ứng dụng.
3. Sách trùng được bỏ qua. Có thể đọc ngay các trang đã dịch mà không cần API.
   Sách dịch dở sẽ tạm dừng cho đến khi bạn chọn tiếp tục.

Tệp sao lưu không mã hóa, có cả PDF gốc, hiệu đính và ghi chú. Hãy giữ tệp
ở nơi an toàn. Khóa API và từ điển chung của máy không được đưa vào bản sao lưu.

DỊCH TÀI LIỆU MỚI

1. Chọn PDF tiếng Anh. Ứng dụng mặc định dịch trên máy và có sẵn mô hình ngoại tuyến.
2. Nếu muốn dịch bằng OpenAI, hãy kết nối bằng khóa API của bạn trước khi chọn PDF.
   Văn bản sẽ được gửi cho OpenAI và có thể phát sinh phí trên tài khoản của bạn.
   Không gửi dữ liệu nhận dạng người bệnh. Luôn đối chiếu bản dịch y khoa với bản gốc.

Bộ cài chưa có chữ ký số. Kiểm tra nguồn nhận tệp trước khi chạy.
SHA-256 của bộ cài
{digest}

Xem thông báo giấy phép trong thư mục _internal của ứng dụng, tệp THIRD-PARTY.md.
Mã nguồn và hướng dẫn dựng tương ứng
{source}
"""
tmp = archive.with_suffix(".zip.part")
with ZipFile(tmp, "w", compression=ZIP_STORED) as bundle:
    bundle.write(setup, setup.name)
    bundle.writestr("HUONG-DAN.txt", guide.replace("\n", "\r\n").encode("utf-8-sig"))
with ZipFile(tmp) as bundle:
    if bundle.namelist() != [setup.name, "HUONG-DAN.txt"] or bundle.testzip():
        raise ValueError("ZIP verification failed")
    with bundle.open(setup.name) as binary:
        if file_digest(binary, "sha256").hexdigest() != digest:
            raise ValueError("Installer mismatch")
tmp.replace(archive)
print(archive, archive.stat().st_size)
print("Setup SHA-256", digest)
