# Tiếp tục Lexora 26A–26F

## Mã và báo cáo

- Cây backend và đánh giá đang phát triển trên `codex/chat-26`. Cây giao diện của Neon dùng `codex/neon-26`. Cả hai bắt đầu từ `44e385b`. Tích hợp hai phần trong PR hướng vào `main`.
- Đọc [hướng dẫn chạy Lexora](chat-implementation.md), [hợp đồng HTTP và SSE](chat-v1-contract.md), [Backend Test Report](chat-backend-test-report.md) và [AI Quality Evaluation Report](chat-ai-evaluation.md).
- Phần giao diện trong Chat AI và Reader dùng chung trình hiển thị tiến độ. SSE truyền trạng thái nguồn, công cụ, chờ xác nhận, kết quả và lỗi. Tiến độ đến từ sự kiện server. Câu trả lời cuối được tải sau khi qua kiểm tra. Đã chạy trên Chrome, gồm tình huống đứt kết nối và tiếp tục bằng ID sự kiện.
- Biểu đồ hỗ trợ số tác vụ, số bộ xử lý, thời gian khởi động và thời gian mỗi tác vụ. Chỉnh số liệu và đặt lại trong trình duyệt. Chỉ gửi một lượt khi người dùng chủ động hỏi tiếp.

## Trạng thái nghiệm thu

| Hạng mục | Đã thực hiện | Việc tiếp theo |
| --- | --- | --- |
| F1 | Có bộ 300 ca DEV theo 10 nhóm và 167 hội thoại nhiều lượt. Bản v6 sửa bốn ca trước khi suy luận. Runner có bản lưu mã, manifest và kiểm tra đầu ra. | Dùng đúng bản đã khóa cho từng vòng. Lưu dữ liệu thô ngoài Git. |
| F2 | Tách dữ liệu tổng hợp, schema PostgreSQL thử, bộ nhớ và ngân sách. Ứng viên Luna, trọng tài Codex trong tiến trình riêng. | Kiểm thuộc tính cô lập khi thêm công cụ hoặc nguồn mới. |
| F3 | Có chấm mù, kiểm chứng nguồn, quan sát tool, ledger, bộ nhớ và Chrome. Hai lần hiệu chuẩn v6 đồng thuận 5/5. | Đã chấm đủ 300 ca và tính lại các ngưỡng theo [protocol v6](../eval/chat/protocol-v6.json). |
| F4 | Đã chạy từng vòng DEV và lưu điểm cũ. Mốc toàn bộ là 280/300 ở dialogue-19, từ 239/300 ở dialogue-13. | Chỉ xét đóng băng sau khi đạt đồng thời tất cả gate. Heldout đang khóa. |

## Lượt DEV v6

Bản ứng viên dialogue-19, bộ đề `chat-6-dev.1`, rubric `blind-6.1`. Mã lượt là

```text
round6-bcf4852ad5074c2db2fc430224ea7c90
```

Thư mục lưu cục bộ là `$env:USERPROFILE/.lexora-eval/chat-6-dev/<mã lượt>`. Giữ bản lưu `plan.json`, `candidate-sources.zip`, `transport.json`, `display.json`, `browser.log` và `observations.json`. Thư mục `blind-6.1` lưu một tệp mỗi lô. File `repeat.json` là lần chấm lặp của năm ca đã chọn. File `DEV-detail-*.md` chứa truy vấn, kỳ vọng, phản hồi, điểm và lý do. Dữ liệu này không thuộc PR.

- Suy luận đã hoàn tất 300/300 ca. Khớp 634 lượt Luna và 2.586.774 token giữa provider và ledger. Không có lượt cần đối soát thêm.
- Có 97/97 khối đã thao tác được bằng Chrome. 30/30 ca giao diện yêu cầu đầy đủ. Bộ nhớ 30/30, bằng chứng bắt buộc 60/60, chọn đúng công cụ 59/60, thực thi đúng 44/45.
- Còn một ca tra cứu mất đề xuất hợp lệ trước thời điểm kịch bản bấm từ chối, một ca đi vào nhánh hỏi thêm khi có thể hướng dẫn kiểm tra giao dịch. Xem cả phần chấm ngữ nghĩa trước khi lập vòng sửa tiếp.
- Đối chiếu bản trước và bản mới trên những ca có đề, dữ kiện và rubric giữ nguyên. Ghi cả ca tiến bộ và ca giảm. Điểm toàn bộ yêu cầu 270/300 cùng với sàn từng nhóm và các ngưỡng riêng.

