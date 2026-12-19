# Day 09 · Hỏi đáp theo một phiên bản PDF

Nền local là `origin/main` sau PR #11, SHA `640929d15cdcb24a70fc48900a8523dedc4c91139c00c42808240a3afbf5a965`. Nhánh backend là `feat/day09-grounded-qa`. Neon làm Reader riêng trên cùng SHA. Xem [hợp đồng](day09-qa-contract.md) và [kiểm chứng](day09-qa-report.md).

## Từ câu hỏi đến nguồn

1. FastAPI xác thực phiên, CSRF và khóa yêu cầu. Giới hạn một version, câu hỏi 1–500 ký tự, một trang hoặc 1–20 vị trí khi giới hạn phạm vi. Chuẩn hóa Unicode, khoảng trắng, model, context và thứ tự lựa chọn trước khi tính dấu vân tay. Cùng người và cùng khóa nhưng nội dung khác trả 409. Lượt lặp lại đi qua kiểm quyền đọc.
2. Máy chủ kiểm quyền version, trạng thái chỉ mục, gói và cấu hình. Toàn tài liệu hoặc trang dùng nhánh D của [tìm kiếm Day 08](day08-search-contract.md), RRF 60, tối đa 20 hit, lọc trang trước xếp hạng. Với vùng chọn, nạp trực tiếp các ID được cấp. Mỗi hit phải còn trong phiên bản và có tọa độ hợp lệ. Chỉ mở rộng một hàng nếu đã chọn đủ thành viên. Không dùng chuỗi trùng làm định vị. OCR chưa duyệt bị chặn.
3. Giữ nguyên đơn vị nguồn. Vượt 6.000 byte UTF-8 tổng hoặc 800 ký tự một đoạn thì đề nghị thu hẹp. Tạo ID ngẫu nhiên theo lượt, lưu thứ tự, phiên bản, băm nội dung và hình học. Cấu hình ghi cách chọn, model, context và cảnh báo. Khi mở nguồn, trả các vùng gốc đúng độ chính xác. Không tự chạy dịch hay Vision.
4. `proof.py` dựng tối đa một nhận định từ dữ liệu bảng, đơn giá, so sánh bước sóng hoặc câu trích nguyên văn. Kiểm tra nhãn, phép tính, đơn vị và chiều so sánh. Thiếu chứng cứ thì lưu kết quả từ chối, không tạo giao dịch AI. Trường hợp ngoài các dạng này có thể bị từ chối hoặc trả câu tiếng Anh. Không dùng nhãn đánh giá làm đầu vào. Mỗi câu được xử lý độc lập.
5. Gateway gửi câu hỏi, ngữ cảnh, nhận định đề xuất và đúng các đoạn hỗ trợ. Mock phản hồi theo nhận định đề xuất. Luna xác minh theo JSON Schema, có thể từ chối. Chỉ công bố khi nội dung và nguồn khớp kết quả kiểm tra phía máy chủ. Không hỗ trợ suy luận tự do nhiều lượt. Mỗi trích dẫn chỉ có hiệu lực với câu trả lời đó.

## Giao dịch và sự cố

