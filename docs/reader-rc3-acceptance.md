# Nghiệm thu Reader RC3

RC3 có thể kiểm thử cục bộ tại [Reader](http://127.0.0.1:3135/). Bản chốt nằm trên nhánh `codex/reader-rc3`, dựa trên mốc `ef3feef2`. RC3 mặc định tắt. Kết quả theo từng bản chạy được giữ bên dưới để đối chiếu.

## Kiểm chứng quan hệ số liệu

Trên HEAD cũ, ba câu sai đều được `validate_blocks` đưa vào kết quả khi cả hai hàng được dẫn. Các số tháng và cột được gộp thành một tập, còn phép tính kiểm tra con số trong câu mà không ràng buộc cách gọi chỉ tiêu hoặc chiều thay đổi. Phép chênh lệch sai số học đã bị chặn.

Luna tiếp tục chọn nguồn, cột, hàng, thứ tự so sánh và phần giải thích. Server lấy từng ô từ hàng đã được cấp quyền, kiểm tra cùng cột và tính chênh lệch có dấu bằng số hữu tỉ. Phần số liệu trên Reader được dựng từ nhãn hàng, tiêu đề cột và giá trị nguồn. Phần giải thích có thể xuất hiện dưới dạng claim độc lập với trích dẫn văn bản. Tiêu đề “dollars” giữ nguyên đơn vị nguồn. Một claim bị loại vẫn giữ các phần độc lập đã được xác minh.

Fixture Composition và API Chat dùng PostgreSQL cô lập xác nhận số theo đúng hàng, chiều tăng giảm, hai cột cùng đơn vị, giá trị trùng, thứ tự đảo, phần trăm với gốc bằng 0 và giữ phần nói về chi phí. API fixture đi qua upload, extraction, retrieval, provider fixture, composition và lịch sử được lưu. Các kết luận ngữ nghĩa trong văn bản tự do vẫn cần nghiệm thu nội dung.

## Hành trình

| Hành trình | Bằng chứng | Kết quả |
| --- | --- | --- |
| A. Market Days | Reader, Luna thật, backend `47d5fc63`. Search rồi trả lời với 7 nguồn, 2 lượt gọi, 5.893 token. | Một phần. Đúng 1.200 và 1.500 đô la, bán thêm 30 giỏ, thiếu chi phí để tính lợi nhuận. Citation tháng 3 nhảy đúng dòng trang 1. Thiếu +300 đô la, +25% và lý do giá không đổi. Một claim có mã `CLAIM_NOT_SUPPORTED`. |
| B. Hỏi lại | Backend fixture kiểm tra chờ, choice/text/skip, idempotency và cancel. Browser fixture Reader và Workspace trên bản Neon. | Escape chỉ ẩn, mở lại và chuyển màn hình giữ draft, reload khôi phục card lẫn hai draft, nút hủy riêng đã hoạt động. Chọn rồi bấm đúp chỉ resume một lần. Nhập tự do và bỏ qua hoạt động ở 390 px. Chưa kết luận tình huống mất mạng đúng lúc gửi thành công, chưa thử mới bằng Luna thật. |
| C. Trợ lý học tập | Workspace, Luna thật, backend `47d5fc63`, quiz Light and Color đã lưu. Answer trực tiếp, 1 lượt, 4.348 token. | Một phần. Reload giữ lựa chọn đã nộp, nhận xét đúng lỗi và minh họa bằng giọt nước. Câu hỏi kiểm tra lại chưa xuất hiện. Fixture RC3 xác nhận provider chỉ nhận kết quả đã nộp trong quiz có hai câu. Fixture kế hoạch ôn kiểm tra giới hạn phút và nguồn. |

Hai lượt A/C đầu thuộc digest `47d5fc63`. Trên digest `6597fa9f`, lượt ôn 10 phút đầu chọn search rồi bị giới hạn ngân sách trước lần gọi tiếp theo, đã dùng 2.458 token. Sau grant, câu hỏi ôn tập có nêu rõ khúc xạ và tán sắc đi qua hai lần search rồi answer, dùng 9.619 token. Reader hiện thứ tự học, lý do và lịch 4 + 4 + 2 phút có nguồn. Một phần bổ sung bị loại với `INVALID_SUPPLEMENTAL_CONTENT`; không quan sát được emoji trong nội dung hiển thị. Prompt bàn giao đã nói rõ vị trí nên đặt một emoji trong ví dụ hoặc bước ôn tập. Hành vi sinh emoji trên prompt cuối chưa được kiểm chứng live.

## Hồi quy và ngân sách

- 151 ca Chat, Composition và sổ token đạt trên bản cuối, gồm fixture RC2.1 với RC3 tắt. API thống kê ngày có hồi quy PostgreSQL kiểm tra số đã trừ gói, giữ chỗ, ngày trống, phân quyền và giới hạn số ngày. Ruff và kiểm tra diff đạt. GitHub Actions cho HEAD chưa xác minh được từ host.
- Backend đang chạy tại cổng 8135 với digest `15cafc21`. Frontend Turbopack cổng 3135 trỏ vào backend này. Các cờ RC3 được bật trong môi trường thử. Cờ mặc định của nhánh vẫn tắt.
- Phiên live dùng 22.318 token Luna. Sau khi người dùng cho phép, trần Chat và trần tổng tăng 12.000 token cho lượt thử bổ sung. Ledger môi trường đã dùng 101.294 trên trần tổng 134.922 và đang giữ 14.030 cho dịch. Khả dụng tổng 19.598 token trước reservation từng bước. Trần Chat 133.952, đã dùng riêng Chat 95.716. Không mở Translation Worker.
- Ghi riêng cho Translation. Xác định chính sách giữ nguyên thuật ngữ Attention, Encoder và Decoder, kiểm tra chính tả, viết hoa và cách dùng nhất quán qua các trang. Chưa triển khai hạng mục này.

## Giao diện

Neon triển khai một thẻ nhẹ cho mỗi lượt AI, giờ nằm ở góc trái phía trên ngoài thẻ và các thao tác nằm dưới. Trích dẫn ngắn gắn sát đoạn. Chat Workspace mở danh sách đầy đủ qua panel Nguồn, còn Reader mở PDF từ trích dẫn trong đoạn. Hai lựa chọn tự động mang nhãn Nguồn và Dạng với icon riêng. Vòng hạn mức nằm cạnh model và hiển thị số token theo dữ liệu tài khoản.

Đã kiểm tra trên browser với lịch sử Market Days, gồm liên kết trích dẫn trong đoạn, panel Nguồn, thao tác dưới thẻ, menu bo góc căn theo nút và tooltip hạn mức ở chiều rộng 390 px. Đã rê từ vòng token qua khe lên nút chi tiết và mở trang hạn mức.

[Trang hạn mức](http://127.0.0.1:3135/app?section=account) hiện bảng Dịch vụ và Token đã dùng, biểu đồ 30 ngày và lưới nhiệt 84 ngày. Cả hai biểu đồ nhận token đã trừ gói theo ngày UTC từ sổ kế toán của tài khoản. Browser đã hiển thị 30 cột và 84 ô ngày với dữ liệu đã lưu, trang vừa khung 390 px. Typecheck và ESLint frontend đạt trên bản Neon đã tích hợp.

## Đóng băng RC3

- **Activity và câu trả lời.** Reader và Chat Workspace hiển thị lại đúng hai lần tìm, số nguồn thực tế, trang đã mở và thời gian ghi trên server. Bản Neon bỏ đồng hồ lặp phía trên thẻ, chỉ giữ dòng activity mở rộng được. Backend bỏ tiền tố phân loại và câu báo chung chung, giữ giới hạn bằng chứng trong nội dung và phân loại trong diagnostics. Câu trả lời có cấu trúc chỉ hiển thị sau kiểm chứng.
- **Hoàn tất theo đầu việc.** Luna xác định các phần được yêu cầu. Backend đối chiếu phần sinh ra và phần hợp lệ, giữ các block đã xác minh và cho tối đa một lượt bổ sung nếu còn chỗ trong trần ba lần gọi. Ca hồi quy bao gồm thành công, thiếu reservation và phản hồi bổ sung lỗi. Nội dung đã xác minh vẫn được giữ khi bổ sung thất bại.
- **Market Days.** Lượt `84c2f2f9` hiện +300 đô la nhưng thiếu tỷ lệ và giá. Lượt `41b23932` ghi nhận danh mục đầu việc sai dạng và loại một claim dẫn bảng thiếu ô; phần bổ sung không phục hồi được phần thiếu. Lượt `5edb6669` hiện đúng 1.200 → 1.500, +300 đô la, +25%, tăng 30 giỏ và thiếu chi phí để tính lợi nhuận. Phần nguyên nhân vẫn thiếu chi tiết giá không đổi. Bản chốt hợp nhất các phép tính dùng đúng cùng cặp ô với dòng số gốc lặp, giữ các chỉ tiêu và trích dẫn khác. Đã kiểm thử phần hợp nhất qua Composition và Chat fixture.
- **Hỏi lại.** Fixture Browser xác nhận reload giữ bản nháp, chọn/gửi đúp chỉ resume một lần và mở lại activity sau hoàn thành. API fixture xác nhận hủy trong lúc đang truy xuất không thêm inference. Lỗi mạng đúng lúc submit chưa nghiệm thu end-to-end.
- **Phần còn mở.** P1 là xác minh Tutor nhận xét bài đã nộp và đặt câu hỏi mới, kiểm tra chất lượng đầy đủ ở Market Days, mất mạng khi hỏi lại, adaptive knowledge, hội thoại đổi chủ đề/tài liệu và multi-intent trên ứng viên chốt. Bằng chứng live cũ và kết quả fixture không thay thế kết quả live mới. P2 là cách dàn trang câu trả lời dài và bảng tổng hợp ở RC4. Chưa có P0 đã tái hiện trong các ca kiểm tra cuối; CI của commit chốt do chủ dự án theo dõi.
- **Trạng thái.** GO kiểm thử cục bộ. Merge với cờ tắt được quyết định sau khi CI xanh và chủ dự án chấp nhận các mục P1. NO-GO bật mặc định. Rollback tính năng qua `LEXORA_CHAT_AGENTIC_RAG=0`; migration 011 bổ sung metadata và giữ sự kiện cũ.
- **Ngân sách đợt cuối.** Hai grant có giới hạn, mỗi grant 50.000 token, nâng trần Chat lên 233.952 và trần chung lên 234.922. Ba lượt Luna thật trong đợt này dùng 25.073 token. Ledger chung 126.367 token đã chốt, 14.030 giữ cho dịch, còn 94.525. Không khởi động worker dịch.

## Tiêu chí cho RC4

Ưu tiên câu trả lời nêu kết luận trước, dùng bảng khi giúp đối chiếu nhiều kỳ hoặc chỉ tiêu, giải thích nguyên nhân bằng văn xuôi và ghi ngay dữ kiện nào còn thiếu. Hiển thị công thức khi hữu ích và chỉ dẫn nguồn tại ý cần kiểm chứng. Dùng Market Days như ca nghiệm thu. Với tài liệu ghi “dollars”, giữ đúng đơn vị nguồn khi tài liệu chưa xác định loại tiền. Áp dụng cách trình bày này cho các tài liệu và câu hỏi khác với bố cục riêng của Lexora.
