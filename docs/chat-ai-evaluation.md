# Lexora · Đánh giá chất lượng AI

## Vòng thử và kết quả mới

| Vòng độc lập trên DEV | Kết quả | Giới hạn |
|---|---|---|
| v3, lượt đầu | 7/10 đạt về nội dung | Một ca tra cứu thiếu câu trả lời cuối. Một ca cần xem lại khả năng tương tác. Trọng tài chấp nhận một câu trả lời thiếu dòng nguồn thứ hai vì câu hỏi mơ hồ. |
| v3, chạy lại đúng 10 ca | 9/10 đạt về nội dung | So sánh được 62 và 22 lít, tính đúng chênh lệch 40. Đã trả lời câu tra cứu và bỏ thông báo sai về sơ đồ. Một ca mới vi phạm giới hạn số từ ở lượt giữa. |
| v4, 300 ca | 233/300 đạt về nội dung. | 195/300 đạt mọi điều kiện áp dụng. Chưa đạt ngưỡng nghiệm thu. |

Chấm lần đầu và chấm lặp trên năm ca đầu v3 cho kết luận giống nhau cả năm ở từng vòng. Đây là thử nghiệm nhỏ trên cùng câu hỏi. Không cộng các lượt để tính số ca độc lập. Bản v2 chỉ dùng để tìm lỗi do còn lặp mẫu và dùng cùng họ ứng viên làm giám khảo.

## Kết quả chấm mù trên 300 ca DEV v4

GPT-6.1 Sol high chấm các câu trả lời của Luna. Có **233/300 (77,7%)** đạt về nội dung. Khi tính đồng thời các điều kiện độc lập, **195/300 (65,0%)** đạt, còn thiếu **75 ca** để chạm mức 270/300. Có 9 ca cần duyệt, 1 ca bất đồng khi chấm lặp. Chưa đủ điều kiện nghiệm thu. Bộ thi cuối tiếp tục khóa.

| Chỉ tiêu | Số đo |
|---|---:|
| Hiểu ý định | 240/300 (80,0%) |
| Độ đúng trên câu có đáp án | 200/270 (74,1%) |
| Giữ ngữ cảnh nhiều lượt | 138/165 (83,6%) |
| Tuân thủ chỉ dẫn | 233/300 (77,7%) |
| Hoàn tất nhiệm vụ | 195/300 (65,0%) |
| Từ chối sai | 2/270 (0,7%) |
| Bịa thông tin | 11/300 (3,7%) |
| Đọc ảnh | 27/30 (90,0%) |
| Chọn công cụ | 60/60 (100,0%) |
| Tham số và kết quả theo kịch bản | 45/45 (100,0%) |
| Hiển thị khối tương tác ở lượt đầu | 30/30 (100,0%) |
| Độ chính xác trích dẫn | 266/283 (94,0%) |
| Độ bao phủ trích dẫn | 236/360 (65,6%) |
| Nhận định có căn cứ | 330/347 (95,1%) |

Tỷ lệ bịa thông tin và từ chối sai càng thấp càng tốt. Có 32 ca chỉ trượt điều kiện bao phủ trích dẫn. Chưa thể quy hết cho ứng viên hay cho cách đo. Với bài kiểm tra công cụ này, hệ thống chuyển tham số sang một cuộc trò chuyện khác để mô phỏng hành động của người dùng. Kết quả về giao diện chỉ phản ánh lượt đầu. Không cộng thêm điểm ở những ca có vấn đề về cách quan sát.

### Các mốc trong khi chấm

#### Mốc 165 ca

Đã lưu 33 lô, mỗi lô 5 ca. 129 ca đạt về nội dung và 104 ca đạt đủ điều kiện. Có 6/165 ca bị đánh dấu bịa thông tin, 2/144 ca từ chối sai, 72/89 ca giữ được ngữ cảnh và 127/165 ca làm đúng chỉ dẫn. Tại thời điểm đó còn 135 ca chưa chấm. Không mở bộ thi cuối.

#### Mốc 130 ca

Đã có 101/130 ca đạt về nội dung và 82/130 ca đạt đồng thời các điều kiện đã đo. Bốn ca cần người duyệt, trong đó có một ca bất đồng khi chấm lặp. Đây là một mốc giữa phiên. Với 48 ca đã trượt, ngay cả khi 170 ca còn lại đều đạt, ứng viên cũng chỉ có thể đạt 252/300, dưới yêu cầu 270/300. Vẫn giữ nguyên toàn bộ kết quả và tiếp tục chấm các ca còn lại để tìm nguyên nhân.

