# Lexora · Chạy đánh giá DEV

Xem riêng [chất lượng AI](chat-ai-evaluation.md) và [kiểm tra kỹ thuật](chat-backend-test-report.md). Các kết quả riêng, câu hỏi, điểm từng ca và dữ liệu mô phỏng ở kho cục bộ ngoài Git. Không dùng bản chat-2 để chứng nhận hệ thống hiện tại. Tập kín chưa mở. Tách dữ liệu theo quy trình trên cùng tài khoản Windows, chưa có tài khoản độc lập để thi.

## Tái lập

Chạy từ worktree backend với môi trường test PostgreSQL riêng, Python 3.12, Docker Linux, ảnh lexora-chat-job:1 và cấu hình Luna đã được cấp phép ở máy cục bộ. Không ghi khóa vào terminal hoặc kho mã. Khai báo LEXORA_DATABASE_URL và LEXORA_TEST_DATABASE_URL trỏ đúng cơ sở dữ liệu chat_test cục bộ, LEXORA_ENV=test. Mỗi lượt tạo schema và danh tính tổng hợp riêng. Giao diện thử nghiệm dùng cổng 3126 và API mô phỏng cổng 8126, tách biệt với lượt trả lời thật.

```powershell
codex login status
.\.venv\Scripts\python.exe -m scripts.chat_codex_cli
.\.venv\Scripts\python.exe -c "from scripts.chat_v4 import verify; print(len(verify()))"
.\.venv\Scripts\python.exe -m scripts.chat_judge_v4
```

Bản dữ liệu v4 đã khóa. Không tạo lại trong cùng thư mục. Lệnh sau chỉ dùng khi chủ đích tạo vòng ứng viên mới vì sẽ phát sinh chi phí Luna. Nó in tên lượt mới ra dòng đầu.

```powershell
.\.venv\Scripts\python.exe -m scripts.chat_dev --version v4 --online-tokens 1500000 --workers 7
```

Để tiếp tục, gán biến $run cho tên lượt đã lưu. Không chạy lại lệnh sinh phản hồi nếu đã có dữ liệu. Dùng cùng model và cùng chữ ký, bỏ qua lô đã có checkpoint hợp lệ. Nếu tài khoản không xác minh được phần sử dụng trong gói, CLI dừng. Không tự chuyển sang API key hoặc thanh toán vượt hạn mức. Mỗi lần bắt đầu một lô cần trên 8% hạn mức, có dự phòng trước mốc tạm dừng 5%.

```powershell
.\.venv\Scripts\python.exe -m scripts.chat_judge_v4 --dev $run --batches 1
.\.venv\Scripts\python.exe -m scripts.chat_report_v4 --dev $run
```

Báo cáo kiểm lại chữ ký, mã ca, sổ chi phí và các kết quả lặp. Lệnh trên không cấp giấy phép mở bộ thi. Tổng hợp theo nhóm, tỷ lệ có tử số và mẫu số, khoảng Wilson và các điều kiện chặn chỉ xuất khi đã chấm đủ. Trước đó chỉ dùng số quan sát và cờ cần xem lại. Phần trình duyệt do Neon chạy với khối hiển thị công khai đã loại thông tin riêng, đối chiếu mã thay thế với bản đồ ở thư mục ngoài kho mã.

## So sánh theo cặp trên DEV

`scripts/chat_pdf_trial.py` sử dụng toàn bộ 60 câu nhóm 4 và 5 của v4. Hai lượt dùng cùng câu hỏi, tài liệu, dữ kiện, phiên bản đề và đơn vị đã khóa. Tệp kế hoạch được ghi trước khi gọi Luna và lưu mã kiểm tra của bộ đo, ứng viên và từng kết quả gốc. Mỗi lần chạy dùng schema PostgreSQL tạm. Chỉ định tên thư mục lượt đã có trong biến `$run` để đọc lại. Lệnh dưới không gọi mô hình.

