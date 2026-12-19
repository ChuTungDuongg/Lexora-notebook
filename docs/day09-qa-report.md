# Day 09 · Kiểm chứng trên PostgreSQL và Reader

Nền, phạm vi tệp và lệnh tái lập xem [triển khai](day09-implementation.md). Báo cáo này tách kiểm thử mô phỏng, phản hồi vận chuyển giả lập và lần dùng dịch vụ thật. Mọi lượt thật giới hạn ở Market Days. Không ghi khóa, cookie, dữ liệu riêng hoặc nội dung hội thoại cá nhân vào báo cáo.

## Chỉ số và nguồn

- Hồi quy backend trước lần bổ sung dàn trang có 521 ca đạt và 2 ca symlink Windows bỏ qua. Lần chạy Day 09 đầu có 28 ca đạt. Sau khi bổ sung giao diện, dàn trang, giới hạn và các gợi ý mới, chạy lại nhóm Day 09, dịch Day 06 và Reader Day 07 có 56 ca đạt. Có cảnh báo thư viện TestClient. Không cộng các nhóm chạy trùng nhau. Ruff và mypy đã kiểm tra phần thay đổi.
- Nguồn Day 08 có 22 vị trí đã gắn vào đúng PDF mẫu. D dùng RRF 60, Recall@5 18/18, MRR@10 là tổng nghịch đảo thứ hạng 12,8333 chia 18 bằng 0,71296. Đủ đầu vào bảng 6/6. Khi đo, nhánh C thiếu bản dịch thật của cả hai PDF. Sau đó chỉ Market Days được duyệt để dịch.
- [24 trường hợp mô phỏng](../eval/day09/mock.json) ghi ID nguồn kỳ vọng và thực tế, quyền, trạng thái, nhận định, lượt gửi sau replay, mức giữ, hoàn và thời gian. 18/18 câu có nguồn nhận được câu trả lời. 18/18 nhận định gắn ít nhất một nguồn. 29/29 trích dẫn đã mở, kiểm tra từng vùng theo mã câu và version. 24/26 nhóm nguồn có đủ ID của ít nhất một phương án nhãn. D05 và D12 dùng hai hàng bảng thay cho câu văn M1.4.0 và M1.5.0. Cần đánh giá hai khác biệt này độc lập.
- Tổng trừ mô phỏng 8.295 token. T01 giữ 3.036, chốt 480, trả 2.556, khả dụng từ 194.575 còn 194.095. Cả 18 lượt có phí đều chỉ một lần gửi sau replay. Sáu lượt từ chối có 0 lần gửi.
- Lượt Luna thật đầu tiên cho câu hỏi doanh thu tháng 4 trả 1.500 USD ở hàng April. Ba lượt thật do chủ dự án thử đã chốt 354, 361 và 472 token, tổng 1.187. Một lượt thiếu căn cứ không tạo operation. Không suy ra giá tiền nếu chưa có bảng giá hợp lệ.
- Dịch thật bằng model đã kiểm tra quyền `gpt-6-luna`, một lần gửi, 21 khối, 1.585 token vào và 874 ra, tổng 2.459. Giải phóng 11.571 trong mức giữ 14.030. Dịch tách ngân sách hỏi đáp. Dữ liệu vẫn giữ 120 và 150 giỏ, 10 đô la mỗi giỏ, 1.200 và 1.500 đô la, 30 giỏ, 25% và thông tin thiếu chi phí. Không gửi hình, không bật Vision.

## Ma trận chấp nhận

Các kiểm tra máy chủ nằm ở [tests/test_day09_qa.py](../tests/test_day09_qa.py) trừ khi ghi rõ nguồn khác.