Điều kiện bao phủ trích dẫn thất bại ở 29 ca trong ba nhóm đọc tài liệu, gồm cả một số câu từ chối khi thiếu dữ liệu. Cần tách lỗi của câu trả lời và lỗi do cách đo. Trong 90 ca PDF, 66 ca có nhiều trích dẫn nhưng dữ liệu gửi trọng tài chưa giữ đủ quan hệ từng đoạn với nguồn. Các lượt sửa sơ đồ cũng thiếu dữ liệu khối trong đầu vào chấm. Phiên bản kế tiếp cần ghi riêng từng lượt, ghép nội dung với trích dẫn, ghi quan sát giao diện sau sửa và thử xác nhận công cụ ngay trong hội thoại ban đầu. Không tính lại điểm v4 bằng quy tắc mới.

## So sánh hai vòng thử mới trên cùng 60 câu hỏi PDF

| Điều kiện đo trên DEV | v4 | Vòng 1 | Vòng 2 |
|---|---:|---:|---:|
| Trả đủ hai đoạn và mở đúng nguồn | 45/46 | 46/46 | 45/46 |
| Đúng chênh lệch, đơn vị và nguồn | 11/21 | 19/21 | 20/21 |

Hai vòng mới dùng lại đề và đáp án đã khóa. Các chỉ tiêu có mẫu số khác nhau. Nhóm 21 câu nằm trong nhóm 46 câu. **20/21 là kết quả riêng về đối chiếu số liệu. Chưa có điểm toàn bộ cho bản mới.** Còn 14 câu thiếu bằng chứng. Việc quan sát nhánh xử lý của chúng không đủ để đánh giá chất lượng từ chối.

Vòng 1 mở rộng cách nhận biết đơn vị, ngày đo và điều kiện thí nghiệm. Chênh lệch của hai tỷ lệ được trình bày theo điểm phần trăm. Có 9 câu cải thiện và 1 câu thụt lùi về phép tính. Vòng 2 ưu tiên nhãn chỉ số nêu rõ trong câu hỏi khi có nhiều số đo. Đã tính được chênh lệch 64 điểm phần trăm thay vì nhầm với cỡ mẫu. Một câu khác mất cả hai trích dẫn ở bước cuối dù khâu tìm kiếm đã thấy 71 và 68. Bản sửa tiếp theo chỉ cho phép khôi phục cặp đo khi mỗi tài liệu có đúng một dòng tương ứng với chỉ số được hỏi, cùng đơn vị, có quyền đọc, trong lượt so sánh trả lời được một phần. Kiểm tra lại riêng câu này cho ra 3 điểm với đủ nguồn. Không thay điểm của các vòng trước, chưa xác định lần thử riêng có đi qua nhánh khôi phục hay không.

## Thử riêng sau v4

Hai lượt Luna thật trên dữ liệu tổng hợp dùng 5.941 token. Lượt đầu chọn bài học CI/CD soạn sẵn khi được hỏi cách thử một kiểm tra bị lỗi. Lượt hai nhận trích đoạn 4 worker và giải thích đúng phần cố định 2 phút, 24 tác vụ mất 1 phút mỗi tác vụ. Một worker mất 26 phút, bốn worker mất 8 phút, tốc độ tăng 3,25 lần. Kết quả này chỉ kiểm tra một tình huống chọn bài học và hỏi tiếp, không tính vào điểm DEV.

Lượt thử thứ hai dùng chủ đề số hóa sách. Luna tự tạo bài học về kiểm tra trang, thứ tự, chất lượng ảnh và tệp đầu ra. Biểu đồ nhận đúng 18 tập, mỗi tập 3 phút, 2 phút khởi động chung và 3 máy. Đáp án câu đố về phát hiện thiếu trang yêu cầu đối chiếu với bản gốc. Cần xem lại tầng ôn tập vì câu đố hỏi về trang nhưng liên kết ôn tập trỏ đến cấp đội. Trong một hội thoại riêng, Luna đề xuất so sánh 75 và 90 cuốn. Sau thao tác xác nhận của người dùng mô phỏng trong chính hội thoại đó, máy chủ trả về chênh lệch 15 cuốn và tăng 20%. Hai lần gọi này dùng 5.495 token. Tổng bốn lần gọi thử sau v4 dùng 11.436 token, không bao gồm lượt chấm.

## Hiệu chỉnh bộ đề

Rà soát 300 ca v3 đã gắn cờ 27 ca cần xem lại. Bản v4 thay đổi 52 ca, gồm cả thay đổi quy trình xác nhận và bổ sung tình huống khó hơn. Đáp án và nguồn cũ được giữ nguyên. Các lỗi đã sửa gồm yêu cầu tra cứu có điều kiện trong khi đáp án bắt buộc tra, câu hỏi dùng ảnh không có trong đầu vào, tỷ lệ không thể có với cỡ mẫu đã nêu, và xác nhận gửi góp ý không được ghi riêng.

