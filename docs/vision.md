# Tầm nhìn Lexora · AI Research Workspace

[Trang chính](../README.md) · [Tiến độ và bằng chứng](progress.md) · [Tình huống mẫu](sample.md)

Một người đọc mở báo cáo bán hàng và hỏi “Tháng 4 lãi bao nhiêu?”. Bảng số liệu cho biết doanh thu là 1.500 USD. Đoạn văn cuối trang lại nói rằng người bán chưa ghi chi phí. Câu trả lời hữu ích nhất lúc này là **chưa đủ dữ liệu để tính lợi nhuận**, kèm đường dẫn đến cả hai vị trí.

Đó là trải nghiệm Lexora hướng tới. Người đọc có thể dịch, hỏi và kiểm tra lại lập luận trong cùng một không gian làm việc. Mỗi trích dẫn cần dẫn về đúng tài liệu, phiên bản, trang và đoạn gốc mà người đọc có quyền xem.

## Từ trình đọc trên máy đến thư viện nghiên cứu

**Đã có trên Desktop.** Người dùng có thể mở [bảng số liệu](samples/market-days.pdf), đọc hai ngôn ngữ, sửa bản dịch và lưu ghi chú. Mô hình ngoại tuyến xử lý được cả hai PDF mẫu. Một số quy tắc thuật ngữ và hiệu đính trực tuyến vẫn chuyên về y khoa. Hai mẫu này chưa đủ để kết luận chất lượng ở mọi ngành.

**Hướng phát triển.** Bản Web sẽ quản lý tài khoản, sổ nghiên cứu, hạn mức và quyền truy cập. Desktop tiếp tục phục vụ nhu cầu đọc ngoại tuyến. Cả hai sẽ dùng chung quy tắc về phiên bản tài liệu và nguồn trích dẫn. Mở rộng đa ngành áp dụng cho nhập liệu, dịch, tìm kiếm, hỏi đáp và đánh giá. Mỗi ngành cần có câu thử riêng về thuật ngữ, số liệu và trường hợp thiếu bằng chứng.

## Lộ trình P0–P3

P0 đến P3 là thứ tự ưu tiên phát triển. [Kế hoạch đến 01/01/2027](progress.md) tập trung vào một phần P0 để có thể trình diễn và ghi nhận phản hồi.

| Giai đoạn | Trải nghiệm cần đạt | Vận hành và cập nhật Desktop |
|---|---|---|
| **P0 · Demo có kiểm soát** | Ba màn hình theo vai trò. Mỗi người có thư viện riêng. Đọc hai ngành, hỏi một câu, mở nguồn hoặc nhận thông báo thiếu căn cứ. | Thử ghi nợ một lần khi gửi lại. Admin quản lý chế độ Demo. Desktop kiểm tra phiên bản và mở trang tải chính thức. |
| **P1 · Vận hành dịch vụ** | Hoàn thiện thuê bao, lịch sử sử dụng và quy trình hỗ trợ. | Đối soát chi phí, theo dõi lỗi, độ trễ và chất lượng từng phiên bản mô hình. Tải bản cập nhật nền, xác minh chữ ký, chờ việc đang chạy và kiểm tra sau cài. |
| **P2 · Nghiên cứu nhiều nguồn** | Agentic RAG chia câu hỏi thành các bước tìm kiếm và kiểm chứng. Qua MCP, người dùng có thể tìm bài báo từ nguồn đã cấp quyền, xem thông tin và chọn tài liệu để nhập. | Giới hạn số bước, ngân sách và quyền của công cụ. Phát hành Desktop theo từng đợt, có thể dừng và phục hồi khi phát hiện lỗi. |
| **P3 · Làm việc nhóm** | Chia sẻ sổ theo quyền, theo dõi thay đổi và đánh giá chất lượng trên nhiều lĩnh vực. | Tối ưu chi phí giữa các nhà cung cấp. Cập nhật độc lập mô hình ngoại tuyến, dữ liệu OCR và từ điển với kiểm tra tương thích. |

## Ba màn hình và phạm vi quyền dự kiến