```powershell
python -m scripts.chat_pdf_trial --report $run
python -m scripts.chat_quality_export --dev $run --paired
```

Chỉ tiêu đầu đòi cả hai đoạn nguồn xuất hiện trong câu trả lời, mở đúng trang và tài liệu trên 46 ca có đủ căn cứ. Chỉ tiêu chênh lệch áp dụng cho 21 ca so sánh hai báo cáo có yêu cầu và số tham chiếu trong đề. Kết quả phải có cả hai nguồn như trên, đúng giá trị và đơn vị. Bộ dò chỉ nhận dạng công thức chuẩn của máy chủ. Trạng thái từ chối ở 14 câu thiếu bằng chứng dùng để kiểm tra luồng xử lý, không tự cho điểm chất lượng.

Chạy `python -m scripts.chat_quality_export --dev $run` để xuất báo cáo chi tiết những ca đã chấm trong thư mục riêng. Tệp Markdown được tạo mới và không ghi đè báo cáo trước. Khi chấm mẫu ngữ nghĩa PDF, dùng 10 ca đầu theo thứ tự xen kẽ hai nhóm và chấm lặp năm ca đầu. Bản mới lưu thêm liên kết giữa khối và nguồn, do đó trọng tài có nhiều thông tin hơn ở một số ca. Không dùng kết quả của tập con để suy ra điểm chính thức toàn bộ DEV.

## DEV v5 và phép đo theo từng lượt

Bộ đề kế thừa 300 gia đình v4, 30 ca mỗi nhóm. Hai yêu cầu ảnh mơ hồ được thêm lượt làm rõ có dán lại ảnh và câu hỏi tiếp. Lượt đầu phải hỏi lại, lượt hai phải trả đúng dữ kiện ban đầu và lượt cuối phải giữ đúng ngữ cảnh. Đã khóa đề và rubric trước suy luận. Không chạy lại lệnh đóng băng trên bản hiện có. Số hội thoại nhiều lượt tăng từ 165 lên 167. Xem [quy tắc](../eval/chat/protocol-v5.json) và [trọng tài](../eval/chat/judge-v5.json).

Runner dùng PostgreSQL thử nghiệm và schema tạm. Mỗi lần suy luận tạo một thư mục mới ngoài Git, lưu mã kiểm tra từng hội thoại và ảnh chụp mã nguồn. Ghi riêng khối hiển thị, tên nguồn thay thế và nội dung đã mở lại từng lượt. Dùng đúng đề xuất còn hiệu lực ở tin mới nhất trong hội thoại và một quyết định riêng của người dùng tổng hợp. Kiểm tra bộ nhớ trước và sau, cùng sở thích thực sự đi vào yêu cầu mô hình. Vòng chấm dùng lại phản hồi đã lưu.

```powershell
codex login status
python -m scripts.chat_codex_cli
python -m scripts.chat_grade_v5 --dev $run --batches 1
python -m scripts.chat_report_v5 --dev $run
python -m scripts.chat_export_v5 --dev $run
```

Gán $run bằng tên thư mục online của vòng hiện hành. Tệp chi tiết xuất riêng theo số ca đã chấm, không ghi đè. Lệnh chấm lặp lại hiệu chuẩn từ checkpoint trước khi đọc lô tiếp theo. Không truyền API key cho trọng tài. Khi cần đánh giá ứng viên mới, lệnh riêng `python -m scripts.chat_run_v5 --online-tokens 2550000 --workers 7` tiêu tốn ngân sách Luna. Không chạy lệnh này để tiếp tục chấm. Đối chiếu phạm vi hạn mức trước khi chạy.

Dùng tùy chọn `--prepare-render` của báo cáo để xuất display.json. Chạy Chrome ở bản giao diện thử nghiệm với LEXORA_CHAT_QA_PORT=3127 và LEXORA_API_ORIGIN=http://127.0.0.1:8127, trỏ LEXORA_CHAT_RENDER_FIXTURE vào display.json. Lưu đầu ra của `node frontend/web/chat-browser-qa.mjs --render-only` trong browser.log của lượt. Mỗi khối có mã riêng và đối chiếu với chính phản hồi đã khóa. Thiếu quan sát trình duyệt chặn nghiệm thu.

