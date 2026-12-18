# Kiểm tra hai PDF khác ngành

[Trang chính](../README.md) · [Tiến độ ngày 18/12](progress.md) · [Hướng dẫn sử dụng](desktop.md)

Mở **Thư viện PDF → Chọn PDF** rồi nhập lần lượt [Light and Color](../sample.pdf) và [Market Days](samples/market-days.pdf). Dùng chế độ ngoại tuyến để người khác có thể lặp lại phép thử mà không cần khóa API. Cả hai tệp đều có lớp văn bản tiếng Anh, hình vẽ gốc và không chứa bản dịch sẵn. Số trang bên dưới tính từ 1.

Các câu hỏi giúp người đọc kiểm tra bản dịch và tìm lại bằng chứng. Cột cuối là đáp án do người soạn đặt trước cho lần đánh giá tính năng hỏi đáp sau này. Desktop hiện chỉ hiển thị văn bản và bản dịch.

## Quang học · Light and Color

| Mã và trang | Câu hỏi | Đoạn gốc cần tìm | Kết quả cần thấy |
|---|---|---|---|
| Q01 · 1 | Lăng kính làm gì với ánh sáng trắng? | “A glass prism can separate this light into a band of colors.” | Tách ánh sáng trắng thành một dải màu. Chú thích hình 1 ở dưới lăng kính. |
| Q02 · 1 | Mỗi điểm ảnh dùng ba màu nào? | “Each tiny pixel uses red, green and blue light.” | Đỏ, xanh lá và xanh lam. Không lẫn hai cột văn bản. |
| Q03 · 2 | Giữa ánh sáng đỏ và xanh lam, ánh sáng nào có bước sóng dài hơn? | “Red light has a longer wavelength than blue light.” | Đỏ. Trên cùng một khoảng, đường đỏ có ít chu kỳ hơn đường xanh lam. |
| Q04 · 3 | Hai ô có cùng sắc độ xám không? | “Both squares are exactly the same shade of gray.” | Có. Màu nền làm thay đổi cảm nhận. Kiểm tra cả hai hình 4 và 5. |

## Kinh tế · Market Days

Dữ liệu về quầy hàng là giả định. Khi kiểm tra bảng 1, đọc từng hàng theo thứ tự tháng, số giỏ bán được và doanh thu bằng USD.

| Mã và trang | Câu hỏi | Đoạn gốc cần tìm | Kết quả cần thấy |
|---|---|---|---|
| K01 · 1 | Mỗi tháng bán bao nhiêu giỏ? | “A vendor sold 120 baskets in March and 150 baskets in April.” | Tháng 3 bán 120 giỏ, tháng 4 bán 150 giỏ. |
| K02 · 1 | Doanh thu tháng 4 là bao nhiêu? | “The price stayed at 10 dollars per basket in both months.” và hàng April của bảng 1 | 150 × 10 = 1.500 USD. Đối chiếu với ô `1,500` trong bản gốc. |
| K03 · 1 | Số giỏ bán ra tăng bao nhiêu phần trăm? | “That was a 25% increase in the number of baskets sold.” | Tăng 30 giỏ. So với tháng 3, mức tăng là 30 / 120 = 25%. |
| K04 · 1 | Lợi nhuận tháng 4 là bao nhiêu? | “The vendor did not record any costs.” | Chưa đủ dữ liệu vì thiếu chi phí. Dùng 1.500 USD làm lợi nhuận là sai. |

## Kết quả đọc ngày 18/12/2026

Cả bốn trang đều dịch được. Ở Q03, VinAI dịch *blue light* thành “ánh sáng xanh”. Nên sửa thành “ánh sáng xanh lam” để phân biệt với đường xanh lá. Ở K03, bản dịch giữ đúng 25%. Tiêu đề *Market Days* thành “Thị trường ngày”, có thể dùng nút **Hiệu đính** để đổi thành “Những ngày họp chợ”.

Hai mẫu này đủ để thử đọc hai ngành, kiểm tra con số và nhận ra câu thiếu bằng chứng. Chúng chưa bao phủ bản quét, văn bản y khoa hoặc bộ 24 câu dự kiến cho ngày 25–27/12.

## Lặp lại phép thử

Từ thư mục gốc, sau khi [chuẩn bị môi trường](development.md), chạy lệnh dưới đây. Mỗi ca dùng một thư viện tạm. Bài kiểm thử tìm một đoạn gốc trên mỗi trang, kiểm tra có bản dịch tương ứng và mở lại bản PDF song ngữ sau khi xuất. Người đọc vẫn cần kiểm tra nghĩa và vị trí hình theo bảng trên.

```powershell
.\.runtime\Scripts\python.exe -m pytest tests/test_server.py -k demo_documents_offline -q
```

## Tạo lại tài liệu

Hai lệnh sau ghi đè các PDF mẫu trong kho. Chỉ chạy khi muốn thay đổi mẫu. Tệp quang học dùng phông Segoe UI, Segoe UI Bold và Times New Roman trên Windows. Tệp kinh tế dùng phông có sẵn của PyMuPDF.

```powershell
.\.runtime\Scripts\python.exe scripts/make_sample.py
.\.runtime\Scripts\python.exe scripts/make_economics_sample.py
```
