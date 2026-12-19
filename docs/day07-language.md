# Day 07 — Đối chiếu ngôn ngữ bằng VinAI trên máy

Phép thử độc lập dùng `songngu.translation.translator.Translator`, mô hình VinAI en→vi INT8 có sẵn, CPU, Python 3.12.16, CTranslate2 4.9.3 và SentencePiece 0.2.3. SHA-256 của `model.bin` là `6ccfe7a10e46c94cb71c0c515db7ec6b02ec9f155ac51817f8931bf2fd0bd762`. Nhà chuyển đổi chưa xác định phiên bản trọng số gốc. Mỗi mẫu chạy riêng với thuật ngữ như bên dưới. R1, R2 và cặp mới chạy thêm một lượt mặc định để đối chiếu. Phép thử này không gọi API Web, Luna hoặc dịch vụ mạng. Chưa có chuyên gia duyệt.

| Mẫu từ PDF tổng hợp | Tiêu chí | Đầu ra VinAI có thuật ngữ, hoặc mặc định cho R3, R4, R6 | Kết luận theo tiêu chí |
|---|---|---|---|
| R1 · truy xuất | Chỉ số tìm đủ tài liệu, 92%, Recall@5 và 0.85 | Người truy tìm đã đạt được 92% độ bao phủ. Recall@5 là 0,85. | Đúng chỉ số và số liệu. Chuyên gia truy xuất cần sửa “Người truy tìm” nếu chủ thể là bộ truy xuất. |
| R2 · an toàn sản phẩm | Thu hồi 120 thiết bị | Nhà sản xuất đã phát hành một thu hồi gồm 120 thiết bị. | Đúng nghĩa hẹp. Biên tập viên cần sửa cách diễn đạt “phát hành một thu hồi”. |
| R3 · tổng quát | Cấm vượt 5 mg, giữ 12.5 mm | Liều không được vượt quá 5 mg. Khoảng cách là 12.5 mm. | Đạt về phủ định và hai cặp số, đơn vị. |
| R4 · tổng quát | 3.5%, công thức F = ma | Lợi ích là 3.5%. Công thức là F = ma. | Đạt số liệu và biểu thức. Cần ngữ cảnh kỹ thuật để duyệt từ “gain”. |
| Cặp mới · truy xuất | Chỉ số tốt hơn sau khi lập chỉ mục | Độ bao phủ được cải thiện sau khi chúng tôi lập chỉ mục các tóm tắt còn thiếu. | Đạt về nghĩa. |
| Cặp mới · an toàn sản phẩm | Đợt thu hồi đồ chơi ảnh hưởng ba nhà máy | Đồ chơi thu hồi đã ảnh hưởng đến ba nhà máy. | Cần duyệt. Có từ “thu hồi” nhưng chủ thể có thể bị hiểu nhầm thành đồ chơi. |
| R6 · tổng quát | Kết quả không đổi | Kết quả không thay đổi. | Đạt về nghĩa. Vị trí từng lần lặp được kiểm tra riêng ở backend. |

Ở lượt mặc định, R1 cho “Người truy tìm đã thu hồi 92%. Recall@5 là 0,85.” và mẫu truy xuất mới bắt đầu bằng “Nhớ lại cải thiện”. Cả hai đều sai nghĩa và được gắn `RECALL_CONTEXT` khi đối chiếu theo ngành truy xuất. Hai bản mặc định về an toàn sản phẩm tự nhiên hơn, lần lượt là “Nhà sản xuất đã thu hồi 120 thiết bị.” và “Việc thu hồi đồ chơi đã ảnh hưởng đến ba nhà máy.” Không thể suy ra bộ thuật ngữ luôn cải thiện chất lượng.

R5 là kiểm thử chọn ngành chưa đăng ký tại API. VinAI không phân giải tên ngành. Các quy tắc trong `quality.py` so sánh dãy số kèm đơn vị nhận diện được, một số ký hiệu, công thức đơn giản, dấu hiệu phủ định và cách hiểu trái ngành của “recall”. Chúng có thể cảnh báo thừa khi đảo trật tự câu hợp lệ, hoặc bỏ sót khi bản dịch đổi chủ thể, đảo phạm vi phủ định hay dùng đơn vị ngoài danh sách. Không có cảnh báo chỉ có nghĩa là các quy tắc này không phát hiện sai lệch.

## Chạy lại trong PowerShell tại worktree backend

```powershell
$env:PYTHONUTF8='1'
@'
from pathlib import Path
from songngu.translation.translator import Translator
from scripts.day07_fixture import EXAMPLES, REPEATED

model = Translator(Path("../SongNgu-Notebook/models"))
ir = {"recall": "độ bao phủ", "precision": "độ chính xác", "Recall@5": "Recall@5"}
safety = {"recall": "thu hồi", "safety notice": "thông báo an toàn"}
for text, terms in zip((*EXAMPLES, REPEATED), [ir, safety, None, None, ir, safety, None], strict=True):
    plain = model.translate([text])[0]
    actual = model.translate([text], terms=terms)[0] if terms else plain
    print(text, plain, actual, sep=" | ")
'@ | ..\SongNgu-Notebook\.runtime\Scripts\python.exe -
```