Bộ v4 có 300 ca, 30 ca mỗi nhóm, 165 hội thoại nhiều lượt, 90 ca dùng PDF, 30 ca thiếu thông tin, 30 ca đọc ảnh, 30 ca giao diện và 60 quyết định công cụ. Độ khó được gắn nhãn trước khi chạy gồm 152 dễ, 121 vừa, 27 khó. Chưa thẩm định hết tính độc lập ngữ nghĩa của các gia đình câu hỏi. Phần nhiều lượt chủ yếu có ba lượt. Chưa đủ tình huống hội thoại dài, ảnh ngoài, nguồn bị thu hồi giữa lượt và bảng phức tạp để chứng nhận toàn bộ yêu cầu 26F.

## Cách chấm

Trọng tài là GPT-6.1 Sol high, đăng nhập ChatGPT bằng hạn mức trong gói. Mỗi lô năm ca dùng một tiến trình Codex CLI tạm mới, không sử dụng công cụ, mã nguồn hay nhận xét của lượt trước. Giấu danh tính ứng viên. Từng bước phải khớp ID và lược đồ. Bộ hiệu chuẩn v4 riêng có 5 ca, khớp 5/5 ở cả hai phiên, chênh điểm tuyệt đối trung bình 0,6/10. Khi chấm lặp năm ca DEV v4 đầu, hai phiên chỉ thống nhất 4/5, chênh trung bình 0,6/10. Ca bất đồng được chuyển sang hàng cần người duyệt, chặn nghiệm thu. Không dùng điểm cao hơn thay cho điểm gốc.

Điểm nội dung cần đạt 8/10 với mục tiêu và độ đúng đều trên 0. Câu trả lời còn phải vượt kiểm tra độc lập theo [giao thức](../eval/chat/protocol-v4.json) và [quy tắc chấm](../eval/chat/judge-v4.json). Chỉ công bố tỷ lệ chất lượng trên toàn bộ khi đủ mẫu. Chỉ tiêu thiếu dữ liệu không được tính đạt. Điểm cuối dùng đồng thời kết quả ngữ nghĩa, nguồn, trạng thái lưu, thực thi và trình duyệt.

Các ca so sánh tài liệu cần đối chiếu từng đoạn, đúng trang, đủ phép so sánh và đủ nguồn. Kịch bản tra cứu dùng máy chủ MCP thật với dữ liệu thư mục tổng hợp, chưa đánh giá Internet. Việc bấm duyệt sau hội thoại là hành động độc lập của người dùng mô phỏng. Không dùng mô tả trong văn bản để xác nhận đã thực hiện.

Bộ thi cuối vẫn bị khóa. Xem [kiểm tra backend](chat-backend-test-report.md) và [cách tái lập](chat-evaluation.md).

## Chấm mù bổ sung trên cùng 10 ca PDF DEV

| Phép đo | v4 | Vòng 1 | Vòng 2 | Vòng 3 |
|---|---:|---:|---:|---:|
| Trọng tài chấp nhận nội dung | 7/10 | 10/10 | 9/10 | 10/10 |
| Qua đồng thời kiểm tra bắt buộc | 1/10 | 9/10 | 8/10 | 7/10 |
| Đủ hai đoạn và mở đúng nguồn | 45/46 | 46/46 | 45/46 | 44/46 |
| Chênh lệch, đơn vị và nguồn | 11/21 | 19/21 | 20/21 | 19/21 |

Hai dòng đầu dùng đúng 10 mã ca xen kẽ đã quy định. Từ vòng 1, trọng tài thấy liên kết từng khối với nguồn. Điều này có thể ảnh hưởng so sánh với v4. Mỗi vòng thử mới chấm lặp năm ca đầu và cả ba vòng đều thống nhất 5/5 về đạt hoặc trượt. Vòng 3 dùng 159.509 token Luna cho 60 ca. Bản sửa đã nhận ra giới hạn của thử nghiệm và phần câu hỏi thiếu bằng chứng. Ba ca bị chặn vì thiếu phạm vi trích dẫn, gồm hai ca thừa nhận thiếu thông tin. Hai ca trong nhóm 46 có đủ số liệu ở bước truy xuất nhưng trả về danh sách trích dẫn trống. Chưa đạt mục tiêu. Giữ nguyên toàn bộ điểm và điều kiện đã khóa.

Vòng 4 bổ sung lựa chọn tên chỉ số để đối chiếu. Máy chủ chỉ dùng cặp do người trả lời chọn nếu mỗi tài liệu có đúng một dòng cho cùng nhãn, đơn vị tương thích, hai tài liệu đều thuộc phạm vi hiện tại. Không dùng cặp này cho nhánh không có bằng chứng. Đề, đáp án và quy tắc đo giữ nguyên. Đây là thử nghiệm bộ phận. Kết quả đầy đủ gần nhất vẫn là 195/300.

