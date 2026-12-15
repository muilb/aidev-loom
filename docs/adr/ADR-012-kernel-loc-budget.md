# ADR-012 — Nâng ngân sách LOC `kernel` cho Phase 1, bắt buộc tách package trước Phase 2
Trạng thái: superseded by [ADR-013](ADR-013-kernel-split.md) (ADR-013 Owner duyệt 2026-12-15; hiệu lực khi PR tách `kernel` merge). Trước đó: accepted (Owner chọn phương án 2 trong phiên điều phối, 2026-12-10; Owner yêu cầu xem xét tách package sau này để dễ bảo trì)      Ngày: 2026-12-10

## Bối cảnh
01 §3.2 đặt ngân sách cho package `kernel`: tối đa **4 000 dòng ở v1** (không tính test); vượt thì phải có ADR. `scripts/size-check.ts` (cổng CI) fail khi vượt.

Số liệu đo ngày 2026-12-10, đếm bằng `measure()` của `size-check`:
- `main` sau khi merge chuỗi luồng A (#14 → #73, #42) và #19: **3 869** dòng.
- `main` cộng 4 PR kernel còn lại của luồng B (#36 gồm #13 / #28 / #34, #46, #53 gồm #26, #56): **5 201** dòng. Cả 4 PR đỏ ở `size-check`, gồm luồng phụ thuộc của M1 (workflow catalog, `agents.resolve`).

Phân bổ theo thư mục `packages/kernel/src` (bản 5 201 dòng):

| Thư mục | Dòng | Thư mục | Dòng |
|---|---|---|---|
| `runner` | 1 313 | `agents` | 312 |
| `project` | 623 | `workflow-catalog` | 221 |
| `events` | 531 | `settings` | 157 |
| `guard` | 499 | `diagnostics` | 155 |
| `session` | 494 | `scheduler` | 141 |
| `views` | 445 | `budget`, `recover` | 140 |
| file gốc (`index.ts`, …) | 170 | | |

Đây mới là Phase 1. Các phase sau theo 01 §3 còn đưa vào `kernel`: decider (Jev), approvals, memory (F15, ADR-011), các phần runner cho fan-out và review. Giữ trần 4 000 thì phải dừng Phase 1; nâng trần mà không có kế hoạch thì `kernel` sẽ thành một khối lớn khó bảo trì.

## Phương án
1. **Giữ 4 000, tách package ngay** (ví dụ chuyển `views`, `diagnostics`, `settings`, `project`, `agents`, `workflow-catalog` ra package riêng).
   - Ưu: lõi nhỏ ngay từ đầu.
   - Nhược: sửa 01 §1 / §3, đổi import của luồng A và B, viết lại test helper, trong lúc 4 PR đang chờ merge và M1 chưa đạt. Chặn Phase 1 thêm ít nhất một vòng PR.
2. **Nâng trần cho Phase 1, bắt buộc tách trước khi viết code Phase 2.**
   - Ưu: gỡ chặn M1 ngay; quyết định tách dựa trên code Phase 1 đã ổn định, có số liệu thật.
   - Nhược: trong một thời gian `kernel` vượt mục tiêu ban đầu; phải giữ kỷ luật để việc tách không bị hoãn mãi.
3. **Bỏ ngân sách LOC `kernel`**, chỉ giữ giới hạn file / hàm.
   - Ưu: không còn chặn.
   - Nhược: mất cảnh báo sớm về kích thước lõi; đi ngược mục tiêu của 01 §3.2.

## Quyết định
(Owner chọn 2026-12-10.) Chọn **phương án 2**:
1. `KERNEL_LOC_BUDGET` = **6 000** dòng, chỉ cho **Phase 1**. Đủ cho 5 201 dòng đã đo cộng phần còn lại của Phase 1, không đủ để đưa code Phase 2 vào.
2. **Trước khi bắt đầu code Phase 2**, phải có ADR tách `kernel` (đề xuất ADR-013) do phiên spec soạn, Owner duyệt, và PR thực hiện việc tách đã merge. ADR đó phải:
   - định nghĩa **lõi** (`kernel`): event bus và store events, session lifecycle, runner, scheduler, guard, budget, recover, decider, cùng các port mà phần khác dùng;
   - đưa các phần **dịch vụ quanh lõi** ra package riêng, ứng viên: `views` (read model), `diagnostics`, `settings`, `project`, `agents`, `workflow-catalog`, sau này cả memory (F15). Tổng hiện tại khoảng 1 900 dòng;
   - đặt lại ngân sách cho lõi (mục tiêu quay về ≤ 4 000) và cho từng package mới;
   - giữ hướng phụ thuộc theo 01 §1: package dịch vụ phụ thuộc lõi qua port, lõi không import ngược. `dependency-cruiser` ép.
3. Không nâng `KERNEL_LOC_BUDGET` thêm lần nào nữa nếu chưa có ADR tách ở mục 2.

## Hệ quả
- `scripts/size-check.ts`: `KERNEL_LOC_BUDGET` 4 000 → 6 000, thông báo lỗi trỏ tới ADR-012. Test cổng cập nhật theo.
- 01 §3.2 vẫn ghi "4 000 dòng ở v1; vượt phải có ADR". ADR này là ADR đó. Phiên spec ghi chú tham chiếu ADR-012 vào 01 §3.2, và thêm task "tách `kernel` (ADR-013)" vào đầu Phase 2 trong `tasks.md`.
- Rủi ro: việc tách bị hoãn. Giảm rủi ro bằng mục 2 và 3: Phase 2 không mở nếu chưa tách, và trần không nâng thêm.