Bộ v5 hiện là vòng DEV. Không dùng kết quả một phần hoặc cờ thủ công để mở tập thi. Khi thay đổi thiết bị đo phải tạo phiên bản mới.

## Kiểm tra từng thay đổi trên cùng hội thoại DEV

Hai lệnh dưới đây mặc định chỉ đọc lại hồ sơ. Chúng dùng đúng phiên bản kịch bản và đề đã lưu trước khi gọi Luna. Với bài hình ảnh, `$web` trỏ tới cây giao diện có đủ tệp và mã kiểm tra khớp kế hoạch. Bản lưu các tệp liên quan của hai vòng đầu nằm trong `renderer-dialogue15-16` của kho DEV cục bộ. Tham số `--batches` dương chạy thêm từng lô Codex nếu đủ hạn mức ChatGPT. Trọng tài chạy tuần tự, chấm lặp năm ca đầu, giữ bất đồng để duyệt. Dữ liệu trình duyệt được đối chiếu độc lập. Không dùng cột kiểm tra hiểu ảnh của ca chưa chấm để tính tỉ lệ nhận dạng. Cột đó còn phụ thuộc đánh giá ngữ nghĩa.

```powershell
python -m scripts.chat_grade_teaching --practice $practice
python -m scripts.chat_visual_trial --web $web --report $visual
```

Chỉ ghép cặp cùng mã hội thoại trên hai ứng viên khi đã có đủ hai điểm. Liệt kê cả trường hợp tiến bộ và trường hợp giảm. Không thay kết quả trong lần chạy đủ 300 ca bằng các lần chạy lại từng nhóm. Mọi số đo ở đây thuộc DEV, không thay thế điều kiện nghiệm thu.


## DEV v6

DEV v6 giữ nguyên 300 ca và 167 hội thoại nhiều lượt. Bản này sửa một số liệu trong đáp án thay thế từ hai PDF tổng hợp đã khóa, làm rõ đối tượng được nhắc đến ở một câu hỏi và ghi rõ hai yêu cầu về cách trình bày. Các chỉnh sửa chỉ áp dụng cho lần chạy mới. Báo cáo đối chiếu dùng những ca có đề và rubric giữ nguyên. Tập heldout chưa mở.

Chỉ chạy inference trên cơ sở dữ liệu thử nghiệm, bằng ngân sách Luna đã duyệt. Mỗi lượt lưu riêng phản hồi, số lượt nhà cung cấp đã thực hiện, ledger, kết quả sandbox và phản hồi sau khi bấm xác nhận ngay trong hội thoại. Các phiên Codex chấm mù dùng quyền ChatGPT, chạy tuần tự và dừng trước ngưỡng dự phòng. Quy tắc [DEV v6](../eval/chat/protocol-v6.json), [trọng tài](../eval/chat/judge-v6.json) và [kiểm tra hành vi](../eval/chat/observations-v6.2.json) được khóa trước suy luận.

```powershell
python -m scripts.chat_dev6
python -m scripts.chat_benchmark seal --dev $run --web $web
python -m scripts.chat_benchmark report --dev $run --batches 1
python -m scripts.chat_export_v6 --dev $run
```

$run là tên thư mục round6 của lượt DEV mới. Trước lệnh seal, chạy kiểm tra trình duyệt bằng display.json và lưu xuất liệu ở browser.log trong cùng thư mục. Cấu hình frontend phải trùng với bản lưu ở lúc bắt đầu. Báo cáo không tính ca thiếu kiểm chứng thực thi hoặc cần duyệt là đạt. Việc mở heldout cần đủ mọi điều kiện nghiệm thu và chốt bản ứng viên.