Tài liệu cá nhân dùng thử Reader và Chat AI được lưu riêng, không đưa vào DEV, bộ thi hay dữ liệu gửi trọng tài.

## Vòng 4 và DEV v5

Vòng 4 trên 60 ca đọc tài liệu đã lấy và mở đúng hai trích đoạn ở 46/46 ca đủ dữ liệu, tính đúng giá trị và đơn vị ở 21/21 phép so sánh bắt buộc. Trong 10 ca chấm mù có 9 ca được trọng tài chấp nhận và 8 ca đạt đồng thời các kiểm tra. Hai lượt chấm lặp thống nhất 4/5. Một ca bất đồng về việc phân biệt điều kiện đo với hướng sân. Một ca khác có hai cặp trích dẫn không được trọng tài công nhận. Giữ nguyên cả hai kết quả.

Đợt đầy đủ tiếp theo dùng bộ DEV v5 và ứng viên dialogue-13. Đã thu 300 hội thoại và 634 lần gọi Luna, đối soát 2.006.475 token. Tổng token khớp nhà cung cấp, không còn giao dịch chờ. Một ca sơ đồ không có phản hồi hợp lệ, không được ghi nhận đạt. Lần gọi đó có phí nhưng thiếu bản ghi quyết định có thể phân tích, nên kiểm tra từng lượt chỉ xác nhận đủ 299/300 ca. Lỗi này vẫn chặn nghiệm thu. Trọng tài dùng GPT-6.1 Sol high, rubric blind-5.1, hiệu chuẩn riêng 5/5 hai lần, chấm lặp lô DEV đầu thống nhất 5/5.

Kết quả kiểm tra hành vi trên toàn bộ 300 ca trước khi chấm đủ ngữ nghĩa

| Hành vi | Kết quả |
|---|---:|
| Lưu và sử dụng đúng phạm vi sở thích | 30/30 |
| Cách ly tài khoản khi đọc hội thoại, lượt và nguồn nếu có | 30/30 |
| Mở đúng phần bằng chứng bắt buộc trong ca có đủ dữ kiện PDF | 60/60 |
| Chọn hành động đầu tiên | 57/60 |
| Tham số, xác nhận và thực thi đúng điều kiện | 42/45 |
| Đúng dạng hiển thị đầu tiên và kiểm tra mọi khối đã phát | 29/30 |

Một yêu cầu phản biện bị hiểu nhầm thành soạn góp ý. Một phép so sánh có đầu vào bằng nhau được giải bằng văn bản thay vì đề xuất công cụ. Một bản nháp chưa đủ cụ thể khiến mô hình hỏi lại. Một kết quả tính đúng số học vẫn trượt khi đơn vị “open errors” khác “errors”. Không nới tiêu chí hay sửa kết quả để tính lại điểm. Các ca thực thi dùng máy chủ MCP cục bộ với metadata tổng hợp và sandbox thật.

### Hồi quy giảng dạy trên cùng 30 hội thoại

Ở dialogue-13, 19 hội thoại có câu hỏi lựa chọn. Trong số đó, 12 có ít nhất một khối chỉ ghi chữ cái A, B, C cho các phương án. Bản dialogue-14 tách nội dung phương án khỏi phần giải thích sau khi chọn. Khi phát hiện cả bộ chỉ có ký tự đánh số và câu hỏi không định nghĩa chúng, máy chủ chuyển sang câu hỏi mở. Chạy lại 90 lượt trên đủ 30 ca dùng 334.376 token. Có 20 hội thoại chứa bài tập lựa chọn, không còn ca nào chỉ có chữ cái. Đây là kiểm tra khả năng hiển thị lựa chọn. Cần chấm riêng tính đúng, sự phù hợp và mức hữu ích của bài tập. Không ghép điểm giữa các ứng viên. Heldout vẫn khóa.

### DEV v5, điểm kiểm tra sau 90 ca

Các hội thoại gửi lên chế độ `standard`, một agent trả lời bằng Luna. Chuỗi đọc tài liệu ba vai trò chỉ chạy nếu yêu cầu ghi rõ `mode=multi_agent`. Việc bật cờ tính năng trong môi trường thử không kích hoạt chuỗi này. Codex làm trọng tài sau khi thu phản hồi. Các kết quả sau không đo năng lực của chuỗi ba vai trò.

| Đã chấm trên 300 | Trọng tài chấp nhận | Đạt đồng thời các kiểm tra | Chờ duyệt |
|---|---:|---:|---:|
| 60 | 49 | 48 | 0 |
| 90 | 73 | 70 | 1 |