- Khóa bản ghi người hỏi để kiểm trùng lần hai, đọc lại quyền, phiên bản và model. Trong một transaction, giữ hạn mức tổng và phụ theo kỳ, lưu operation, thông tin đo, câu trả lời và ID nguồn. Mức giữ là giá trị lớn hơn giữa cấu hình tối thiểu và số byte request cộng 1.024 token đầu ra cùng 256 dự phòng. Nhánh online còn giữ khóa giao dịch chung khi kiểm ngân sách và trần số lượt.
- Ghi và commit một attempt sau khi kiểm lại quyền. Kiểm lại lần cuối trước khi gọi mạng ngoài transaction. Mất quyền trước khi gửi thì giải phóng. Khi đang chờ, vẫn ghi chi phí có bằng chứng. Đường đọc kiểm tra phiên, chủ lượt, quyền hiện tại, revision và dấu vân tay nguồn trước khi trả nội dung. Quyền có thể thay đổi trong lúc HTTP đã chạy. Lịch sử chi phí ẩn nội dung và ID tài liệu QA.
- Một transaction ghi usage, số dư sau, trạng thái và nhận định. Mất xác nhận commit thì thử lại đúng bước ghi với cùng ID. JSON lỗi vẫn tính theo usage hợp lệ. Hủy sau dispatch không mặc định miễn phí. Số dư thay đổi do tác vụ song song có thể khác phí riêng của câu hỏi.
- Timeout HTTP 90 giây, không tự gửi lại. Worker thu hồi hold chưa gửi sau 120 giây và đánh dấu attempt treo sau 180 giây là `unknown`. Khi chưa rõ phí, giữ chỗ cho đến khi máy chủ có bằng chứng. `Questions.finish` kiểm operation và attempt, quyết toán đúng kỳ một lần. Chưa có cơ chế tự truy vấn nhà cung cấp để lấy lại usage bị mất. Không có API công khai để tự khai usage.

## Chạy lại trên PostgreSQL 17

Dùng Python 3.12 với `requirements-web.txt`, pytest, httpx, ruff. Cấu hình sẵn `LEXORA_DATABASE_URL` qua môi trường riêng, chỉ trỏ đến cơ sở dữ liệu thử có tên kết thúc bằng `_test`. Không dùng DSN dev. Cài mới hoặc nâng 004 có dữ liệu bằng cùng lệnh migrate. Revision 005 thêm `qa_answers`, `qa_evidence`, `qa_meter` và khóa liên kết. Thông tin đo tách khỏi nội dung để giữ được lịch sử phí khi xóa nguồn. Bản dev hiện hữu không được nâng bởi demo.

```powershell
$env:LEXORA_ENV = 'test'
$env:LEXORA_AI_PROVIDER_MODE = 'mock'
$env:LEXORA_AI_ONLINE_BUDGET_TOKENS = '0'
$env:LEXORA_VISION_ENABLED = '0'
python -m backend.postgres migrate
python -m pytest -q tests/test_day09_qa.py
python -m ruff check backend scripts/day08_eval.py scripts/day09_demo.py scripts/day09_eval.py scripts/day09_luna.py tests/test_day09_qa.py tests/conftest.py
python -m scripts.day08_eval --out tmp/day09-retrieval
python -m scripts.day09_eval
python -m scripts.day09_demo --port 18119
```

Hai lệnh đánh giá dùng PDF mẫu và schema tạm riêng. Lệnh cuối chạy API, ingestion, translation và phục hồi QA tại loopback. Tùy chọn `--empty` bỏ bước tải bộ đánh giá bổ sung. Khi mẫu cũ đã có version nhưng chưa có trang, chỉ lên lịch lập chỉ mục cho mẫu đúng băm. Web dùng `LEXORA_API_ORIGIN=http://127.0.0.1:18119` lúc build. Đăng nhập dev bằng Võ Lan để mở Market Days. Đóng backend demo sẽ hủy schema tạm.

## Reader Web và SongNgu

Bản gốc và bản tiếng Việt dùng chung hệ tọa độ. Khi người đọc chọn chế độ bố cục, Web chỉ gửi ID phiên bản, trang, job và chiều rộng. Backend nạp bản dịch đã lưu, đối chiếu chữ và tọa độ từng khối với đúng PDF theo SHA-256. Một tiến trình riêng dùng lại `songngu.pdf.pages.extract` và `songngu.pdf.layout.typeset`. Trình dàn trang giữ đồ họa gốc, chữ số trong bảng, màu, kiểu chữ và xoay trang. Ảnh PNG tối đa 16 triệu điểm ảnh. Khi không đặt được chữ hoặc bản gốc thay đổi, Web cho đọc văn bản. Cả hai chế độ dùng chung kết quả dịch, không gửi lại API.

