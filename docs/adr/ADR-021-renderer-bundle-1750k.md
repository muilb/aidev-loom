# ADR-021 — Trần bundle renderer 1,75 MiB
Trạng thái: proposed (đề xuất ở plan F17 §10 câu 1; accepted khi Owner duyệt con số và merge PR)      Ngày: 2026-12-29

Thay thế (supersedes): ADR-015 §3 (bundle renderer 1,5 MiB). ADR-015 §4 (trần package dịch vụ) giữ nguyên. Nội dung ADR-015 không
sửa, chỉ dòng trạng thái (03 §4.2).

## Bối cảnh
- Bundle renderer là tổng JS + CSS trong `apps/ui/dist`. Đo trên `main` ngày 2026-12-29 (`81409b27`): **1 555 336 B**, bằng 98,9 % trần
  1 572 864 B. Còn **17 528 B**.
- Bảng việc nhóm (F17) thêm màn Bảng việc, Settings › Trạm và chuỗi hai ngôn ngữ, ước 60 000 – 75 000 B ([plan F17](../v2/features/F17-team-board/plan.md) §6).
  Để so: màn Audit hiện khoảng 34 000 B gồm CSS, chưa tính chuỗi.
- Các file lớn nhất: khung app 872 635 B (gồm thư viện và chuỗi VI / JA), màn hội thoại 335 234 B, Settings 91 753 B, Projects 60 965 B.
- Cách đo cộng mọi file, nên tách file để tải sau không làm số đo giảm.

## Phương án
1. **Nâng trần lên 1,75 MiB** (chọn).
   - Ưu: đủ chỗ cho F17 mà không đụng code đang chạy; làn giao diện không phải chờ.
   - Nhược: gói được phép lớn thêm 256 KiB; nâng trần dễ làm quen tay, nên lần sau phải xét cắt trước.
2. **Cắt gói hiện tại, giữ 1,5 MiB.**
   - Ưu: gói không lớn thêm; mở app nhẹ hơn một chút.
   - Nhược: phải bớt ít nhất khoảng 45 000 – 60 000 B chỉ để F17 vừa khít, không còn chỗ cho việc sau. Phần dễ cắt đã cắt ở T-16-36
     (57 239 B: chuỗi dùng chung cây khoá, bỏ phần thư viện không dùng). Phần còn lại nằm ở khung app và màn hội thoại, tức là sửa
     hoặc thay thư viện trong code đang chạy tốt. Làn giao diện của F17 phải chờ việc này xong.

App đọc gói từ ổ đĩa, không tải qua mạng, nên lợi ích của cách 2 nhỏ so với rủi ro và thời gian chờ.

## Quyết định
1. Bundle renderer (JS + CSS trong `apps/ui/dist`) ≤ **1,75 MiB** (1 835 008 B). Cách đo giữ nguyên.
2. Nâng tiếp vẫn cần ADR, và ADR đó phải có số đo của cách cắt gói.

## Hệ quả
- Gói hiện tại bằng 84,8 % trần mới, còn 279 672 B. Thêm F17 theo ước tính thì khoảng 88 – 89 %.
- PR của làn giao diện F17 vẫn ghi gói tăng bao nhiêu byte (tasks F17 §2), để thấy sớm khi phình quá ước tính.
- Cái mất đi: trần không còn ép cắt gói trong lúc làm F17.
- Cùng PR với ADR này: `scripts/size-check.ts`, `scripts/test/gates.test.ts`, và con số ở 01 §3.2, 03 §5, `README.md`.