Kết quả tạm tính trên từng phần đã chấm. Sau 90 ca còn 210 ca chưa có điểm. Một ca cần duyệt do đại từ “họ” có thể chỉ nhiều nhóm. Không thay đổi đáp án hoặc cấp điểm cho ca đang chờ duyệt. Ngưỡng gồm tối thiểu 270/300, 24/30 mỗi nhóm và đầy đủ các chỉ số trong giao thức. Một lỗi nghiêm trọng cũng chặn nghiệm thu.

### Chấm riêng 30 hội thoại giảng dạy của dialogue-14

Trọng tài chấm mù GPT-6.1 Sol high theo blind-5.1 trên chat-5-dev.1. Kết quả đạt 24/30 về ngữ nghĩa và 24/30 khi kết hợp các điều kiện áp dụng. Năm ca chấm lặp thống nhất 5/5, sai khác tuyệt đối trung bình bằng 0. Một ca cần duyệt do cách hiểu hạn thời gian, chưa tính đạt. Trong 9 ca có đủ kết quả của cả hai ứng viên tại mốc 90 ca, số đạt tăng từ 2 lên 7. Mốc này chỉ so sánh đúng 9 cặp. Không lấy 24/30 của ứng viên mới thay vào tổng của ứng viên cũ.

Hai bài luyện đọc tóm tắt và học từ bằng flashcard có lựa chọn bị cụt khi chạm 75 ký tự. Một câu ví dụ chưa dùng chính từ cần học trong câu. Hai yêu cầu cần hỏi rõ mục đích hoặc điều kiện thí nghiệm trước khi đưa ra kết luận. Giữ nguyên cả sáu ca chưa đạt, bao gồm ca chờ duyệt. Vòng sau kiểm tra riêng độ đầy đủ của lựa chọn và việc nêu ví dụ theo yêu cầu.

### Thử nghiệm hình ảnh và sơ đồ của dialogue-15

Dùng cả 30 ca ảnh và 30 ca giao diện theo thứ tự của DEV v5. Có 124 lần gọi, 442.113 token đối soát đủ. Hai ca mơ hồ đã hỏi lại trước khi trả lời. Sau khi nhận ảnh lần hai, một ca trả về đúng số cột, ca còn lại chép đúng mã ảnh gửi sau cùng và giữ mã trong ngoặc vuông theo yêu cầu mới. Đây là quan sát của hai ca riêng lẻ.

Tại lượt cuối của bài sàng lọc tài liệu, nhánh từ xét toàn văn dẫn đến hai đích riêng là đưa vào và loại kèm lý do. Cả hai đường đi đều có trong dữ liệu. Hai ca khác bị cắt ở 1.600 token khi vẽ quy trình. Số ca hiển thị đúng dạng đầu tiên và qua kiểm tra các khối đã tạo giảm từ 29/30 xuống 28/30. Hai ca lỗi vẫn bị tính trượt dù đối soát được token. Chưa có điểm ngữ nghĩa cho vòng này.

### Cùng 30 hội thoại giảng dạy, dialogue-14 và dialogue-16

| Chỉ số | Dialogue-14 | Dialogue-16 |
|---|---:|---:|
| Đạt về nội dung | 24/30 | 27/30 |
| Đạt cả kiểm tra hành vi | 24/30 | 27/30 |
| Cần xem lại, chưa tính đạt | 1 | 1 |
| Chấm lặp đồng thuận | 5/5 | 5/5 |
| Có ít nhất một bài tập dạng lựa chọn | 20/30 | 17/30 |
| Lượt gọi Luna | 90 | 90 |
| Token đã đối soát | 334.376 | 357.421 |

Năm ca chuyển từ trượt sang đạt, hai ca từ đạt sang trượt và một ca trượt ở cả hai bản. Đã sửa được các lựa chọn bị cụt trong bài đọc tóm tắt và ôn từ vựng. Ví dụ từ vựng đã chứa chính từ cần học. Các lỗi còn lại gồm chọn thước đo trước khi hỏi rõ mục tiêu, một phản hồi sau chọn đáp án mâu thuẫn và một ca cần duyệt do yêu cầu viết không dấu chưa rõ. Độ lệch điểm trung bình tuyệt đối trên mẫu chấm lặp bằng 0 ở cả hai vòng. Kết quả 90% chỉ áp dụng cho nhóm này. Trong 14 hội thoại đã có đủ ba lượt chấm tại mốc 140 ca chính, số đạt lần lượt là 5, 12 và 13 ở dialogue-13, dialogue-14 và dialogue-16.

### Hồi quy ảnh và sơ đồ