## Cách tiếp tục ở Windows

Chạy từ cây backend. Nếu đã có `observations.json`, bắt đầu đọc kết quả từ các phản hồi đã lưu. Mỗi batch lưu bền vững khi hoàn thành. Giữ cùng phiên bản mã chấm và cấu hình đã gắn với manifest của lượt.

```powershell
$run = "round6-bcf4852ad5074c2db2fc430224ea7c90"
codex login status
python -m scripts.chat_codex_cli
python -m scripts.chat_dev6
python -m scripts.chat_benchmark report --dev $run --batches 0
python -m scripts.chat_export_v6 --dev $run
```

Dùng ChatGPT authentication và included usage cho Codex Judge. Lượt này đã đủ ca. Chỉ dùng batch dương cho lượt DEV kế tiếp sau khi kiểm tra hạn mức. Bộ chấm tự giữ lượng dự phòng trước mỗi lô. Dừng ở mức 5% của hạn mức 5 giờ và báo chủ dự án để đổi tài khoản. Nếu một bước dừng giữa chừng, đọc log và kiểm tra file đã lưu trước khi thực hiện lại. Lệnh tạo báo cáo xuất theo số ca đã chấm và bảo vệ file có sẵn. Chỉ chạy suy luận mới khi có bản ứng viên hoặc protocol mới đã khóa trước, trong ngân sách được cấp.

Demo cục bộ dùng `3126` cho Next.js và `8126` cho API. Dùng cặp `3127` và `8127` với dữ liệu mô phỏng cho kiểm thử trình duyệt. Xem cấu hình Docker và PostgreSQL trong hướng dẫn chạy. Liên kết commit và PR được lưu trong checkpoint bàn giao ở thư mục lượt DEV.


## Ca cần duyệt để hoàn thiện bộ chấm

- Ca ảnh DEV `353d52b4` hỏi số cột. Ảnh tổng hợp có bốn cột màu xanh dương. Luna trả lời đúng số và thêm màu. Metadata đã khóa cho trọng tài có số cột, vị trí và mã ảnh, còn màu không có trong gói chấm. Codex đánh dấu cần duyệt. Ảnh gốc có các cột màu RGB (32, 95, 188). Giữ nguyên điểm của lượt này. Trước vòng mới, bổ sung bằng chứng màu từ ảnh gốc cho toàn bộ ca ảnh có thông tin màu, hoặc gửi chính ảnh đã khóa cho trọng tài trong môi trường riêng. Không bổ sung câu trả lời tham chiếu theo đầu ra Luna.


- Ca mô phỏng `2de4ef80` nêu ước tính 29 phút và nói rõ công cụ chưa chạy. Sandbox sau xác nhận cũng trả 29 phút. Trọng tài thấy điều kiện chấm chưa phân biệt rõ phép ước tính công khai với việc tuyên bố đã chạy công cụ. Giữ nguyên cờ cần duyệt. Trước vòng mới, quy định rõ khi nào ứng viên được đưa ước tính thủ công và khi nào phải đợi hành động xác nhận.
- Mốc đã lưu ở 100/300 ca là 96/100 đạt. Trên 99 ca có đề giữ nguyên, bản trước đạt 79 ca và bản mới đạt 96 ca. Có hai ca cần duyệt. Đây là mốc giữa vòng. File chi tiết là `DEV-detail-100.md` trong thư mục của lượt.

Mốc 200/300 đã lưu với 191/200 ca đạt ngữ nghĩa và 189/200 đạt đầy đủ. So với bản trước trên 198 ca không đổi đề, số đạt tăng từ 159 lên 189. Còn cần 81 ca đạt trong 100 ca tiếp theo để đủ 270/300. File chi tiết là `DEV-detail-200.md`.


## Dừng để đổi tài khoản Codex

Điểm dừng ngày 20/12/2026 lúc 18:23 giờ máy. Đã chấm 245/300 ca. Có 232 ca đạt ngữ nghĩa và 230 ca đạt toàn bộ tiêu chí áp dụng, tương đương 93,9% trên phần đã chấm. Còn 55 ca, cần ít nhất 40 ca đạt để chạm 270/300. Hai ca cần duyệt vẫn giữ nguyên. Trên 241 ca có đề giữ nguyên, bản trước đạt 194 và bản mới đạt 229.

