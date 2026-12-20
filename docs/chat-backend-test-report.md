# Lexora · Kiểm tra kỹ thuật backend

## Hồi quy luồng thiếu căn cứ và mô phỏng

81 kiểm thử trong `test_chat_grounded.py`, `test_chat_responses.py` và `test_chat_lesson.py` đạt với PostgreSQL thử nghiệm. Kiểm thử mới xác nhận câu hỏi làm rõ chỉ trích cụm từ xuất hiện trong yêu cầu, giữ trạng thái thiếu căn cứ và không phát dữ kiện do mô hình sinh ngoài nguồn.

Trong vòng hồi quy 5 ca có 5 lần gọi Luna và 18.516 token khớp giữa provider và ledger. Cả 5 ca có đủ phản hồi và phân tích được đầu ra. Ca dùng sandbox có đúng đề xuất, thao tác xác nhận, kết quả thực thi và nội dung tải lại sau thao tác. Chrome hiển thị và tương tác được với biểu đồ sinh sau khi chạy, đạt 1/1 khối quan sát. Điểm chất lượng nội dung nằm trong [báo cáo đánh giá AI](chat-ai-evaluation.md).

Lượt đủ 300 ca thu 634 phản hồi và đối soát 2.675.893 token. Chrome thao tác được với 96/96 khối đã tạo, còn một ca không sinh khối mà người dùng yêu cầu. Hành vi hiển thị theo yêu cầu vì vậy chỉ đạt 29/30 ca. Hai dấu hiệu khác được ghi riêng là 59/60 lần chọn công cụ và 44/45 thao tác sau xác nhận hoặc từ chối. Xác nhận cuối của lượt chạy bị chặn do Git HEAD thay đổi. Kết quả kiểm tra từ hồ sơ đã lưu chỉ dùng để tìm lỗi.

Đợt thử đầu của bản sửa tiếp theo gặp lỗi đặt trước token ở 4/5 ca khi chạy song song. Hồ sơ lỗi được giữ nguyên. Đợt thử riêng chạy tuần tự có 9 phản hồi Luna, 40.370 token đã đối soát và đủ 5/5 ca. Đề xuất tra cứu được giữ qua các lượt và hủy thành công sau thao tác từ chối. Sơ đồ luồng hiển thị, bấm được trong Chrome. Ca giao dịch chưa xác nhận chọn đúng hành động cần kiểm tra. Chấm ngữ nghĩa của đợt này đang chờ hạn mức Codex.

### Kiểm chứng dialogue-20

82 kiểm thử backend đạt với PostgreSQL thử, gồm kiểm tra rằng một câu hỏi thiếu dữ kiện và chưa rõ đối tượng không tự biến thành phép so sánh. Khi người dùng yêu cầu so sánh rõ, trình kiểm chứng vẫn giữ hai số đo và trích dẫn tương ứng.

Lượt mới hoàn tất 300/300 ca trên commit cố định `5302043`. Đã đối soát 634 lượt Luna và 2.752.634 token, không có giao dịch chưa rõ. Chrome hiển thị và thao tác được 98/98 khối. Các chỉ tiêu quan sát gồm 30/30 ca giao diện chính, 30/30 ca bộ nhớ, 59/60 ca đủ bằng chứng bắt buộc, 56/60 ca chọn đúng hành động và 44/45 ca thực thi sau thao tác người dùng. Kết quả nội dung và bất đồng ở lượt chấm lặp được ghi riêng trong báo cáo AI.

## Quan sát trên DEV v4

300 danh tính tổng hợp, 630 lượt gọi Luna, 974.713 token đầu vào gồm 691.165 token được ghi nhận từ cache, 189.423 token đầu ra. Tổng 1.164.136 token khớp sổ 630 giao dịch, không còn giao dịch chưa rõ chi phí. Thời gian 262,7 giây. Mã ứng viên không thay đổi trong lượt chạy. Lượt này dùng trần 1.500.000 token. Trọng tài dùng quota ChatGPT riêng, không gọi Luna để chấm.

