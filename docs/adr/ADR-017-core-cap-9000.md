# ADR-017 — Trần lõi `kernel` 9 000 dòng
Trạng thái: superseded bởi [ADR-038](ADR-038-guard-event-log-split.md) (trần lõi 8 000); trước đó: proposed (Owner chọn "nâng trần lên 9K" ngày 2026-12-24 trong chat Claude Code của phiên Cloud; accepted khi Owner duyệt và merge PR)      Ngày: 2026-12-24

Thay thế (supersedes): ADR-015 §1, §2 (trần lõi 7 000, mức cảnh báo 6 300). ADR-015 §3, §4 (bundle renderer 1,5 MiB, trần package
dịch vụ) giữ nguyên. Nội dung ADR-015 không sửa, chỉ dòng trạng thái (03 §4.2).

## Bối cảnh
- ADR-015 đặt trần lõi `@aidev/kernel` 7 000 (mức cảnh báo 6 300) ngày 2026-12-21. Đo bằng `scripts/size-check.ts` trên
  `int/p2-2a` @ `434035bd` ngày 2026-12-24: **6 990 / 7 000**, đã qua mức cảnh báo từ lâu.
- Hai PR đang mở cùng cần thêm dòng vào lõi: #553 (T-04-32, trích đoạn chat ghi agent của từng lượt, +5) và #558 (T-06-50, nhãn
  "provider không bị giới hạn đọc", +10, đã cắt dòng cho vừa đúng 7 000). Mỗi PR riêng đều đạt `size-check`, nhưng PR vào sau sẽ
  vượt trần (7 005).
- Các task Phase 2 còn lại vẫn có phần chạm lõi (ví dụ header session tính nhãn theo phạm vi đọc hiện tại ở T-06-50, các việc phát
  hiện khi chạy thật ngày 23/12). Ở mức 7 000, mỗi task như vậy phải dời code trước, kéo dài từng PR.

## Quyết định
1. Trần lõi `@aidev/kernel` là **9 000** dòng, không gắn với phase. Mức cảnh báo 90 % là **8 100**. Nâng tiếp vẫn cần ADR.
2. Plan chạm lõi vẫn ghi số dòng dự kiến; tổng dự kiến vượt **8 100** thì plan đó đề xuất tách tiếp hoặc ADR, quyết ở bước plan.
3. Bundle renderer và trần các package dịch vụ không đổi (ADR-015 §3, §4; ADR-014 §4; ADR-016).

## Phương án đã cân nhắc
- **Dời một phần lõi sang package dịch vụ, giữ 7 000** (ADR-014 §3; đòn bẩy dự phòng `events/verify.ts` của ADR-015 vẫn còn). Tạo
  được vài chục đến vài trăm dòng, đủ cho hai PR đang mở nhưng không đủ cho phần còn lại của Phase 2, và thêm một PR tái cấu trúc
  lõi mức 2 trong lúc các làn đang chạy. Vẫn là hướng nên làm khi soạn plan Phase 3.
- **Cắt dòng trong từng PR cho vừa.** Gộp dòng hoặc bỏ chú thích chỉ để đếm, giảm độ dễ đọc; không chọn.

## Hệ quả
- 01 §3.2, `README.md` và kế hoạch Phase 2 ghi trần mới (cùng PR với ADR này).
- `scripts/size-check.ts` và `scripts/test/gates.test.ts` sửa trong một PR code riêng như ADR-015, ADR-016 (03 §7).
- Sau khi cả hai PR vào `main` và đồng bộ xuống `int/p2-2a`, #553 và #558 vào được theo thứ tự bất kỳ. Lõi khoảng 7 005 / 9 000
  (~78 %), dưới mức cảnh báo.
- Cái mất đi: trần rộng hơn thì ít sức ép tách lõi sớm. Việc tách xét lại khi soạn plan Phase 3 (xem Phương án).