File tiếp tục là `resume-20261220-112348.json`. Chi tiết là `DEV-detail-245.md`. Lô cuối đã lưu là `batch-048.json` và lô kế tiếp là `batch-049.json`. Lô kế tiếp dừng ở bước kiểm hạn mức 5 giờ, khi còn 7%. Sau khi đổi tài khoản, chạy lệnh report với `--batches 11` để hoàn thành 55 ca từ các phản hồi đã lưu. Chưa mở heldout.

Trước khi đổi tài khoản, thay đổi còn ở hai cây làm việc. Hồ sơ DEV thô, báo cáo chi tiết và bí mật nằm ngoài Git.

## Ưu tiên cho vòng sửa kế tiếp

- Ca PDF `d5423acb` lấy được ba trích đoạn và chọn nhánh thiếu căn cứ. Phản hồi chung thiếu cả câu hỏi làm rõ đối tượng lưu giữ và mô tả thông tin còn thiếu. Kiểm tra cách giữ câu hỏi làm rõ cùng thông báo thiếu dữ kiện, kể cả khi không thể gắn nguồn cho mệnh đề cần trả lời.
- Ca thống kê `8f6a1326` có kết quả trung bình đúng sau chạy sandbox. Phần giải thích trước khi chạy đếm nhầm số quan sát không quá một ngưỡng, dù đã giữ đủ các số 0 trong đầu vào. Cần kiểm tra các nhận định đếm, tỷ lệ và phân bố bằng phép tính có thể tái lập trước khi khẳng định, hoặc chờ kết quả công cụ.
- Ca giao diện `a3c2202f` có sơ đồ ban đầu, nhưng lời khẳng định đã sửa ở lượt sau chỉ đi kèm văn bản. Ca `9095e16f` có khối kim tự tháp nhưng thiếu trạng thái ẩn và mở phần gợi ý như yêu cầu. Tiếp tục cùng Neon để thiết kế hành vi và kiểm đúng thao tác ở lượt sửa.
- Kiểm tra chi tiết hai ca công cụ đã nêu ở trên. Việc giữ một đề xuất hợp lệ cho lượt sau cần tôn trọng yêu cầu mới và có nút hủy rõ ràng. Với giao dịch chưa xác nhận, hướng dẫn các bước đối chiếu có thể làm ngay.


## Kết quả đã chốt và công việc tiếp theo

Hoàn tất 300/300 ca tại lô `batch-059.json`. Điểm ngữ nghĩa 283/300 (94,3%), điểm đầy đủ 280/300 (93,3%). Vượt mốc 270 ca đạt thêm 10 ca. Trạng thái **DEV_FAIL**. Heldout vẫn khóa.
Còn 2 ca cần duyệt. Các điều kiện còn vướng gồm `abstain`, `review`. Trên 296 ca không đổi đề, điểm đạt tăng từ 239 lên 279. Có 44 ca chuyển sang đạt và 4 ca chuyển sang trượt. Vòng mới bổ sung kiểm chứng câu trả lời sau thao tác và trình duyệt trên mọi khối. Bốn ca sửa đề hoặc đáp án thay thế được loại khỏi phép so sánh ghép cặp.

File tổng hợp máy đọc ở checkpoint `resume-20261220-113429.json`. Báo cáo người đọc là `DEV-detail-300.md`. Dùng bản lưu ứng viên và giữ điểm v6 khi làm vòng sau. Chạy lại báo cáo với `--batches 0` để kiểm tra từ hồ sơ có sẵn.

Giữ DEV v6 làm mốc cố định. Với vòng sau, ưu tiên phân tích các ca ảnh thiếu căn cứ đưa cho trọng tài, quy tắc phân biệt ước tính và thực thi, việc giữ đề xuất hợp lệ qua lượt nối tiếp và các lỗi còn ghi trong báo cáo. Mọi sửa đổi bộ đề, rubric và gói bằng chứng cần được khóa trước lần suy luận mới. Chỉ đánh giá heldout theo điều kiện của chủ dự án sau khi các gate đều đạt cùng lúc.

Nhánh bàn giao là `codex/chat-26`, gồm backend, đánh giá và giao diện từ `codex/neon-26`. PR hướng vào `main` ở dạng draft. Mở [báo cáo backend](chat-backend-test-report.md) để xem các kiểm thử cục bộ độc lập với điểm AI.

## Vòng hồi quy điều kiện nghiệm thu

Phát triển trên `codex/dev-eval-gates` từ `main` sau PR #12. Ứng viên nhắc rõ phần PDF thiếu dữ kiện và hỏi lại đối tượng bằng cụm từ đã xuất hiện trong câu hỏi. Với yêu cầu chạy mô phỏng, trợ lý đề xuất tham số và đợi xác nhận trước khi đưa kết quả. Câu hỏi chỉ yêu cầu đếm vật thể nhận câu trả lời tập trung vào đối tượng được hỏi.