| Kiểm tra bằng quan sát | Kết quả |
|---|---|
| Trạng thái bộ nhớ trước và sau theo kịch bản | 30/30 |
| Tài khoản khác không mở được cuộc trò chuyện | 30/30 |
| Đề xuất công cụ đúng lựa chọn cho phép | 60/60 |
| Khớp tham số, thực thi hoặc từ chối theo kịch bản | 45/45 |
| Hai dòng bằng chứng yêu cầu xuất hiện trong trích dẫn mở lại | 59/60 |
| Khối giao diện đã sinh | 10 quy trình, 10 kim tự tháp, 10 biểu đồ tham số |

MCP chạy với dữ liệu thư mục cục bộ. Neon đã kiểm tra trên trình duyệt 30/30 khối v4 ở lượt trả lời đầu tiên. Cả 30 hiển thị và nhận thao tác. Các lượt chỉnh sửa tiếp theo chưa được kiểm đủ. Trong v4, bộ chạy chuyển tham số đề xuất sang hội thoại khác để đo thực thi. Bằng chứng đó chưa xác nhận người dùng có thể bấm đề xuất ngay trong hội thoại gốc.

## Bài học tương tác sau v4

Bản xem trước trên cổng 3126 dùng mô phỏng. Đã thử cả bốn phần trong Chat tạm. Khi chọn gây lỗi ở Integration Test, trạng thái đổi từ 4/4 sang 3/4 và chặn gộp. Khôi phục đưa trạng thái về 4/4. Chọn E2E làm đổi ví dụ. Bấm điểm 1, 2, 4, 8 worker cho kết quả tương ứng 26, 14, 8, 5 phút. Bài tập giải thích được cả đáp án sai và đúng, nút ôn lại mở tầng 2. Đặt lại bài học giữ nguyên trích đoạn đang soạn. Ở khung 390 px, chiều rộng trang đo được là 390 px. Đã ẩn huy hiệu chờ của Next.js trong bản phát triển. Chrome xác nhận điểm giữa nút ảnh bấm được ở chiều rộng 390 px.

Đã đối chiếu lượt gửi sau khi chọn 4 worker với bản ghi máy chủ. Lượt này tham chiếu khối `lesson` phiên bản 1, giá trị `workers_4`, dù biểu đồ đã đặt lại về 2 worker. Chế độ mô phỏng chỉ xác nhận luồng dữ liệu. Lượt thử Luna độc lập được ghi riêng trong [báo cáo AI](chat-ai-evaluation.md). Sau khi Neon hết hạn mức, Codex tiếp quản theo yêu cầu của chủ dự án. TypeScript, ESLint và bản dựng Next.js đều qua. Kiểm tra lần này gồm 28 tình huống tích hợp, 11 kiểm tra điều hướng và thương hiệu, 30/30 khối dựng lại, cùng hai luồng tự động mới cho bài học và đề xuất công cụ. Xem [hướng dẫn chạy](chat-v1-neon-handoff.md).

Tệp `scripts/chat_trace.py` dành cho lượt DEV tiếp theo giữ quan hệ giữa từng khối với trích dẫn mở lại, kiểm tra thứ tự tài liệu và trang, và tạo yêu cầu từ đề xuất mới nhất của chính hội thoại. Đây là lớp thu thập dữ liệu được kiểm thử riêng. Chưa kết nối vào bộ chạy v4 đã đóng băng.

## Đối chiếu chi phí thử PDF

Hai lượt gồm 60 câu mỗi lượt, dùng Luna thật với tổng lần lượt 140.811 và 141.138 token. Cả 120 giao dịch khớp sổ và không có giao dịch chưa xác định. Mỗi lượt ghi riêng phiên bản mã và kế hoạch trước khi chạy. Kiểm tra lại ca trượt tốn thêm 2.941 token. Tổng 284.890 token. Trọng tài dùng hạn mức ChatGPT, không gọi Luna chấm bài.

## Hồi quy

Đã chạy 118 kiểm thử Chat, kể cả trình chấm, điều kiện khóa, quan sát dữ liệu, bảo vệ quota, trích đoạn tương tác và xác nhận đề xuất. Cả 118 đạt. Hai kiểm tra riêng của bộ đối chiếu PDF và kiểm tra khôi phục trích dẫn bổ sung sau đó đều đạt. Đây là kết quả kỹ thuật. Đã chạy các nhóm trong quy trình PostgreSQL của dự án trên Windows, gồm Day 02–09 và Chat. Có 671 kiểm thử đạt, 2 bỏ qua trong 612 giây. Các ca bổ sung sau khi khởi chạy bộ này được kiểm riêng như trên. Lượt 24 ca tách riêng trước đây có 18 câu được trả lời, 6/6 câu âm từ chối và 29 lần mở nguồn. Cần xác nhận lại trên phiên bản dự thi.

