# Dịch tiếng Anh sang tiếng Việt trên máy

Song Ngữ dùng mô hình [VinAI Translate](https://github.com/VinAIResearch/VinAI_Translate)
bản [CTranslate2 INT8 do handez911 chuyển đổi](https://huggingface.co/handez911/vinai-translate-en2vi-ct2-int8/tree/523d4253d487a16959a0eeccc956abc5f6713259).
Tệp từ vựng SentencePiece trùng SHA-256 với [bản en2vi-v2](https://huggingface.co/vinai/vinai-translate-en2vi-v2).
Kho chuyển đổi không ghi phiên bản trọng số gốc. Mô hình gốc dùng
[GNU AGPL v3](https://github.com/VinAIResearch/VinAI_Translate/blob/main/LICENSE).
Bản sao giấy phép đi kèm ở `models/LICENSE.txt`.

Nguyen và cộng sự (2022), [A Vietnamese-English Neural Machine Translation System](https://www.isca-speech.org/archive/interspeech_2022/nguyen22e_interspeech.html), INTERSPEECH 2022.

Mô hình chạy trên CPU với CTranslate2 và SentencePiece, chiếm khoảng 435 MB trên đĩa.
Không cần tài khoản hay kết nối mạng để dịch khi đã có thư mục `models`.
Nếu bị thiếu tệp, chạy `python scripts/fetch_model.py` từ thư mục mã nguồn với Python 3.12.
Trình tải kiểm tra SHA-256 của gói và từng tệp trước khi cài đặt.

Bản dịch tự động có thể sai nghĩa, đặc biệt với câu thiếu ngữ cảnh, thuật ngữ,
từ viết tắt và chữ nhận dạng từ bản quét. Hệ thống giữ nguyên một số chuỗi
như mã, đường dẫn hoặc câu mà bản dịch làm sai số liệu sau khi thử lại.
Luôn đối chiếu với cột tiếng Anh trước khi dùng thông tin chuyên môn.
