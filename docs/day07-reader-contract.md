# LEXORA-D07-READER

Backend `feat/day07-context-postgres`, local http://127.0.0.1:8000. Phiên đăng nhập và CSRF như Day 06. Không gửi khóa nhà cung cấp.

| API dưới /api | Thay đổi |
|---|---|
| POST /translation-estimate | multipart file, translation_context |
| POST /notebooks/{id}/documents | multipart như trước, thêm translation_estimate_id khi xác nhận auto_translate và translation_confirmed |
| GET /document-versions/{id}/translation-estimate | context, scope, page_number, block_ids phân cách bằng dấu phẩy |
| POST /document-versions/{id}/translation | JSON context, scope, confirmed=true, estimate_id từ dự toán. Idempotency-Key mới khi đổi yêu cầu. Trả 202 |
| GET /document-versions/{id}/translation | mặc định job mới nhất, lọc bằng context hoặc job_id. blocks[].sentences[] có source_sentence_id, document_version_id, block_id, page_number, source_text, target_text, sentence_index, start_offset, end_offset, rects, precision và warnings |
| POST /translation-jobs/{id}/{action} | pause, resume, cancel như Day 06 |

Chọn general, information_retrieval, product_safety hoặc tên ngành tối đa 80 ký tự. Dự toán và job trả requested_context, effective_context, glossary_version, prompt_version, fallback_reason. Ngành lạ dùng general và GLOSSARY_UNAVAILABLE. Đổi lựa chọn chỉ gọi dự toán. Khi nhận ESTIMATE_RECONFIRMATION_REQUIRED, lấy dự toán mới và hỏi lại.

Trang bắt đầu từ 1, câu từ 0 trong block. Offset theo Unicode code point [start,end). Dùng ID, không dò text. Rect [x0,y0,x1,y1] theo tỷ lệ 0–1, gốc trái trên, x sang phải và y xuống dưới. Tô toàn bộ rect theo trang. precision=block chỉ tô đoạn. Nếu sentences rỗng dùng bbox đoạn và giữ nguyên target_text, kể cả khi edited_at có giá trị. needs_ocr_pages giữ nguyên.

Từ worktree backend, tạo PDF hai trang bằng PowerShell rồi tải tệp qua Upload trong môi trường QA.

```powershell
..\SongNgu-Notebook\.runtime\Scripts\python.exe scripts\day07_fixture.py "$env:TEMP\lexora-day07-reader.pdf"
```

## Kiểm tra trên fixture

Dùng đường dẫn tệp mới khi chạy lại. Bản thử có 2 trang, 23 đoạn và 27 câu. Trang 1 chứa hai lần “The result was unchanged.” trong một đoạn, trang 2 thêm lần thứ ba. Rect đầu tiên có x từ 0,1 đến 0,4, rect thứ hai từ 0,412 đến 0,712. Tọa độ dựa trên page.rect của MuPDF sau CropBox và rotation. Nhân x với chiều rộng trang đang hiển thị, y với chiều cao. Không xoay thêm lần nữa. ID giữ nguyên khi tải lại cùng phiên bản. Bản upload mới có thể có ID khác.

Đây là một phần tử thật từ blocks[].sentences[] trong lần chạy mock trên PostgreSQL với information_retrieval.

```json
{
  "sentence_index": 0,
  "start_offset": 0,
  "end_offset": 25,
  "source_text": "The result was unchanged.",
  "precision": "sentence",
  "rects": [
    [
      0.1,
      0.14227,
      0.4,
      0.161005
    ]
  ],
  "source_sentence_id": "s_9bcb944f1c92cc2e8c3a935cf803ca3e",
  "document_version_id": "ver_785cefe9842e4fe7bf273ff98b8ca565",
  "block_id": "block_864a2fe132244bc8adedb6c0561ff4bd",
  "page_number": 1,
  "target_text": "[Mô phỏng — chưa dịch thật] The result was unchanged.",
  "warnings": []
}
```

Dự toán ngành chưa đăng ký trên cùng tài liệu trả các trường sau.

```json
{
  "requested_context": "Khảo cổ học",
  "effective_context": "general",
  "fallback_reason": "GLOSSARY_UNAVAILABLE",
  "glossary_version": "general-v1",
  "estimated_tokens": 18381
}
```

## Quy tắc đọc và xác nhận

- Dự toán không gọi AI. Truyền lại estimate_id từ cùng phiên và cùng lựa chọn. Khi upload dùng tên translation_estimate_id. Mã ràng buộc owner, hash nội dung, cấu hình, nhà cung cấp và dự toán. Luna bắt buộc có mã. Mock còn chấp nhận client Day 06 chỉ gửi xác nhận. Không gửi số token do client tính.
- Chọn scope full_document, page với page_number hoặc selection với block_ids. POST dùng mảng ID, GET dùng danh sách ngăn bằng dấu phẩy. GET không có job phù hợp trả job null và blocks rỗng. job_id không thuộc tài liệu trả 404. Các đoạn cùng cấu hình đã lưu trước đó được gộp theo trang và thứ tự đoạn. blocks[].job_id chỉ rõ job gốc. Bản sửa cùng cấu hình được ưu tiên.
- Giữ nhãn mô phỏng khi is_simulated bằng 1. Không hiển thị nội dung chưa hiệu đính như bản dịch đã duyệt. Các cảnh báo chỉ là gợi ý kiểm tra bằng quy tắc. Câu đổi trật tự tự nhiên hoặc đơn vị ngoài danh sách có thể bị đánh dấu nhầm hoặc bị bỏ sót. Không gửi lại tự động.

| Tình huống | Ví dụ trường liên quan | Xử lý |
|---|---|---|
| Không đủ hình học | `{"precision":"block","rects":[[0.1,0.2,0.8,0.3]]}` | Tô đoạn. Không vẽ nếu rect rỗng |
| Cũ hoặc đã sửa | `{"sentences":[],"edited_at":123}` | Dùng target_text, bbox của đoạn |
| Chưa rõ phản hồi | `{"status":"unknown","error_code":"WORKER_DISPATCH_INTERRUPTED"}` | Giữ reservation, chờ đối soát |
| Cần duyệt | `{"warnings":["QUANTITY_MISMATCH","NEGATION_MISMATCH"]}` | Đối chiếu câu gốc, kể cả SYMBOL_MISMATCH hoặc RECALL_CONTEXT |
| Hết quota | HTTP 429, `{"detail":{"code":"TOKEN_QUOTA_EXCEEDED","message":"Đã hết hạn mức token trong kỳ này."}}` | Giữ nguyên bản gốc |
| Cùng key, đổi ngành | HTTP 409, detail.code IDEMPOTENCY_CONFLICT | Tạo ý định mới sau xác nhận |
| Thiếu xác nhận | HTTP 422, detail.code TRANSLATION_CONSENT_REQUIRED | Hỏi lại trước khi tạo job |

Job cũ chưa hoàn thành và không có profile được dừng với TRANSLATION_PROFILE_CHANGED trước dispatch. UNKNOWN chỉ được đối soát qua công cụ server tin cậy. Không dùng retry HTTP để phát lại lệnh đã gửi.