| Vai trò | Công việc | Ranh giới cần kiểm tra |
|---|---|---|
| Người dùng | Tạo sổ, nhập PDF, dịch, hỏi, mở nguồn, xem hạn mức và gói dịch vụ. | Đổi mã tài liệu trên URL vẫn không đọc được thư viện người khác. |
| Nhân viên hệ thống | Xử lý yêu cầu hỗ trợ, xem trạng thái tác vụ và thử lại theo quyền được cấp. | Mặc định không xem nội dung PDF, thay giá, đổi mô hình hay tự cấp quyền. Thu hồi quyền có hiệu lực với phiên đang mở. |
| Quản trị hệ thống | Quản lý mô hình, chi phí, vai trò, môi trường, đình chỉ, vô hiệu hóa và khôi phục tài khoản. | Ghi nhật ký người thực hiện, thời điểm, lý do và thay đổi trước – sau. Kiểm tra quyền tại máy chủ cho từng thao tác. |

Khi mở **Demo**, khách tự đăng ký ở mức Free hoặc dùng tài khoản được cấp với quyền Free hoặc Plus. Lời mời có hạn dùng, chỉ kích hoạt một lần. Admin có thể đóng đăng ký và đặt trần chi phí. Dữ liệu, khóa và ngân sách thử nghiệm tách riêng với **Production**. Công tắc môi trường không thay đổi kênh Stable hoặc Beta của ứng dụng trên máy.

## Mô hình và gói dịch vụ

Tên mô hình cho biết hệ thống sẽ xử lý yêu cầu bằng lựa chọn nào. Gói dịch vụ quyết định người dùng được chọn mô hình nào và còn bao nhiêu token trong tháng.

| Tên trên giao diện | Dòng mô hình | Trạng thái ngày 18/12 |
|---|---|---|
| Lexora AI | Luna | Mã Desktop đang dùng `gpt-6-luna` khi người dùng bật OpenAI. |
| Lexora AI Pro | Terra | Dự kiến |
| Lexora AI Ultra | Sol | Dự kiến |

Trong thiết kế dịch vụ, Admin ánh xạ từng tên hiển thị sang nhà cung cấp và mã phiên bản cụ thể. Quy tắc này áp dụng chung cho dịch, hỏi đáp, Agentic RAG và các bước dùng mô hình khi tìm nguồn qua MCP. Trước khi đổi phiên bản, cần so sánh chất lượng, chi phí và thời gian phản hồi trên cùng bộ câu hỏi. Mỗi tác vụ ghi lại phiên bản đã dùng để có thể tra cứu khi xảy ra lỗi.

### Hạn mức đề xuất theo tháng

Các con số dưới đây lấy từ phương án sản phẩm ngày 18/12. Hạn mức mô hình nâng cao nằm trong tổng token của gói. Desktop hiện vẫn dùng khóa cá nhân nếu bật OpenAI. Khi dịch vụ thuê bao vận hành, máy chủ sẽ giữ khóa và kiểm soát hạn mức.

| Gói | Tổng token | Lexora AI Pro tối đa | Lexora AI Ultra tối đa |
|---|---:|---:|---:|
| Free | 200.000 | 0 | 0 |
| Plus | 800.000 | 0 | 0 |
| Pro | 2.000.000 | 100.000 | 0 |
| Ultra | 10.000.000 | 400.000 | 100.000 |

Free chỉ dùng Lexora AI. Mỗi tháng người dùng có thể nhập tối đa ba PDF khi còn token. Nếu tệp đã được nhận làm hết hoặc vượt hạn mức, hệ thống dịch hết tệp đó, ghi riêng phần vượt và khóa lượt nhập tiếp theo cho tới kỳ mới hoặc khi nâng gói. Ví dụ, nếu tệp đầu tiên dùng 240.000 token, hệ thống trừ 200.000 token và ghi 40.000 token hỗ trợ. Người dùng vẫn đọc được bản dịch.

Mỗi thao tác có một mã riêng. Máy chủ tạm giữ hạn mức trước khi gọi mô hình, chốt theo lượng dùng thực tế và trả phần dư. Nếu mạng gián đoạn, gửi lại cùng mã phải trả về kết quả đã ghi mà không trừ thêm lần nữa.
