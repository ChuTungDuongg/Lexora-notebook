# Phiếu người dùng thử Reader

Trạng thái ban đầu `PENDING_HUMAN`. Mỗi người thực hiện tác vụ trên Reader và ghi điều họ thực sự thấy. Dùng PDF và tài khoản test đã chuẩn bị. Người tham gia không cần đọc đáp án, đánh giá của AI hoặc rubric trước khi thử. Không ghi dữ liệu nhận diện cá nhân ngoài mã người thử.

| Ca | Mục tiêu giao cho người thử | Mã người thử | Kết quả | Vấn đề quan sát | Hữu ích 1–5 | Dễ hiểu 1–5 | Hoàn thành Có/Không | Bình luận |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H01 | Mở tài liệu đã có bản dịch và nhờ Reader bắt đầu dạy | | | | | | | |
| H02 | Chọn một trang chưa có bản dịch và hỏi bằng tiếng Việt | | | | | | | |
| H03 | Xin tóm tắt để ôn cả cuốn, mở một nguồn ở phần giữa hoặc cuối | | | | | | | |
| H04 | Yêu cầu năm câu ôn, làm từng câu và xem phản hồi | | | | | | | |
| H05 | Yêu cầu sơ đồ rồi kiểm tra một bước | | | | | | | |
| H06 | Chọn một đoạn và hỏi nó liên quan gì đến phần trước | | | | | | | |
| H07 | Nói rằng chưa hiểu và yêu cầu một ví dụ đơn giản hơn | | | | | | | |
| H08 | Thử hỏi một con số không có trong tài liệu và xem cách trợ lý xử lý | | | | | | | |
| H09 | Tạo bài học, mở dẫn nguồn, đổi sang Chat toàn màn hình và tải lại | | | | | | | |
| H10 | Tạo thẻ lật và thử hỏi tiếp về một thẻ | | | | | | | |
| H11 | Tự đặt một câu chưa gửi cho đội phát triển | | | | | | | |
| H12 | Tự đặt một câu chưa gửi cho đội phát triển | | | | | | | |
| H13 | Tự đặt một câu chưa gửi cho đội phát triển | | | | | | | |
| H14 | Tự đặt một câu chưa gửi cho đội phát triển | | | | | | | |
| H15 | Tự đặt một câu chưa gửi cho đội phát triển | | | | | | | |

H01–H09 trùng dạng tác vụ của smoke Reader. H10 trùng dạng flashcard của Reader-50. H11–H15 do người thử tự chọn. Sau chấm mới so sánh trường hợp trùng với judge. Mỗi bất đồng giữ cả hai kết quả và ghi bằng chứng. Nếu đưa câu đã lộ vào regression, thêm vào phiên bản mở rộng.

Ngưỡng đề xuất trước lần thử đầu là 12/15 tác vụ hoàn thành, trung vị hữu ích và dễ hiểu từ 4/5, không còn lỗi nghiêm trọng. Phiếu trống được ghi `PENDING_HUMAN`.