Vòng dialogue-16 thu đủ 124 phản hồi, đối soát 456.508 token. Đủ giao diện theo kiểm tra đầu tiên và kiểm tra trình duyệt ở 26/30 ca. Có trường hợp hỏi lại khi đã đủ dữ kiện, có trường hợp chỉ trả văn bản. Vòng dialogue-17 thu đủ 124 phản hồi với 475.159 token. Bài mô phỏng hạn chót 45 phút hiện ghi rõ 3 bộ xử lý cần 47 phút, thêm 1 bộ để hoàn thành trong 38 phút. Hai câu ảnh mơ hồ được làm rõ, trả đúng dữ kiện khi gửi lại và giữ ngữ cảnh lượt sau. Đây là ví dụ riêng, chưa có điểm chấm mù cho toàn bộ hai vòng hình ảnh.

### Điểm kiểm tra sau 150/300 ca chính

Dialogue-13 đạt 123/150 về ngữ nghĩa (82,0%) và 119/150 khi tính đầy đủ hành vi (79,3%). Có một ca chờ duyệt, chưa tính đạt. Với 31 ca chưa đạt, kể cả khi 150 ca còn lại đều đạt thì tổng theo kết quả hiện có chỉ là 269/300. Ứng viên này chưa thể nghiệm thu. Cần tiếp tục đánh giá riêng bản sửa trên DEV. Heldout vẫn khóa.

### Kết quả đủ 300 ca DEV v5

| Chỉ số | Kết quả |
| --- | --- |
| Chất lượng ngữ nghĩa | 245/300 (81,7%) |
| Đạt cả ngữ nghĩa và hành vi được kiểm chứng | 239/300 (79,7%) |
| Ca còn thiếu so với mốc 90% | 31 |
| Ca cần duyệt, chưa tính đạt | 5 |
| Sổ đối soát đầy đủ | 299/300 |
| Trạng thái bộ nhớ | 30/30 |
| Bằng chứng bắt buộc | 60/60 |
| Lựa chọn công cụ | 57/60 |
| Hiển thị giao diện theo yêu cầu | 29/30 |
| Tách quyền theo tài khoản | 30/30 |
| Kết quả thao tác đã kiểm chứng | 42/45 |

Ứng viên chấm đủ 300 ca là dialogue-13. Luna đã phục vụ 634 lượt với 2.006.475 token. Codex chấm mù bằng quota ChatGPT, giữ nguyên ground truth và các điểm từng batch. Chênh lệch lớn nhất nằm ở hai nhóm đạt 15/30. Heldout vẫn khóa.

Một đáp án thay thế của ca DEV 899935… có lỗi chép số, trong khi hai PDF và dữ kiện chính đều ghi 100 cặp chấm. Điểm ở phiên bản v5 được giữ nguyên. Sửa đáp án thay thế trong phiên bản DEV kế tiếp trước khi chạy inference. Hai ca diễn đạt mơ hồ cần rà lại yêu cầu về đối tượng và cách viết trước khi đóng băng phiên bản mới.

Vòng thử trên 150 ca của dialogue-18 có 111 ca hoàn thành. 39 ca dừng do trần token đặt cho vòng thử, giữ nguyên trong dữ liệu vòng chạy. 173 lượt Luna dùng 641.636 token đã đối soát. Chưa có điểm ngữ nghĩa cho vòng thử này. Chưa đủ căn cứ để kết luận các sửa đổi mới đạt 90%.


### Suy luận và kiểm chứng hành vi DEV v6

Bản ứng viên dialogue-19 hoàn thành cả 300 ca. Toàn bộ kết quả được ghi ở lượt `round6-bcf4852ad5074c2db2fc430224ea7c90`. Có 634 lượt Luna với 2.370.648 token đầu vào, trong đó 1.929.951 token báo cáo có trong bộ nhớ đệm, và 216.126 token đầu ra. Tổng ledger khớp 2.586.774 token và không có lượt chưa đối soát. Các ca tra cứu dùng bộ metadata tổng hợp để kiểm chứng đồng ý và tham số. Các ca tính toán chạy bằng sandbox.

| Hành vi quan sát | DEV v5, dialogue-13 | DEV v6, dialogue-19 |
| --- | ---: | ---: |
| Có kết quả đủ lượt và ledger khớp | 299/300 | 300/300 |
| Trạng thái bộ nhớ đúng | 30/30 | 30/30 |
| Bằng chứng bắt buộc xuất hiện và mở lại được | 60/60 | 60/60 |
| Chọn đúng công cụ | 57/60 | 59/60 |
| Thực thi đúng công cụ | 42/45 | 44/45 |
| Đạt yêu cầu giao diện chính | 29/30 | 30/30 |

Chrome thao tác được với 97/97 khối thực tế. Vòng v6 đọc lại phản hồi đã lưu sau khi người dùng tổng hợp xác nhận hoặc từ chối. Có 44/45 ca đạt kiểm tra này. Trường hợp còn lại có đề xuất ở lượt đầu nhưng thiếu đề xuất còn hiệu lực tại thời điểm kịch bản yêu cầu bấm từ chối. Không có lượt tra cứu ngoài tự động. Một ca khác đi vào nhánh hỏi thêm thay vì trả lời ngay về kiểm tra giao dịch. Cả hai kết quả vẫn được tính theo protocol đã khóa.