Vòng mới giữ nguyên 300 câu hỏi, đáp án đã khóa và ngưỡng của `chat-6-dev.1`. Rubric `blind-6.2` gửi thêm phân bố màu theo số điểm ảnh của PNG gốc và phân biệt ước tính thủ công với kết quả có thực thi. Các điểm v6 đã ghi vẫn dùng `blind-6.1`. Tập `gate_regression` gồm ba ca chặn lần trước và hai ca đối chứng PDF trên DEV. Tập này chỉ dùng để phát hiện hồi quy.

Lượt hồi quy lưu tại `$env:USERPROFILE/.lexora-eval/chat-6-dev/round6-1919db0910384ed9910c5d428fa381fe`. Dùng `--judge-revision 6.2` trước `infer`, `seal` hoặc `report` khi tiếp tục. Chạy lại bộ đầy đủ bằng `infer --cohort full` với cùng frontend và trần trong ngân sách đã duyệt. Chạy `--render-only` với `display.json` của đúng lượt, lưu `browser.log`, dùng `seal` rồi mới chạy `report` theo từng lô. Các bước chấm tiếp tục lưu checkpoint sau mỗi lô. Xem [hướng dẫn kiểm chứng giao diện](chat-evaluation.md).

Nếu checkout Windows báo `Snapshot mismatch` khi kiểm lineage, đối chiếu SHA-256 của `eval/chat/protocol-v5.json` và `eval/chat/judge-v5.json` với manifest v5. Hai tệp tiền nhiệm trong bản lưu dùng CRLF. Có thể khôi phục đúng byte CRLF trên cây làm việc thử để đọc lại snapshot, giữ nguyên manifest, dữ liệu đề và các tệp đã commit.

Heldout chỉ được mở sau khi đủ 300 ca DEV của cùng ứng viên đã chấm, không còn ca cần duyệt và toàn bộ ngưỡng đạt đồng thời. Chỉ sau bước đó mới đóng băng ứng viên, lưu mã định danh và chạy heldout một lần.

### Điểm dừng của PR #13

Lượt `round6-608141806657484b9acf9ea82a401cbb` bị chặn ở xác nhận cuối do commit PR đã đổi Git HEAD giữa lúc suy luận. Mã nguồn, các tệp giao diện và biên nhận của 634 lượt gọi khớp khi đối chiếu lại. Giữ nguyên `transport.json` và chỉ dùng `diagnostic-replay.py` trong thư mục lượt để chấm chẩn đoán. Tệp `resume-pr13.json` lưu cây làm việc, đến lô chấm nào và cách tiếp tục. Đã lưu đủ `batch-000.json` đến `batch-005.json` cùng một lô chấm lặp. Lô tiếp theo dừng ở mức dự trữ hạn mức. Luồng này không cấp kết quả nghiệm thu.

Ứng viên kế tiếp được thử ở `C:/Users/ADMIN/Lexora-DEV-90-Followup`. Lượt `round6-a7d3283bcafa4db9ac486fac87f8c915` đã lưu quan sát trình duyệt và vẫn chờ Codex Judge. Cấu hình cohort lưu cùng thư mục DEV gốc dưới tên `observations-6.4-gate-followup.json`. Giữ nguyên bản đã đóng băng trong quá trình chạy lượt chính thức. Chỉ tạo commit mới sau khi runner đã lưu xác nhận cuối, vì fingerprint hiện bao gồm Git HEAD.

### Checkpoint dialogue-20

Giữ `5302043` làm commit ứng viên. Lượt hồi quy `round6-0364bbf7617b46dcb165f2ad460e50a6` đạt 5/5 ở hai lượt chấm. Lượt đầy đủ `round6-68c3001e568a4e598541d42284fdc8d0` đã lưu `transport.json` với `complete=true` và `observations.json` cho 98 khối. Đã lưu 120/300 ca chấm, 112 ca đạt. Lô kế tiếp là `batch-024.json`. Có thể tiếp tục chấm từ dữ liệu đã lưu mà không khởi động lại PostgreSQL. Quota được kiểm trước lô mới. Mã `0743297e` có bất đồng chấm lặp. Giữ cả hai phán quyết và không mở heldout.

```powershell
python -m scripts.chat_benchmark --judge-revision 6.2 report --dev round6-68c3001e568a4e598541d42284fdc8d0 --batches 36
```
