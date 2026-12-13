"""Create the shareable ZIP, with no development or private files."""
from hashlib import file_digest
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZIP_STORED


root = Path(__file__).resolve().parents[1]
output = root / "output"
setup = output / "SongNgu-Setup-1.1.0-x64.exe"
archive = output / "SongNgu-1.1.0-Windows-x64.zip"
commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
source = f"https://github.com/ChuTungDuongg/SongNgu-Notebook/tree/{commit}"
with setup.open("rb") as binary:
    digest = file_digest(binary, "sha256").hexdigest()

guide = f"""SONG NGỮ NOTEBOOK 1.1.0 · Windows x64

1. Giải nén ZIP. Chạy {setup.name} và làm theo hướng dẫn.
2. Mở Song Ngữ Notebook từ menu Bắt đầu hoặc lối tắt trên màn hình.
3. Chọn PDF tiếng Anh. Ứng dụng mặc định dịch trên máy và có sẵn mô hình ngoại tuyến.
4. Nếu muốn dịch bằng OpenAI, hãy kết nối bằng khóa API của bạn trước khi chọn PDF.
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
