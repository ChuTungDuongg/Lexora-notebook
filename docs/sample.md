# Tài liệu mẫu Light and Color

`sample.pdf` gồm ba trang tiếng Anh về ánh sáng và màu sắc. Văn bản và hình minh họa được tạo riêng cho ứng dụng. Tệp không chứa nội dung sách Learning Radiology hay bản dịch tiếng Việt có sẵn.

| Trang | Nội dung | Điểm cần kiểm tra khi dịch |
|---|---|---|
| 1 | Lăng kính và sự phối màu ánh sáng | Phân biệt tên chương và tiêu đề lớn, tách đúng hai cột, giữ riêng từng chú thích. |
| 2 | Bước sóng | Giữ biểu đồ ba đường sóng và chú thích bên dưới. |
| 3 | Độ tương phản | Giữ nguyên màu hai ô vuông, vị trí đoạn văn và khung bài tập. |

Để tạo lại tài liệu, mở PowerShell trong thư mục `SongNgu` và chạy lệnh dưới đây. Lệnh ghi đè `sample.pdf` trong chính thư mục này.

```powershell
.\.runtime\Scripts\python.exe scripts/make_sample.py
```

Trình tạo sử dụng PyMuPDF và các phông Segoe UI, Segoe UI Bold, Times New Roman có trên Windows. Tất cả hình vẽ đều là đồ họa vector. Mục lục PDF có ba mục liên kết đến từng trang. Văn bản có thể chọn và sao chép, nên mẫu này không kiểm tra nhận dạng chữ trên bản quét.
