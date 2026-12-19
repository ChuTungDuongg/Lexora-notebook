# Reader Day 09 · Hỏi đáp và mở nguồn

Các đường dẫn dưới đây đã gồm `/api`. Dùng cookie phiên hiện tại. POST yêu cầu `X-CSRF-Token`. Dữ liệu cá nhân có `Cache-Control: private, no-store`. Mỗi lượt chỉ có một phiên bản PDF. Hợp đồng tìm kiếm và kiểu Hit xem [Day 08](day08-search-contract.md).

## Gửi và đọc lại

Gửi một lần đến `POST /api/qa/answers` với `Idempotency-Key` ngẫu nhiên, 1–240 ký tự ASCII hiển thị, không có khoảng trắng. Giữ khóa và body trong khi đang chờ. Khi biết mã câu trả lời, dùng `GET /api/qa/answers/{answer_id}`. Khi mất phản hồi đầu tiên, gửi lại cùng khóa và nội dung. Server kiểm lại quyền. Khóa thuộc người dùng. Chỉ tạo khóa khác khi người dùng chủ động hỏi câu mới. Không gọi thêm `POST /api/ai/operations`.

```json
{"document_version_id":"ver_demo","prompt":"Doanh thu tháng 4 là bao nhiêu? Hãy đối chiếu bảng với giá mỗi giỏ.","scope":"document","model":"lexora_ai","context":"general"}
```

| Phạm vi | Trường bổ sung |
|---|---|
| `document` mặc định | Không có |
| `page` | `"page_number":1`, bắt đầu từ 1 |
| `selection` | `"selection":[{"block_id":"block_demo","source_sentence_id":null}]` |

Câu hỏi dài 1–500 ký tự. Context mặc định general. Chọn 1–20 vị trí phân biệt từ câu gốc Reader hoặc `spans` của Hit. Null là cả block. Khi chọn hàng, gửi đủ từng vị trí trong hàng. Riêng câu đơn giá cần chọn thêm. Không truyền tọa độ, text nguồn, chi phí, user hay client_source. Đổi thứ tự các lựa chọn không tạo lượt mới. Tìm nguồn qua `POST /api/retrieval/search` với `{"query":"doanh thu tháng 4","scope":{"type":"document_versions","ids":["ver_demo"]},"top_k":5}`. Không cần tìm trước khi hỏi toàn PDF.

## Kết quả

HTTP 200 khi kết thúc, 202 khi pending. Ví dụ T01 trong [kết quả chạy mock](../eval/day09/mock.json) đã rút gọn ID. Số dư phụ thuộc thứ tự các lượt.

```json
{
  "answer_id":"a","operation_id":"o","answer_status":"answered","billing_status":"settled",
  "is_simulated":true,"reused":false,"reason":null,"warnings":["translation_unavailable"],
  "claims":[{"text":"Doanh thu tháng 4 là 1.500 USD (150 giỏ × 10 USD/giỏ).","citation_ids":["c1","c2"]}],
  "citations":[
    {"id":"c1","document_version_id":"ver_demo","page_number":1,"label":"Trang 1 · April"},
    {"id":"c2","document_version_id":"ver_demo","page_number":1,"label":"Trang 1"}
  ],
  "usage":{"billing_period":"2026-12","available_before":194575,"reserved_tokens":3036,
    "held_tokens":0,"provider_tokens":480,"plan_charged_tokens":480,"released_tokens":2556,"available_after":194095}
}
```

Chỉ render text thuần từ claims, đánh số theo thứ tự citations. GET trả reused=false. POST lặp lại trả reused=true. Mã citation chỉ dùng trong câu trả lời tương ứng.

| answer_status | billing_status | Hiển thị |
|---|---|---|
| answered | settled | Nhận định đã kiểm tra |
| insufficient_evidence | no_charge | Không có operation, số token bằng 0, hiện reason |
| insufficient_evidence | settled | Provider đã từ chối sau khi xử lý, hiện reason |
| provider_error | released hoặc settled | Chưa gửi, bị từ chối hoặc đầu ra không xác minh được |
| pending | held, dispatched hoặc unknown | Chờ hoặc đang đối soát, chỉ làm mới GET |
| cancelled | released hoặc settled | Không có nội dung. Hủy sau khi gửi vẫn có thể tính phí |

Ví dụ trường thay đổi khi từ chối trước khi giữ token và khi timeout sau dispatch

