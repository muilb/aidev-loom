# ADR-039 — Gói giao diện: một trần cho phần nạp lúc mở app, một trần cho tổng
Trạng thái: proposed (chờ Owner chọn hai con số; accepted khi merge PR này)      Ngày: 2026-12-31

Thay thế (supersedes): quyết định 3 của [ADR-028](ADR-028-workflow-editor-library.md) (một trần 2,25 MiB cho cả gói). Phần còn lại của ADR-028 giữ nguyên. Số ADR lấy lại lúc gộp nếu trùng.

## Bối cảnh
- Trần đang có cộng mọi file JS và CSS. Màn chỉ nạp khi mở tính ngang phần nạp ngay, nên con số không cho biết app mở nhanh hay chậm.
- Các việc đang chờ gộp của F10 (session bắt đầu từ PR, màn kết quả) đưa gói lên 2 390 641 B, vượt trần 31 345 B.
- Bỏ phần thừa không đủ: đo từng phần bằng source map chỉ thấy khoảng 8 KB bỏ được, và 5 KB trong đó là chú thích cuối trang của Markdown, thứ người dùng thấy được.
- Trước T-05-64, lúc mở app nạp chữ của cả hai ngôn ngữ dù chỉ hiện một.

## Số đo
Đo bằng `scripts/size-check.ts` (T-05-64). "Nạp lúc mở app" = khung, màn Sessions và chữ của ngôn ngữ nặng hơn (tiếng Nhật), tính cả CSS.

| Bản | Nạp lúc mở app | Tổng |
|---|---|---|
| Trước T-05-64 (cả hai ngôn ngữ) | 1 515 058 B | 2 357 443 B |
| Sau T-05-64 | 1 367 693 B | 2 358 026 B |
| Sau T-05-64, thêm các việc đang chờ của F10 | 1 395 508 B | 2 390 641 B |

Dùng tiếng Việt thì phần nạp lúc mở app nhỏ hơn 45 950 B.

## Phương án
| Cách | Được gì, mất gì |
|---|---|
| **Hai trần** (chọn) | Phần người dùng phải chờ được giữ chặt; màn mới nạp sau thì tính vào tổng, rộng hơn |
| Giữ một trần, viết lại `i18next` | Bớt khoảng 50 KB (ước lượng), thêm mã phải tự nuôi, vài chức năng sau lại chạm trần |
| Giữ một trần, nén chuỗi | App không nhẹ hơn mà chữ đầu tiên hiện chậm hơn |
| Giữ một trần, nâng con số | Vẫn không biết phần nạp lúc mở app tăng hay giảm |

## Quyết định
1. `scripts/size-check.ts` có hai trần, tính bằng JS + CSS của bản build:

   | Trần | Con số | Đề xuất |
   |---|---|---|
   | Nạp lúc mở app | *Owner chọn* | **1,5 MiB** (1 572 864 B), còn khoảng 177 KB sau các việc đang chờ của F10 |
   | Tổng | *Owner chọn* | **2,75 MiB** (2 883 584 B), còn khoảng 493 KB sau các việc đang chờ của F10 |

2. Phần nạp lúc mở app gồm: khung, màn mặc định và mọi file hai phần đó import tĩnh, cộng chữ của ngôn ngữ nặng nhất. Đổi màn mặc định thì sửa danh sách trong
   `scripts/lib/opening-size.ts`; danh sách sai tên thì cổng báo lỗi, không đo hụt.
3. Lúc mở, app chỉ nạp chữ của ngôn ngữ đang dùng. Đổi ngôn ngữ thì nạp trọn ngôn ngữ kia rồi mới đổi.
4. Chạm trần nào cũng tìm phần cắt được trước. Nâng tiếp cần ADR mới có số đo.

## Hệ quả
- Màn, hộp thoại lớn và thư viện nặng phải nạp khi mở; đưa vào phần nạp ngay thì chạm trần chặt hơn trước.
- Các màn khác vẫn được tải lúc rảnh sau khi màn đầu đã hiện, nên tổng vẫn cần trần: nó là bộ nhớ và dung lượng cài đặt.
- PR này chỉ ghi quyết định; trần trong code vẫn là 2,25 MiB. Sau khi Owner chọn, một PR riêng đổi `scripts/size-check.ts`, `scripts/test/gates.test.ts`, 01 §3.2, 03 §5 và `README.md`.