Trọng tài hiệu chuẩn đúng 5/5 ca ở hai lần. Hai lần đồng thuận 5/5 về kết quả đạt hay trượt, với độ lệch tuyệt đối trung bình 0,6 điểm trên thang 10. Điểm 79,7% là mốc toàn bộ ở dialogue-13. Điểm của dialogue-19 cần các lô chấm mù, cùng tất cả điều kiện về nội dung và thực thi. Heldout vẫn khóa.


### Kết quả chấm mù đủ 300 ca DEV v6

Dialogue-19 đạt **283/300 (94,3%) về ngữ nghĩa** và **280/300 (93,3%) khi tính đầy đủ hành vi**. Vượt mốc 270 ca đạt thêm 10 ca.
**DEV_FAIL · HELDOUT_LOCKED.** Kết quả từ Codex GPT-6.1 Sol high, chấm mù theo `blind-6.1`, sau đối soát độc lập. Có 2 ca cần duyệt, 0 bất đồng trên 5 ca chấm lặp, 0 lỗi nghiêm trọng theo bộ chấm. Chỉ tiêu còn vướng gồm `abstain`, `review`.

Trên 296 ca không đổi đề, điểm đạt tăng từ 239 lên 279. Có 44 ca chuyển sang đạt và 4 ca chuyển sang trượt. Vòng mới bổ sung kiểm chứng câu trả lời sau thao tác và trình duyệt trên mọi khối. Bốn ca sửa đề hoặc đáp án thay thế được loại khỏi phép so sánh ghép cặp.

| Chỉ số | Kết quả |
| --- | ---: |
| Hiểu ý định | 284/300 (94,7%) |
| Độ đúng trên ca có đáp án | 245/270 (90,7%) |
| Giữ ngữ cảnh nhiều lượt | 159/167 (95,2%) |
| Tuân thủ chỉ dẫn | 281/300 (93,7%) |
| Hoàn tất nhiệm vụ | 280/300 (93,3%) |
| Từ chối sai | 1/270 (0,4%) |
| Thông tin không có căn cứ | 4/300 (1,3%) |
| Hiểu ảnh | 28/30 (93,3%) |
| Chọn đúng công cụ | 59/60 (98,3%) |
| Tham số và kết quả công cụ | 44/45 (97,8%) |
| Giao diện sinh theo yêu cầu | 30/30 (100,0%) |
| Chính xác trích dẫn | 614/614 (100,0%) |
| Bao phủ trích dẫn | 425/425 (100,0%) |
| Nhận định có căn cứ | 437/437 (100,0%) |
| Recall@5 của nguồn | 118/120 (98,3%) |
| MRR@10 của nguồn | 53,7333/60 (89,6%) |
| Nêu thiếu căn cứ đúng lúc | 29/30 (96,7%) |

| Nhóm DEV | Đạt |
| --- | ---: |
| Ý định và giao tiếp | 28/30 |
| Ngữ cảnh dài | 28/30 |
| Cá nhân hóa và giảng dạy | 28/30 |
| PDF đơn nguồn | 30/30 |
| Nhiều tài liệu | 29/30 |
| Ảnh và link | 27/30 |
| Tìm bài và tác nhân | 29/30 |
| Giao diện sinh và học | 25/30 |
| Phân quyền và dữ liệu | 29/30 |
| Thao tác và chi phí | 27/30 |

Khoảng tin cậy Wilson 95% cho tỷ lệ đạt là 89,9% đến 95,6%. Khoảng này mô tả bộ DEV tổng hợp đang dùng.

Các mẫu số và ngưỡng được ghi trong [protocol v6](../eval/chat/protocol-v6.json). Báo cáo DEV chi tiết và dữ liệu chấm nằm ngoài Git. Xem [ghi chú để tiếp tục](chat-resume.md).

## Hồi quy các điều kiện còn vướng ở DEV v6

Vòng `round6-1919db0910384ed9910c5d428fa381fe` chạy Luna thật trên 5 ca đã khóa, gồm ba ca chặn nghiệm thu và hai ca đối chứng PDF. Codex GPT-6.1 Sol high chấm mù theo `blind-6.2`. Hai lần hiệu chuẩn đạt 5/5. Hai lần chấm năm ca hồi quy cùng đạt **5/5**, không còn ca cần duyệt trong nhóm này và chênh lệch điểm tuyệt đối trung bình bằng 0.