Chỉ cho phép đọc trang của job đã lưu đúng chủ và phiên bản sau khi kiểm quyền. Máy chủ kiểm tra lại phiên, quyền và nội dung sau khi dựng hình. Không ghi bản dịch vào kho công khai. Xóa tệp tạm sau khi xử lý. Trang có chữ OCR từ Vision không cùng hình học Desktop sẽ dùng văn bản.

Các gợi ý tóm tắt, số liệu, so sánh và kiểm tra thông tin thiếu lấy các khối theo thứ tự đọc trong phạm vi đã cấp. Tối đa 20 khối ngoài tiêu đề và ô số, với ô số được gắn vào hàng. Vượt giới hạn yêu cầu chọn trang hoặc đoạn. Các câu hỏi cụ thể vẫn dùng tìm kiếm D. Bộ quy tắc tạo nhận định có kiểm tra nguồn, không bảo đảm trả lời mọi câu hỏi mở.

## Phiên Luna thủ công trên máy phát triển

Cần có PostgreSQL thử nghiệm riêng như trên. Đặt `LEXORA_SERVER_LUNA_API_KEY` trong môi trường tiến trình backend hoặc tệp `%LOCALAPPDATA%\LexoraDay09\.env` của người vận hành. Không dùng biến công khai phía trình duyệt. Chương trình chỉ lấy đúng tên khóa này và kiểm tra quyền model cấu hình trước khi bật Luna. Không đưa tệp vào Git.

```powershell
python -m scripts.day09_luna --port 18120 --spent 1187
```

Lệnh khởi động bình thường không gửi yêu cầu dịch. Web cần được dựng với `LEXORA_API_ORIGIN=http://127.0.0.1:18120`. Bản dịch và sổ giữ qua các lần chạy trong schema riêng `day09_reader` của cơ sở dữ liệu thử. Bản lưu nằm trong thư mục dữ liệu ứng dụng cục bộ. Bản dịch thật được ưu tiên hơn bản mô phỏng mới hơn khi máy chủ dùng Luna. Yêu cầu có job ID cụ thể vẫn chỉ đọc job đó.

Lần duy nhất được duyệt dùng thêm tùy chọn `--translate-market --prepare-only`, chỉ cho Market Days v1 của Võ Lan, một lô, dự toán tối đa 14.030 token. Nếu đã có job thật thì không gửi lại. Khi phục vụ Web, phần dịch không còn ngân sách cho một lần gửi mới. Chỉ mở lại bản lưu. Vision tắt. Phần hỏi đáp thủ công không đặt trần số câu, vẫn theo ngân sách 15.000 token trừ 1.187 đã dùng ở phiên cũ và usage QA trong schema hiện tại. Chi phí dịch được tách khỏi phần ngân sách này.

## Tệp backend và kiểm thử do Codex thay đổi

- `backend/app.py`, `backend/migrations/005_qa.sql`, `backend/migrations/__init__.py`
- `backend/qa/__init__.py`, `backend/qa/evidence.py`, `backend/qa/proof.py`, `backend/qa/provider.py`, `backend/qa/router.py`, `backend/qa/schemas.py`, `backend/qa/service.py`
- `backend/ai/repository.py`, `backend/ai/responses.py`, `backend/ai/router.py`, `backend/ai/service.py`, `backend/admin_ops/service.py`
- `backend/retrieval/queries.py`, `backend/retrieval/service.py`, `backend/translation/worker.py`, `backend/translation/service.py`, `backend/translation/router.py`, `backend/translation/layout.py`, `backend/translation/page_image.py`, `backend/vision/provider.py`, `backend/vision/service.py`
- `scripts/day08_eval.py`, `scripts/day09_demo.py`, `scripts/day09_eval.py`, `scripts/day09_luna.py`, `tests/conftest.py`, `tests/test_day09_qa.py`, `eval/day09/mock.json`, `.github/workflows/backend-postgres.yml`