Vòng thử v3 đầu tiên khớp 30.095 token, 19 lượt gọi và một lỗi INVALID_RESPONSE. Sau sửa, cùng bộ 10 ca thực hiện 20 lượt với 35.674 token, không có lỗi đó. Xem [đánh giá chất lượng AI](chat-ai-evaluation.md) để biết kết quả chấm mù.

## Kiểm tra bài tập trong hội thoại

Đã chạy 126 kiểm thử chat trên PostgreSQL thử nghiệm sau khi thêm bài điền khuyết có nguồn. Bao gồm kiểm quyền sau thu hồi, ràng buộc đoạn dịch, chặn phương án không có trong nguồn, hỏi lại theo đáp án và giới hạn so sánh giữa hai bản đo. Tất cả đạt. Đây là kết quả kiểm tra kỹ thuật.

Chrome đã xác nhận chọn đáp án, thử lại, gửi trích đoạn đúng phiên bản, đổi sang hội thoại mới và tải lại. Trong demo Reader dùng tệp riêng, thao tác chọn đáp án, chuyển sang Chat AI toàn màn hình và đối chiếu nguồn không tạo thêm lượt gửi. Không ghi dữ liệu tài liệu vào báo cáo.

## Bổ sung sau DEV v5

Đã chạy lại toàn bộ 132 kiểm thử chat trên PostgreSQL cục bộ với dialogue-14. Tất cả đạt. Kiểm tra kiểu và Ruff đạt cho phần backend đã thay đổi. TypeScript, lint và bản dựng Next.js đạt. Luồng QA chạy trên cổng 3127 và 8127 để tách khỏi bản demo. Chrome đạt 29 kiểm tra tích hợp, gồm thay số tác vụ, đặt lại biểu đồ, giữ đúng giá trị khi hỏi tiếp và không tự tạo lượt. Chế độ kiểm tra bài học xác nhận đổi sang hội thoại mới không kéo theo trích dẫn cũ.

Trong vòng dialogue-13, trình duyệt đã mở và thao tác được với 90 khối thực tế, gồm 33 câu trắc nghiệm, 20 biểu đồ, 19 quy trình và 18 tháp. Một ca thiếu hẳn khối cần thiết nên chỉ 29/30 ca giao diện đầy đủ. Bản thử dialogue-14 cho 35 khối trắc nghiệm trong 30 hội thoại giảng dạy, 35/35 khối thao tác được. Kết quả hiển thị không đánh giá kiến thức hay độ đúng của lời giải.

## Dialogue-15 đến dialogue-17

- Dialogue-15 bổ sung đường đi giữa các bước và mô tả hai tham số của biểu đồ. Lần chạy đầu phát hiện lỗi khi khôi phục biểu đồ từ sandbox. Giá trị ban đầu đã lấy 2 worker rồi mới đổi thanh trượt, khiến bản ghi tính toán khác khối hiển thị. Sau khi truyền số worker trước khi tính, 152/152 kiểm thử chat đạt. Kiểm tra hồi quy đối chiếu cả tổng phút và hai thành phần.
- Dialogue-16 tách giới hạn 240 ký tự của phương án khỏi nhãn ngắn của sơ đồ và đoạn trích tài liệu. Hạn mức đầu ra cho hội thoại văn bản không gắn tài liệu hoặc ảnh tăng từ 1.600 lên 2.800 token. Đặt trước token theo đúng giới hạn của yêu cầu. Ngân sách tổng vẫn áp dụng. Đã chạy 155/155 kiểm thử chat thành công.
- Dialogue-17 bổ sung liên kết quay lại bước trước, kiểm tra khả năng đi đến từng bước, kiểm tra tình huống trùng đích và dữ liệu bị ngắt kết nối. Tính số bộ xử lý tối thiểu từ số đợt tối đa còn đủ thời gian sau khi khởi động. Xử lý cả trường hợp không đủ thời gian cho một đợt hoặc số bộ xử lý cần thiết lớn hơn giới hạn thanh trượt. Đã chạy 158/158 kiểm thử chat thành công.
- Neon phụ trách mã giao diện. TypeScript, ESLint và bản dựng Next.js đạt sau cả hai lần cập nhật. Chrome đã thao tác được với 53/53 khối sinh ra ở vòng thử hình ảnh dialogue-15, trong đó có 5 khối phân nhánh. Vòng dialogue-16 có 51/51 khối từ bài hình ảnh và 25/25 khối từ bài giảng dạy thao tác được. Các số này chỉ đếm khối đã sinh ra. Báo cáo AI tính cả hội thoại thiếu khối hoặc bỏ sót yêu cầu.

