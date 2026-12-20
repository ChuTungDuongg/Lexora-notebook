# Dàn trang PDF tiếng Việt

`layout.extract(page)` đọc lớp chữ bằng PyMuPDF. Mỗi phần tử trả về chứa văn bản, kiểu chữ, màu, cỡ chữ, vị trí từng dòng và khung `bbox` theo hệ tọa độ của trang chưa xoay. Mô-đun gom các dòng cùng cột thành đoạn, nối từ bị ngắt dòng, tách tiêu đề và nhận biết một số mẫu bảng. Số trang đứng riêng được giữ nguyên.

`layout.typeset(page, blocks, translations)` làm việc trên bản sao mới của trang. Với các đoạn cần thay thế, mô-đun xóa chữ theo từng dòng, giữ ảnh và đồ họa vector, sau đó chèn chữ tiếng Việt có thể tìm và sao chép được. Khi xuất tài liệu nên gọi `doc.subset_fonts()` một lần sau khi dàn tất cả các trang.

## Kiểu chữ và khoảng trống

App ưu tiên phông TrueType hoặc OpenType nhúng trong tài liệu nếu đủ ký tự và cho phép nhúng lại. Tiếp theo, app tìm phông trùng tên và kiểu trên máy. Khi thiếu chữ Việt, app dùng [Montserrat](https://github.com/JulietaUla/Montserrat) cho Gotham và [Roboto Condensed](https://github.com/google/fonts/tree/main/ofl/robotocondensed) cho một số phông hẹp. Khi máy chủ không có phông hệ thống phù hợp, bộ dàn trang thử Montserrat đi kèm theo độ đậm và độ nghiêng, rồi kiểm tra đủ ký tự trước khi dùng. Hai họ phông đi kèm có giấy phép SIL OFL trong thư mục fonts. Phông thay thế có thể khác nét và độ rộng so với bản gốc.

Mỗi từ có thể dùng nhiều phông. Ký tự đặc biệt được đo và vẽ bằng phông có ký tự đó, giữ nguyên khoảng trắng khi sao chép. Với danh sách có dấu riêng, app giữ hình gốc, gom câu dẫn in đậm với phần giải thích và dàn lại cả mục. Các đoạn đã dịch ở phiên bản trước được ghép theo tọa độ lúc hiển thị, giữ chỉ số hiệu đính. Lỗi không thể ghi chữ có cảnh báo riêng. Với dấu so sánh có gạch vẽ rời, app chỉ khôi phục dấu nếu vị trí, độ rộng, màu và số đi kèm đủ rõ để đối chiếu.

Các kỹ thuật tham khảo gồm [PDFMathTranslate](https://github.com/PDFMathTranslate/PDFMathTranslate), [ánh xạ phông trong BabelDOC](https://github.com/funstory-ai/BabelDOC/blob/main/babeldoc/format/pdf/document_il/utils/fontmap.py) và [pdf-layout-translate](https://github.com/joanmarcriera/pdf-layout-translate). Lexora tự triển khai các bước này trong bộ dàn trang cục bộ.

Mô-đun chọn phông Windows theo họ, độ đậm và độ nghiêng, rồi kiểm tra từng ký tự trong bản dịch. Các họ được nhận diện gồm Arial, Times New Roman, Segoe UI, Calibri, Cambria, Consolas và một số phông thông dụng khác. Nếu thiếu phông gốc hoặc phông thiếu dấu tiếng Việt, mô-đun chọn phông thay thế có đủ ký tự. Phông nhúng trong sách có thể chỉ chứa một phần bảng chữ cái.

Mục tiêu là giữ cỡ chữ gốc và chiều rộng cột. Khi câu dịch dài hơn, nhãn ngắn có thể mở rộng trong vùng trống liền kề. Đoạn văn có thể thêm một dòng nếu còn chỗ phía dưới. Mô-đun đo chiều rộng từng từ trước khi xuống dòng, nén ngang tối đa 10% và giảm cỡ chữ nếu cần. Một số nhãn đầu chú thích hình và bảng được giữ màu và độ đậm riêng. Trong đoạn có nhiều kiểu chữ, phần còn lại dùng kiểu chủ đạo của đoạn.

## Trang quét và các trường hợp cần đối chiếu

Trang thiếu lớp chữ hoặc có ảnh phủ gần hết trang kèm rất ít chữ sẽ được kiểm tra bằng Tesseract tiếng Anh tích hợp trong PyMuPDF. Biến môi trường `TESSDATA_PREFIX` trỏ đến thư mục có `eng.traineddata`. OCR chạy cục bộ, tối đa 240 dpi và khoảng 14 triệu điểm ảnh mỗi trang. Với trang quét, mô-đun lấy mẫu màu giấy xung quanh từng dòng để che chữ cũ. Ảnh gốc vẫn nằm trong PDF.

Các chỉ số trả về từ `typeset` bắt đầu từ 0 và đánh dấu những đoạn cần xem lại. Đó có thể là kết quả OCR, cỡ chữ bị thu nhỏ đáng kể hoặc đoạn phải giữ nguyên vì thiếu ký tự, góc nghiêng không hỗ trợ, chuỗi dịch rỗng hoặc trang có sẵn đánh dấu xóa nội dung chưa áp dụng.

Vẫn cần đối chiếu bảng nhiều cấp, công thức, chỉ số trên và dưới, ký hiệu, nhãn nằm trong ảnh, chữ trên nền phức tạp và tài liệu có nhiều lớp chữ chồng nhau. Chữ nằm trong hình minh họa của trang có lớp văn bản đầy đủ thường được giữ nguyên trong ảnh. Không thể khôi phục chính xác phông và họa tiết nền chỉ từ ảnh quét.

## Kiểm thử

Từ thư mục dự án, chạy `./.runtime/Scripts/python.exe -m pytest tests/test_layout.py -q`. Bộ kiểm thử tạo PDF tạm trong bộ nhớ, bao gồm trang hai cột, bảng, nhãn xoay, trang cắt lề, chữ trên nền màu và ảnh, trang quét có hoặc không có dấu trang điện tử, kiểu chữ, ký hiệu và khả năng trích xuất Unicode sau khi nhúng phông.
