# Lexora · Báo cáo Audit & Redesign Trước Day 07

- **Nhánh làm việc:** `refactor/pre-day07-ui-infra` (tách từ `origin/main` `5ea33e80`, PR #8 Day 06)
- **Môi trường kiểm thử:** Stack cách ly cục bộ (SQLite/WAL + kho private tạm + mock AI provider, `LEXORA_AI_ONLINE_BUDGET_TOKENS=0`, không gọi API trả phí, không dùng khóa thật)
- **Kết luận sẵn sàng Day 07:** **ĐỦ ĐIỀU KIỆN BƯỚC SANG DAY 07** (còn các hạng mục thuộc phạm vi Day 07 24/12 cần triển khai và kiểm định tiếp khi nối provider thật).

---

## 1. Hướng thiết kế đã chọn & Lý do

- **Concept thắng:** **Option B — Research Studio** (bảng màu trung tính slate/zinc kết hợp điểm nhấn cobalt/indigo, hỗ trợ đầy đủ Light/Dark và VI/EN; bỏ hoàn toàn màu xanh rêu và khóa cuộn 780 ms của bản cũ).
- **Lý do chọn:** Option B hiển thị dấu tiếng Việt rõ nét ở cả hai theme (Option A gặp lỗi glyph serif tiếng Việt), nổi bật vùng chiếu câu gốc/bbox trong Reader và mở rộng đồng nhất sang toàn bộ hệ sản phẩm:
  - **Landing (cảm hứng Dantora):** Tiêu đề biên tập gọn, bản xem trước đọc song ngữ thật, giữ lại khu vực tương tác **22 lĩnh vực khoa học** kèm biểu tượng hạt mực đã chuyển sang bảng màu Research Studio (tôn trọng `prefers-reduced-motion`, không khóa cuộn).
  - **User Library & Reader (cảm hứng NotebookLM + đọc song ngữ):** Giữ thanh điều hướng phía trên; danh sách PDF hiển thị ngay cùng thanh hạn mức rõ ràng; Reader rút gọn còn 2 thanh điều khiển trên cùng, mặc định **đóng** thanh Trợ lý ở `≤ 1440px` để tối đa diện tích 2 cột Gốc/Dịch; mobile chuyển Gốc/Bản dịch giữ nguyên vị trí cuộn.
  - **Admin & Staff (cảm hứng Linear):** Admin giữ cây điều hướng trái có nhóm đóng/mở, deep link, phím tắt và mobile drawer; Staff dùng chung hệ component, đưa thao tác xử lý cảnh báo lên đầu, bổ sung ngăn chi tiết phiếu và cô lập nghiêm dữ liệu quản trị/riêng tư.

---

## 2. Bảng số đo Trước / Sau

| Hạng mục đo | Trước (Baseline `5ea33e80`) | Sau (`refactor/pre-day07-ui-infra`) | Ghi chú / Bằng chứng |
|---|---:|---:|---|
| Reader idle 60 giây | 40 requests / 25.740 bytes | **0 requests / 0 bytes** | Smart polling (`useSmartRefresh`): chỉ poll 4s khi có job đang chạy, dừng khi tab ẩn, `AbortController`, đồng bộ đa tab qua `BroadcastChannel`/`storage` |
| Đọc 50 mục lịch sử (SQL) | 102 SELECTs | **3 SELECTs** (repo) / **5 SELECTs** (HTTP) | Batching + index, giữ nguyên API contract |
| Worker heartbeat (2/2 worker) | Luôn báo `unknown` | **`alive` / `stale` (>15s) / `unknown`** | Chu kỳ 5s cho cả Ingestion & Translation worker, hiển thị trực tiếp trên Monitoring |
| Recovery sau crash publish | 1 orphan PDF + 1 lock + 1 staging chưa đối soát | **Inventory & đối soát an toàn** | Không xóa/tự gắn file thật; lock mới tự giải phóng ở cấp OS khi process chết |
| Kích thước component lớn | `UserWorkspace` 1.554 · `Reader` 869 · `AdminOps` 736 | **`1.174` · `719` · `453`** | Tách `AccountQuotaPanel`, `ReaderToolbar`, `OpsPresentation`, `StaffTaskDetails`, `useSmartRefresh` |
| Kiểm tra giao diện & tương phản | 66 ảnh baseline, 34 màu hardcode, 8 gradient | **120 ảnh after, 0 overflow ngang, 0 lỗi JS** | 16/16 cặp màu đạt tương phản `≥ 4,5:1`; đổi pane mobile giữ nguyên `200 → 200 px` |

---

## 3. Bằng chứng trực quan & Báo cáo chi tiết

- So sánh Trước / Sau các màn chính: [output/pre-day07/after/before-after-compare.png](../output/pre-day07/after/before-after-compare.png)
- So sánh 2 Prototype Reader (Option A vs Option B): [output/pre-day07/prototypes/reader-options-compare.png](../output/pre-day07/prototypes/reader-options-compare.png)
- Contact sheet Baseline (66 ảnh): [output/pre-day07/baseline/contact-sheet.png](../output/pre-day07/baseline/contact-sheet.png)
- Contact sheet After (120 ảnh): [output/pre-day07/after/contact-sheet.png](../output/pre-day07/after/contact-sheet.png)
- Chi tiết audit hạ tầng & bản vá: [output/pre-day07/infra-audit-m1.md](../output/pre-day07/infra-audit-m1.md), [output/pre-day07/infra-fixes-m2.md](../output/pre-day07/infra-fixes-m2.md)
- Chi tiết audit UX & kiểm thử giao diện: [output/pre-day07/ux-audit-m1.md](../output/pre-day07/ux-audit-m1.md), [output/pre-day07/ux-after-m3.md](../output/pre-day07/ux-after-m3.md)

---

## 4. Các vấn đề hạ tầng & Tiêu chí mở rộng SQLite

### 3 vấn đề quan trọng nhất đã phát hiện và xử lý
1. **P1 — Orphan PDF / lock / staging sau crash publish:** Đã bổ sung cơ chế inventory và dọn lock an toàn (lock mới gắn OS lock tự giải phóng khi process dừng; file orphan được ghi nhận đối soát, không tự xóa dữ liệu).
2. **P2 — N+1 query ở lịch sử 50 mục (102 SELECTs):** Đã gom truy vấn batch + index xuống còn 3 SELECTs ở tầng repository (5 SELECTs toàn HTTP request) kèm test khẳng định số lượng SELECT.
3. **P2 — Polling 3 giây liên tục khi Reader idle & Heartbeat worker luôn `unknown`:** Đã chuyển sang smart polling không phát sinh request khi idle và bổ sung heartbeat 5s / ngưỡng stale 15s cho cả hai worker.

### Tiêu chí backlog cân nhắc chuyển từ SQLite sang PostgreSQL
- Không rewrite backend ở giai đoạn hiện tại (SQLite + WAL đáp ứng tốt tải local/P0).
- Chỉ kích hoạt migration khi đạt một trong các ngưỡng: độ trễ ghi `p95 > 100 ms` dưới tải thật, số worker ghi đồng thời vượt quá `10–20` tiến trình, hoặc triển khai đa node không dùng chung ổ đĩa cục bộ.

---

## 5. Kết quả kiểm thử

### Đã chạy & đạt
- **Backend pytest (tích hợp + 14 test mới):** `454 passed, 2 skipped, 0 failed`
- **Frontend (`frontend/web`):** `npm run lint` (0 lỗi, 0 cảnh báo), `npm run typecheck` (pass), `npm run build` (pass)
- **Playwright E2E:**
  - Day 02 (Auth / RBAC / Session): `19 passed`
  - Day 03 (Library / Isolation): `10 passed`
  - Day 04 (Ingestion / Progress / Reader): `7 passed` (đã cập nhật 1 locator mở mục `Sắp xếp theo notebook` cho case reload)
  - Day 06 (Translation / Reader): `4 passed`
  - Day 06 Admin Ops (4 màn + heartbeat): `2 passed`
  - Pre-Day07 Integrated (trùng câu, zoom/resize/mobile, quota): `3 passed`
  - Desktop U03 offline: `2 passed`

### Chưa chạy / Giới hạn cần lưu ý
- **CI remote (GitHub Actions):** Chưa truy vấn được trạng thái trực tuyến vì `gh` chưa đăng nhập cục bộ; đã đối chiếu cục bộ các bước trong `.github/workflows/quality.yml`.
- **Provider Luna thật:** Chưa kiểm định dịch thật và chi phí thật theo quy định không gọi API trả phí trong đợt review này (mọi ca dịch dùng mock provider có nhãn rõ ràng).

---

## 6. Mức sẵn sàng Day 07 (24/12)

- **Đã đạt điều kiện kỹ thuật nền:** Hai câu trùng chữ ở hai vị trí khác nhau giữ block ID riêng và định vị đúng `version`, `page`, `bbox` ngay cả sau zoom, resize và đổi pane Gốc/Bản dịch trên mobile; luồng tạo job, giữ/chốt token, phân quyền A/B/Staff/Admin và Monitoring đều ổn định.
- **Các phần chưa làm (thuộc phạm vi Day 07 — không kết luận chất lượng ngôn ngữ từ mock):**
  - Kiểm định độ chính xác ngữ nghĩa/recall theo từng ngành khoa học với model thật.
  - Kiểm định bảo toàn con số, công thức và đơn vị đo.
  - Ứng xử cho ngành chưa có từ điển thuật ngữ riêng.
  - Đồng bộ cuộn hai chiều mượt giữa cột Gốc và cột Bản dịch.
  - Kiểm định ranh giới chuyển đổi và hạch toán thật giữa `mock` và Luna provider thật.

---

## 7. Luồng điển hình để trình bày với Mentor: Từ nút "Tự động dịch" đến Worker và Sổ Token

1. **Dự toán & Xác nhận (UI → API):** Khi người dùng tải PDF ở chế độ *Tự động dịch*, hệ thống luôn mặc định chế độ *Chỉ đọc (0 AI)* cho tới khi người dùng xem ước lượng token và bấm xác nhận rõ ràng.
2. **Giữ chỗ idempotent (API → Token Ledger):** API tạo bản ghi job dịch gắn `idempotency_key` và tạo một khoản **reservation** (đang giữ) duy nhất trong sổ token, bảo đảm tải lại trang hoặc bấm lặp không trừ trùng.
3. **Thực thi bền vững ngoài trình duyệt (Translation Worker):** Worker độc lập lấy lease job, dịch từng batch và ghi **checkpoint** vào SQLite/WAL sau mỗi batch. Nếu người dùng đóng tab giữa chừng, job vẫn chạy đủ các batch và hiển thị tiến độ/kết quả khi mở lại.
4. **Bảo vệ trường hợp mất kết nối sau dispatch (AI Gateway → `UNKNOWN`):** Nếu worker dừng sau khi đã gửi yêu cầu sang Gateway mà chưa xác nhận được usage, hệ thống giữ trạng thái **`UNKNOWN`** và **không tự gửi lại**, tránh phát sinh chi phí kép; quản trị viên thấy ngay trên màn Monitoring.
5. **Chốt sổ một lần (Finalization):** Khi hoàn tất, Gateway trả usage thực tế để sổ token **finalize** đúng một lần (trừ số thực dùng theo thứ tự gói Free / gói trả / hỗ trợ Free và hoàn phần chênh lệch nếu ước lượng cao hơn thực tế), đồng thời lưu cache theo `(owner, version, model, config, provider)` — kết quả `mock` không bao giờ được trả thay kết quả thật.