Vòng thử dialogue-17 hiển thị 57 khối. Lần chạy Chrome đầu tiên ghi nhận 47 khối đạt, 10 khối có đường quay lại bước trước hiện ra nhưng chưa qua kiểm tra tương tác. Khi yêu cầu hiển thị đúng dạng ban đầu và kiểm tra mọi khối đã tạo, có 24/30 hội thoại đạt. Giữ nguyên lần chạy đầu để so sánh. Không suy diễn chất lượng trả lời từ số khối này.

## Kiểm tra SSE và sandbox trong Chrome

Dialogue-19 đạt 166/166 kiểm thử chat trong lần chạy kỹ thuật. Ba kiểm thử hồi quy sau cập nhật luồng SSE kiểm tra tiếp tục theo ID sự kiện, nguồn đã được xác thực và trạng thái tra cứu sau xác nhận. TypeScript, ESLint và bản dựng Next.js thành công. Bài kiểm tra Chrome có kiểm soát đạt 8/8 ở lần chạy lại, gồm đọc sự kiện trước khi kết nối đóng, tiếp tục từ ID đã nhận sau khi rớt mạng, đổi hội thoại dừng luồng cũ, và theo dõi tra cứu sau khi người dùng xác nhận. Bản chạy đầu ghi một lỗi kiểm tra sự xuất hiện của bộ đếm thời gian. Lần chạy lại và bản demo Chrome đều hiển thị bộ đếm.

Kiểm tra qua lớp chuyển tiếp HTTP thực của Next.js phát hiện gzip giữ các khung SSE đến cuối lượt. Phản hồi SSE dùng chỉ thị no-transform để gửi từng bước ngay khi có. Sau sửa, Chrome hiển thị sandbox đang chạy khi server vẫn báo running và luồng SSE chưa đóng. Kết quả sandbox xác nhận 75 lên 90 cuốn là tăng 20%, đúng một lượt thao tác đã xác nhận và không phát sinh lượt gọi nhà cung cấp cho thao tác đó. Câu hỏi và đề xuất trong demo dùng dữ liệu thử, có chờ thêm trong worker thử nghiệm để chụp ảnh. Thời gian chờ này không có trong worker sản phẩm.

Neon đã sửa kiểm tra tương tác đi lùi với sơ đồ. Chrome thao tác lại được 57/57 khối đã sinh ở vòng thử dialogue-17, gồm 10/10 khối có nhánh quay lại. Các số kỹ thuật và ảnh demo không dùng để tính điểm ngữ nghĩa.


Vòng kiểm tra kỹ thuật tiếp theo đạt 168/168 kiểm thử chat. Kiểm tra Chrome với hai biểu đồ lưu theo hợp đồng cũ và mới đều đạt. Biểu đồ mới tính lại tổng khi chỉnh thời gian cho mỗi tác vụ và thời gian khởi động, giữ các giá trị mới trong tham chiếu hỏi tiếp và khôi phục được giá trị ban đầu.


Bộ kiểm thử backend theo danh sách của workflow PostgreSQL chạy trên cơ sở dữ liệu thử nghiệm cục bộ. Kết quả 721 đạt, 2 bỏ qua, 0 lỗi trong 9 phút 50 giây. Danh sách này gồm các kiểm thử chat đã nêu ở trên, nên không cộng các số với nhau. Chất lượng câu trả lời được ghi riêng trong AI Quality Evaluation Report.
