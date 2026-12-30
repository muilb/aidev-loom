# ADR-029 — Tách phần của tab Checks thành package `service-project-checks`
Trạng thái: proposed (Owner duyệt plan F08 Phase 3 ngày 2026-12-30, Q-F08-8; accepted khi Owner merge PR)      Ngày: 2026-12-30

Bổ sung: ADR-014 §2, §4, ADR-022 và bảng trần ở 01 §3.2. Không nâng trần nào.

## Bối cảnh
- `service-config` đang 1 199 / 1 200 dòng. F08 §4.3 (đề xuất `checks.yaml`) và F10 R6b đều cần thêm code ở đó.
- Phần của tab Checks nằm ở hai package: `project.checks` và kiểm tên check (F08 R6) ở `service-config`, Self-test (F08 R7) ở `service-project`.

## Phương án
1. **Tách phần của tab Checks** (chọn). Một nhiệm vụ rõ ràng, hai package cũ nhẹ đi. Nhược: thêm một package dịch vụ.
2. Đưa phần mới vào `service-project`. Còn 191 dòng, không đủ.
3. Nâng trần `service-config`. Trái quy tắc tách package trước khi nâng trần.

## Quyết định
1. Package mới `packages/services/project-checks`, tên npm `@aidev/service-project-checks`, trần **800** dòng.
2. Chuyển sang: query `project.checks`, kiểm tên check của workflow, Self-test. `service-config` giữ phần đọc và kiểm schema `checks.yaml`, `policy.yaml`,
   vì snapshot session và lúc chạy cũng dùng.
3. Import `contracts` và `service-config`. Chiều phụ thuộc: `service-project` → `service-project-checks` → `service-config`.
4. `service-project` vẫn nối lệnh vào router, vì chỉ nó biết bản ghi project; package mới nhận mã, đường dẫn và tập lệnh đã tin cậy qua tham số.
5. Hành vi không đổi: cùng lệnh, cùng mã lỗi, không migration.
6. Bộ dò của đề xuất `checks.yaml` (F08 R13) ở package riêng `packages/services/checks-detect`, tên npm `@aidev/service-checks-detect`, trần **400** dòng
   (T-08-27). Mỗi hệ một hàm thuần, chỉ import `contracts`; `service-project-checks` đọc file, gộp kết quả và dựng YAML. Lý do: phần dò còn thêm hệ và
   lệnh sau khi thử trên repo thật (Q-F08-GEN-4), tách ra thì `project-checks` không phải nâng trần cho phần bản nháp, chạy thử và lưu file.

## Hệ quả
- `service-config` còn khoảng 1 150 dòng, đủ cho T-10-33 và T-10-25.
- Mức rủi ro 2 như mọi package dịch vụ khác (03 §11.2).
- Hai package mới đều khai ở cùng các chỗ, mỗi package trong PR tạo nó: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, `pnpm-lock.yaml`, 01 §3, §3.1, §3.2.
