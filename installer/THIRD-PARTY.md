# Lexora 1.2.0 cho Windows x64

## Mã nguồn và giấy phép

Mã của dự án Lexora do Chu Nguyen Tung Duong phát hành theo giấy phép MIT trong `LICENSE`. Các thành phần đi kèm có giấy phép riêng. Khi chuyển bản cài cho người khác, hãy gửi kèm thông báo này cùng đường dẫn tải miễn phí mã nguồn tương ứng với bản phát hành, bao gồm cả kịch bản dựng và cài đặt. Nếu kho riêng tư, người nhận cần quyền đọc kho hoặc một bản sao mã nguồn tương ứng.

- [Kho mã nguồn Lexora](https://github.com/ChuTungDuongg/SongNgu-Notebook) có danh sách phiên bản trong `requirements.txt` và cách lấy mô hình trong `scripts/fetch_model.py`.
- [PyMuPDF](https://github.com/pymupdf/PyMuPDF) 2.2 và [MuPDF](https://github.com/ArtifexSoftware/mupdf) của Artifex xử lý PDF. Artifex cung cấp lựa chọn [GNU AGPL v3 hoặc giấy phép thương mại](https://pymupdf.readthedocs.io/en/latest/about.html#license-and-copyright). Bản phân phối này dùng GNU AGPL v3. Xem toàn văn trong `models/LICENSE.txt`, đặc biệt các mục 5, 6 và 13.
- [VinAI Translate](https://github.com/VinAIResearch/VinAI_Translate) dùng GNU AGPL v3. Bản ngoại tuyến dùng [trọng số INT8 do handez911 chuyển đổi cho CTranslate2](https://huggingface.co/handez911/vinai-translate-en2vi-ct2-int8/tree/523d4253d487a16959a0eeccc956abc5f6713259). Kho chuyển đổi không ghi rõ phiên bản trọng số gốc. Xem `models/README.md` và `models/LICENSE.txt`.

## Thành phần khác

| Thành phần | Giấy phép và thông báo |
| --- | --- |
| [CTranslate2](https://github.com/OpenNMT/CTranslate2/blob/master/LICENSE) | MIT, cùng điều khoản trong `LICENSE`. Copyright (c) 2018- SYSTRAN. Copyright (c) 2019- The OpenNMT Authors. |
| [SentencePiece](https://github.com/google/sentencepiece) và [dữ liệu tiếng Anh của Tesseract](https://github.com/tesseract-ocr/tessdata_fast) | Apache 2.0, toàn văn trong `tessdata/LICENSE`. |
| [Montserrat](https://github.com/JulietaUla/Montserrat) | SIL Open Font License 1.1, xem `fonts/OFL.txt`. |
| [Roboto Condensed](https://github.com/google/fonts/tree/main/ofl/robotocondensed) | SIL Open Font License 1.1, xem `fonts/RobotoCondensed-OFL.txt`. Hai kiểu Regular và Bold được tạo từ phông biến thiên với trọng lượng 400 và 700. |
| [Lucide](https://lucide.dev/) và Feather | ISC và MIT, xem `frontend/desktop/LUCIDE-LICENSE.txt`. |
| Python 3.12 và bộ khởi chạy PyInstaller | Giấy phép Python Software Foundation và các điều khoản đi kèm Python. PyInstaller dùng GPL với ngoại lệ cho ứng dụng đóng gói. |
| FastAPI, fontTools, Pydantic, PyYAML | MIT. |
| Starlette, Uvicorn, NumPy, Pillow và các thư viện phụ thuộc | Xem thông báo bản quyền và giấy phép riêng của từng gói, gồm các thành phần được tích hợp trong thư viện. |

Trong bản cài, các tài nguyên có thể nằm trong thư mục `_internal`. Bản dịch tự động có thể sai. Cần đối chiếu với tài liệu gốc trước khi sử dụng trong công việc chuyên môn.