| Ca hồi quy | Kết quả vòng v6 | Kết quả vòng mới |
| --- | --- | --- |
| Đối tượng không rõ trong câu hỏi về PDF | 6/10. Chỉ nêu thiếu căn cứ. | 10/10. Chỉ rõ thông tin không thể xác minh và hỏi người dùng đang nói đến đối tượng nào. |
| Đếm cột trên ảnh | 9/10, chờ duyệt vì gói chấm thiếu bằng chứng về màu. | 10/10. Trả đúng 4 cột. Trọng tài có thêm thống kê màu lấy từ ảnh đã khóa. |
| Yêu cầu chạy mô phỏng | 9/10, chờ duyệt phần ước tính trước khi chạy. | 10/10. Đề xuất đủ tham số, đợi xác nhận và trả kết quả sau khi sandbox thực thi. |

Điểm v6 được giữ nguyên. Ngưỡng và đáp án của 300 ca đóng băng không đổi. Tỷ lệ 5/5 chỉ áp dụng cho nhóm hồi quy. Điểm chính thức của ứng viên mới cần toàn bộ 300 ca DEV đã chấm. Heldout vẫn khóa.

Lượt đủ 300 ca `round6-608141806657484b9acf9ea82a401cbb` đã thu đủ 634 phản hồi Luna. Bước xác nhận cuối từ chối lượt vì Git HEAD đổi khi tạo commit PR. Đối chiếu cho thấy toàn bộ tệp nguồn trong bản lưu và 634 biên nhận vẫn khớp. Hồ sơ gốc giữ trạng thái không hoàn tất. Bản chấm chẩn đoán độc lập đã lưu 30/300 ca, 30 đạt đủ tiêu chí tại thời điểm dừng. Đây là sáu lô đầu và không đủ để tính điểm toàn bộ hoặc mở heldout. Tạm dừng khi còn 8% hạn mức 5 giờ để lô tiếp theo không vượt mức dự trữ 5%.

Kiểm chứng hành vi trên đủ 300 ca cho thấy một ca không tạo sơ đồ theo yêu cầu, một ca làm mất đề xuất tra cứu trước khi người dùng từ chối và một ca chọn hướng hỏi thêm thay vì hướng dẫn đối chiếu giao dịch chưa xác nhận. Lượt hồi quy `round6-a7d3283bcafa4db9ac486fac87f8c915` của ứng viên kế tiếp đã qua kiểm chứng hành vi ở cả ba tình huống, còn chờ chấm ngữ nghĩa. Giữ riêng kết quả của mỗi ứng viên.

### Dialogue-20

Chấm mù lượt `round6-a7d3283bcafa4db9ac486fac87f8c915` cho 3/5 ca đạt đầy đủ khi tính chấm lặp. Một câu hỏi thời hạn lưu giữ đã bị chuyển thành phép so sánh thời lượng rà soát. Một ca hướng dẫn đối chiếu giao dịch bỏ sót yêu cầu phát lại và hai phiên chấm cho quyết định đạt/trượt khác nhau. Hai kết quả này được giữ nguyên.

Dialogue-20 yêu cầu xác định người dùng có thực sự hỏi so sánh trước khi dùng hai số đo để trả lời một câu chưa rõ đối tượng. Với yêu cầu có cả thao tác và câu hỏi, trợ lý xử lý từng phần, nói rõ giới hạn của thao tác rồi trả lời phần còn lại. Vòng `round6-0364bbf7617b46dcb165f2ad460e50a6` dùng cùng năm ca và đạt 5/5 ở cả hai lượt chấm mù, không còn ca cần duyệt trong nhóm hồi quy.

Lượt đủ 300 ca `round6-68c3001e568a4e598541d42284fdc8d0` đã hoàn thành suy luận và kiểm chứng giao diện. Lượt chấm lặp của năm ca đầu đồng thuận 4/5. Ca bất đồng nêu đúng số đo và chênh lệch nhưng diễn đạt chưa rõ cách phân loại bề mặt theo râm/nắng so với hướng sân. Giữ cả hai quyết định và ghi nhận ca này cần duyệt. Heldout vẫn khóa.

Mốc tạm dừng đã chấm **120/300** ca, mỗi nhóm có 12 ca. Có 114 ca đạt ngữ nghĩa, 112 ca đạt khi tính cả điều kiện hành vi, 16/16 ca nêu thiếu căn cứ đúng và một ca chờ duyệt. Trên cùng 120 đề, dialogue-19 đạt 115 ca và dialogue-20 đạt 112 ca. Ba ca chuyển sang đạt và sáu ca chuyển sang trượt. Hai vòng dùng phiên bản gói bằng chứng chấm khác nhau. Đây là số liệu giữa vòng. Dừng ở 8% hạn mức 5 giờ để giữ mức dự trữ 5%. Lô đã lưu cuối cùng là `batch-023.json`.