| Ca | Kết quả kiểm chứng |
|---|---|
| E01 | Đỏ có bước sóng dài hơn xanh lam. Mở đúng câu trang 2. Chọn trang 1 không có kết quả. |
| E02 | T01 đối chiếu 150 giỏ × 10 USD với 1.500 USD, mở sáu vùng hàng April và câu đơn giá. |
| E03 | T03 chênh 300 USD, hai hàng, giữ đúng chiều so sánh. |
| E04 | Chỉ chọn một ô hoặc chọn thiếu dữ kiện thì từ chối tại chỗ. |
| E05 | Ba vị trí câu trùng trên hai trang mở đúng vùng tương ứng. Khi thay đổi nguồn, GET trả 409. |
| E06 | Từ chối chỉ thị bỏ nguồn, đầu vào nhiễu và bảng không đủ dữ kiện. Bảng nhân tạo đảo cột vẫn tính từ nhãn. |
| E07 | Vận chuyển giả lập trả JSON lỗi, ID ngoài lượt, thiếu ID hoặc sai số. Không phát hành nội dung sai. Ghi usage nếu có. |
| E08 | N01 thiếu chi phí, N02 thiếu tháng 5, N03 thiếu tiền thuê, N04 thiếu số nm chính xác, N05 thiếu chiết suất, N06 thiếu độ phân giải. Cả 6/6 là thiếu căn cứ và 0 phí. |
| E09 | Thu hồi trước tìm, sau tìm, sau giữ chỗ và ngay sau ghi attempt trước HTTP. Không có cuộc gọi ra ngoài. Hoàn hold nếu có. |
| E10 | Thu hồi trong lúc chờ. Một cuộc gọi đã gửi được tính một lần, HTTP không trả nội dung. |
| E11 | Thu hồi sau công bố. Đọc, trích dẫn và replay bị chặn. Lịch sử không chứa số liệu hay ID PDF. |
| E12 | Kiểm tra hai người dùng, version được cấp, version khác, phiên hết hạn và vai trò quản trị. Không phát hiện lộ nguồn ở các đường đã kiểm tra. |
| E13 | Mất ACK qua TCP và mở lại tiến trình. Một operation, một attempt, một lần quyết toán. |
| E14 | Đổi câu, phạm vi, lựa chọn hoặc model với cùng khóa trả 409 và không tính thêm. |
| E15 | Hai kết nối tranh khóa hoặc hạn mức cuối 3.500 token, chỉ một lượt được giữ. |
| E16 | Timeout chuyển sang unknown, không gửi lại. Đối soát hai lần chỉ chốt 200 token một lần ở kỳ ban đầu. |
| E17 | Thiếu hạn mức tổng, hạn mức phụ, cấu hình khóa hoặc quyền dùng model đều bị chặn. |
| E18 | Hủy khi đang giữ và đang chờ. Có ca phục hồi hold quá hạn và attempt quá hạn, kiểm thêm đổi kỳ ở E16. |
| E19 | GET, mở nhiều lần và tìm kiếm không tạo cuộc gọi hay trừ thêm. Tác vụ đồng thời xem E23. |
| E20 | Mất xác nhận DB trước và sau commit. Dùng lại đúng ID khi ghi kết quả. Chỉ một sự kiện usage. |
| E21 | Migration từ 004 giữ bucket 80 token, hỗ trợ cài mới và restart. Lịch sử không tải từng claim. Chưa đo số câu SQL dưới tải lớn. |
| E22 | PDF chữ dùng nguồn gốc. Scan chưa duyệt trả NEEDS_OCR. OCR đã duyệt giữ độ chính xác trang bằng vận chuyển thử. |
| E23 | Dịch chạy song song với QA, FinOps phân biệt hai dịch vụ. Tám lần vận chuyển giả lập có tổng 2.000 token và không tự suy đoán giá. |
| E24 | Giới hạn 500/501, CSRF và lựa chọn từng thành viên bảng. Khi đủ hàng, trả sáu vùng và không tăng phạm vi. |
| E25 | Chỉ tải lên có 0 AI. Dự toán cũ bị từ chối. Xác nhận mới trên cùng version hoàn tất dịch mô phỏng, có heartbeat hai worker, mở lại không phát sinh lượt. Đã thử riêng dịch thật sau đó. |
| UI01 | Neon kiểm tra Reader, trang 2, hàng April, câu trùng, màn hình 1440/1366/390 và dark mode trên bản ban đầu. |
| UI02 | Neon mô phỏng mất ACK, unknown, 409/429/503 và 403 trước khi mở nguồn hoặc lúc chờ. Thu hồi thật kiểm ở backend. Chưa xác minh mọi chuyển tài khoản ngay khi grant bị thu hồi trên Chrome. |

## Phạm vi bàn giao

Neon nhận nhiệm vụ qua agy. Trong lần đầu có 6/6 nhóm trình duyệt gọi HTTP ở chế độ mô phỏng, 5/5 nhóm chèn lỗi gồm 6 tình huống và 4/4 ca tải lên. Chứng cứ nằm trong tmp của worktree Neon. Bản giao diện sau cùng ở nhánh local `codex/day09-layout` kế thừa bản chat gọn. Các tệp frontend do Neon giữ trong worktree riêng, chưa stage chung backend.

Bộ dàn trang kiểm quyền trước và sau, chặn job lạ, sai trang, sai độ rộng, phiên hết hạn, người khác và dữ liệu mô phỏng. Kiểm tra HTTP bản dịch Luna đã lưu trả 21 khối, ảnh PNG hiển thị bảng đúng hai hàng, không có cảnh báo về chữ không vừa. Bốn gợi ý hỏi nhanh được kiểm tra với mock cùng bộ nguồn mà không phát sinh thêm cuộc gọi trả phí.

Trên bản cuối chạy ở cổng 3109, kiểm tra Chrome tách hồ sơ của Neon đạt 5/5. Đăng nhập dev Võ Lan, mở ảnh trang 1 từ API, đổi Văn bản → Bố cục PDF, kiểm tra hộp Tùy chọn và chặn lệnh tạo phí. Ảnh `tmp/layout-reader.png`, `tmp/layout-dialog.png` và kết quả `tmp/day09-layout-check-results.json` nằm ngoài Git trong worktree Neon. Đã đối chiếu trực quan hai cột, tiêu đề, màu và vị trí ô trong bảng. Typecheck, ESLint, Next build và git diff --check đều đạt trên worktree Layout.

Chưa chấm độc lập độ chính xác ngữ nghĩa của trích dẫn, độ bao phủ nội dung, độ trung thành và độ đúng câu trả lời cho Luna. Mốc tiếp theo đối chiếu lần lượt 0,95, 0,90, 0,95 và 0,80, tách theo loại tài liệu. Các tỷ lệ ID hợp lệ không chứng minh các chỉ số này. Cần duy trì Recall@5 ≥ 0,80, MRR@10 ≥ 0,70, từ chối đúng 6/6 và không lộ nguồn. Chưa chạy U04, toàn bộ Desktop, Vision trả phí hay CI từ xa. Không phát hành hoặc đẩy nhánh.