```json
{"operation_id":null,"answer_status":"insufficient_evidence","billing_status":"no_charge","reason":"Chưa đủ dữ liệu về chi phí để xác định lợi nhuận.","claims":[],"citations":[]}
```
```json
{"answer_status":"pending","billing_status":"unknown","claims":[],"citations":[],"usage":{"billing_period":"2026-12","available_before":200000,"reserved_tokens":3036,"held_tokens":3036,"provider_tokens":null,"plan_charged_tokens":null,"released_tokens":null,"available_after":null}}
```

`reserved_tokens` là mức giữ ban đầu. `held_tokens` là mức còn giữ. `provider_tokens` là phép đo độc lập. Dùng `plan_charged_tokens` làm phí của lượt. Khi có tác vụ khác đồng thời, hiệu số dư có thể khác phí. Không cộng bucket phụ vào tổng. Xem thêm `GET /api/user/quota`, `GET /api/user/usage`, `GET /api/ai/operations`, `GET /api/ai/operations/{operation_id}`, `POST /api/ai/operations/{operation_id}/cancel`. Lịch sử tài chính không trả text và ID nguồn QA.

## Trình bày trong Reader

Theo yêu cầu sau khi xem demo, Chat AI hiển thị câu hỏi, câu trả lời và số nguồn có thể mở. Bỏ bảng đối soát từng lượt, biểu đồ số dư, nhãn dịch vụ thật và nhãn quyết toán khỏi hội thoại. Vẫn nhận biết chế độ mô phỏng, tình trạng chờ và lỗi cần xử lý. Dữ liệu usage của API phục vụ đối soát riêng. Đổi cách trình bày không thay đổi phí, quyền hay hạn mức. Mỗi câu hỏi độc lập và chỉ dựa trên nguồn được phép của lượt đó.

## Mở lại

`GET /api/qa/answers/{answer_id}/citations/{id}` trả Hit trực tiếp, thêm id và label. Chỉ sau HTTP 200 mới mở document_version_id được trả, dùng toàn bộ spans theo từng page_number, rects chuẩn hóa từ góc trên trái. Dùng precision sentence, block, page hoặc region đúng cấp. T01 có 6 vùng cho hàng April và một nguồn khác cho giá. Không tìm bằng chuỗi và không ghi vào citation chung.

Lỗi nghiệp vụ có dạng `{"detail":{"code":"SOURCE_CHANGED","message":"Nguồn đã thay đổi. Vui lòng chọn lại."}}`. Lỗi schema 422 dùng mảng detail của FastAPI. Xóa nội dung, highlight và kết quả chờ của phiên cũ khi gặp 401, 403 hoặc 404. Với 409 IDEMPOTENCY_CONFLICT không tự tạo khóa mới. Với SOURCE_CHANGED, INDEX_NOT_READY hoặc NEEDS_OCR yêu cầu chọn lại hoặc hoàn thành xử lý. Lỗi 429 do quota, số tác vụ hoặc ngân sách. 503 do cấu hình provider. Không tự đổi model. Cảnh báo translation_unavailable vẫn cho phép dùng nguồn gốc.

## Dàn trang tiếng Việt

`GET /api/document-versions/{version_id}/translation/pages/{page_number}?job_id={job_id}&width=1600` cần phiên hợp lệ và quyền đọc tài liệu. Số trang từ 1, chiều rộng tùy chọn 640–2400. Chỉ nhận job thật đã hoàn tất hoặc có phần đã dịch, có khối tiếng Việt trên trang tương ứng. HTTP 200 trả ảnh PNG và `X-Layout-Warnings` là số khối cần người đọc xem lại. Không lưu cache dùng chung. Tọa độ vùng tương tác lấy từ `bbox` đã chuẩn hóa của từng khối trong API bản dịch.

- 401, 403 hoặc mất quyền đọc cần xóa dữ liệu của phiên trước.
- 404 khi không có tài liệu hoặc job tương ứng. 422 khi tham số sai. 409 khi không khớp phiên bản hoặc không thể dàn trang. 503 khi bận.
- Chuyển sang văn bản để xem câu gốc, sao chép và đọc khi bố cục không khả dụng. Không gọi dịch lại khi mở trang, đổi chế độ hoặc hết thời gian chờ.
- Dự toán 0 với bản dịch tương thích đã lưu cho phép mở lại miễn phí. Khi không có chữ và cũng không có bản lưu, yêu cầu chọn phạm vi có chữ thay vì xác nhận một tác vụ rỗng.
