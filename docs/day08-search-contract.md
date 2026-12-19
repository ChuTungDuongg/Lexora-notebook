# Tìm nguồn Day 08

POST JSON, session và X-CSRF-Token như Reader. Cache-Control private, no-store.

POST /api/retrieval/search
```json
{"query":"doanh thu tháng 4","scope":{"type":"document_versions","ids":["ver_…"]},"top_k":5,"context":"general"}
```
query 1–500 ký tự, top_k 1–20. scope bắt buộc. document_versions cần 1–20 ID phân biệt, notebook cần đúng một ID trong ids, library bỏ ids. Không tự đổi scope. context và top_k mặc định như ví dụ.
Trả {mode:"lexical", results:Hit[], warnings:string[]}. Mảng rỗng là không khớp. warnings có thể gồm needs_ocr, index_not_ready, translation_unavailable, no_search_terms.

Hit có rank, document_id, document_version_id, version_number, title, page_number, excerpt, matched_language ("en" hoặc "vi"), spans. Mỗi span có block_id, source_sentence_id (string hoặc null), page_number, precision ("sentence", "block", "region" hoặc "page"), rects (mảng [x0,y0,x1,y1] chuẩn hóa Day 07).

POST /api/retrieval/resolve với {document_version_id, block_id, source_sentence_id} lấy từ hit và spans[0]. Trả trực tiếp Hit với rank 1. Dùng toàn bộ spans mới để mở phiên bản và tô vùng. 401/403/404 xóa kết quả. 409 nguồn chưa sẵn sàng. 422 sai request. Không dùng ID làm quyền. Không ghi query vào URL.

## Market Days · T01

Xem [request và kết quả đầu tiên](../eval/day08/report/examples.json) của D01, D03 và T01. Các ID thuộc schema thử và thay đổi mỗi lần nạp. Từ T01 lấy payload mở nguồn dưới đây.

```json
{
  "document_version_id": "ver_f0972d45cb3c4dce943063515ef72b2e",
  "block_id": "block_23925657e2da487d9d176f2ccd7fdc32",
  "source_sentence_id": "s_1e9ba30430c44883c383f1e81c2a7a4b"
}
```

So với Reader Day 07, một kết quả có thể gồm nhiều vị trí. T01 mở trang 1 với hàng April và cả sáu vùng liên quan. Dùng vị trí do resolve trả về, không dò theo chữ. Kết quả Vision đã duyệt chỉ tô cả vùng hoặc trang. Không tạo tọa độ câu từ ảnh. Xóa kết quả khi đổi tài khoản hoặc mất quyền.
