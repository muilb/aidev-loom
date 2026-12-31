# ADR-039 — Gói giao diện: một trần cho phần nạp lúc mở app, một trần cho tổng
Trạng thái: proposed (chờ Owner chọn hai con số; accepted khi merge PR này)      Ngày: 2026-12-31

Thay thế (supersedes): quyết định 3 của [ADR-028](ADR-028-workflow-editor-library.md) (một trần 2,25 MiB cho cả gói). Phần còn lại của ADR-028 giữ nguyên. Số ADR lấy lại lúc gộp nếu trùng.

## Bối cảnh
- Trần đang có cộng mọi file JS và CSS. Màn chỉ nạp khi mở tính ngang phần nạp ngay, nên con số không cho biết app mở nhanh hay chậm.
- Các phần đã code xong mà chưa gộp (session bắt đầu từ PR, màn kết quả review, đăng nhận xét lên PR và các sửa nhỏ) đưa gói lên 2 410 888 B, vượt trần 51 592 B.
- Bỏ phần thừa không đủ: đo từng phần bằng source map chỉ thấy khoảng 8 KB bỏ được, và 5 KB trong đó là chú thích cuối trang của Markdown, thứ người dùng thấy được.
- Trước T-05-64, lúc mở app nạp chữ của cả hai ngôn ngữ dù chỉ hiện một.

## Số đo
Đo bằng `scripts/size-check.ts` của T-05-64, JS + CSS trong `apps/ui/dist`. App mở lại màn dùng lần trước, nên "nạp lúc mở app" lấy **màn nặng nhất** trong các màn có thể mở lại, kèm ô soạn (CodeMirror) cho màn Workflows, và ngôn ngữ nặng hơn (tiếng Nhật). Ở mọi dòng dưới đây màn nặng nhất là Workflows.

| Commit | Bản | Nạp lúc mở app | Tổng |
|---|---|---|---|
| `df412f83` | `int`, trước T-05-64 (cả hai ngôn ngữ) | 1 522 640 B | 2 358 396 B |
| `7663c08a` | T-05-64 | 1 375 125 B | 2 358 979 B |
| `f66c78e1` | thêm các phần của session bắt đầu từ PR, màn kết quả và các sửa nhỏ | 1 404 344 B | 2 395 292 B |
| `453ae062` | thêm đăng nhận xét lên PR (T-10-64, 65, 66) | 1 407 983 B | 2 410 888 B |

Hai dòng cuối là bản ghép thử ở nhánh `p3/ghep/chuyen-d`. Dòng đầu dùng cùng cách tính nhưng chạy riêng, vì bản đó chưa có cổng đo.

## Phương án
| Cách | Được gì, mất gì |
|---|---|
| **Hai trần** (chọn) | Phần người dùng phải chờ được giữ chặt; màn mới nạp sau thì tính vào tổng, rộng hơn |
| Giữ một trần, viết lại `i18next` | Bớt khoảng 50 KB (ước lượng), thêm mã phải tự nuôi, vài chức năng sau lại chạm trần |
| Giữ một trần, nén chuỗi | App không nhẹ hơn mà chữ đầu tiên hiện chậm hơn |
| Giữ một trần, nâng con số | Vẫn không biết phần nạp lúc mở app tăng hay giảm |
| Nạp chữ theo từng màn | Giảm phần nạp lúc mở app, nhiều nhất là 204 KB (toàn bộ chữ tiếng Nhật ở `453ae062`), thực tế ít hơn vì khung và màn đang mở vẫn cần chữ. Tổng không giảm nên không thay được việc nới trần tổng. Mở màn lần đầu phải chờ thêm một tệp. **Để dành: thử cách này trước khi xin nâng trần lúc mở app** |

## Quyết định
1. `scripts/size-check.ts` có hai trần, tính bằng JS + CSS của bản build:

   | Trần | Con số | Đề xuất |
   |---|---|---|
   | Nạp lúc mở app | *Owner chọn* | **1,5 MiB** (1 572 864 B), còn 164 881 B so với `453ae062` |
   | Tổng | *Owner chọn* | **2,5 MiB** (2 621 440 B), còn 210 552 B so với `453ae062` |

2. Phần nạp lúc mở app gồm: khung, màn nặng nhất trong các màn app có thể mở lại, mọi file hai phần đó import tĩnh, phần màn cần ngay khi hiện (hội thoại, ô soạn), cộng chữ của ngôn ngữ nặng nhất.
3. Phần được phép nạp sau phải có tên trong `scripts/lib/opening-size.ts`, kèm lý do người dùng không phải chờ nó khi mở app. Phần tải sau không có trong danh sách, hoặc tên trong danh sách không còn, thì cổng báo lỗi.
4. Lúc mở, app chỉ nạp chữ của ngôn ngữ đang dùng. Đổi ngôn ngữ thì nạp trọn ngôn ngữ kia rồi mới đổi.
5. Chạm trần nào cũng tìm phần cắt được trước. Nâng tiếp cần ADR mới có số đo.

## Hệ quả
- Màn, hộp thoại lớn và thư viện nặng phải nạp khi mở; đưa vào phần nạp ngay thì chạm trần chặt hơn.
- Các màn khác vẫn được tải lúc rảnh sau khi màn đầu đã hiện, nên tổng vẫn cần trần: nó là bộ nhớ và dung lượng cài đặt.
- PR này chỉ ghi quyết định; trần trong code vẫn là 2,25 MiB. Sau khi Owner chọn, một PR riêng đổi `scripts/size-check.ts`, `scripts/test/gates.test.ts`, ghi chú đầu file `apps/ui/vite.config.ts`, 01 §3.2, 03 §5 và `README.md`.
- Dòng trạng thái của ADR-028 ghi "quyết định 3 superseded by ADR-039".
