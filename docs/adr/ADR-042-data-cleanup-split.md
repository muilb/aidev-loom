# ADR-042 — Tách phần giữ và dọn dữ liệu thành package `service-data-cleanup`
Trạng thái: proposed (accepted khi Owner merge PR)      Ngày: 2027-01-01

Bổ sung: ADR-013 §2 và bảng trần ADR-014 §4, mỗi chỗ một hàng cho package mới. Trần `service-audit` 1 000 giữ nguyên.

## Bối cảnh
- `service-audit` là **985 / 1 000** dòng, đo bằng `scripts/size-check.ts` ngày 2027-01-01. Thêm việc nhỏ nào cũng chạm trần.
- Gói đang làm hai việc: kiểm và xuất nhật ký (F13 R4, R6), và dọn dữ liệu cũ (F13 R9). Hai việc chỉ chung bộ chạy job nền và hai hàm
  nhỏ cho job đọc theo lô (`yieldLoop`, `abortError`).

## Phương án
1. **Tách phần dọn dữ liệu** (chọn).
   - Ưu: mỗi gói một việc, chỉ dời file. Phần dọn là nơi duy nhất trong gói cần `service-settings`.
   - Nhược: thêm một package dịch vụ và một cạnh phụ thuộc.
2. **Tách riêng bộ chạy job.** Chỉ bớt 131 dòng, và cả hai việc đều cần nó nên thành ba gói.
3. **Nâng trần.** Không chọn: chạm trần thì tách, không nâng.

## Quyết định
1. Package mới `packages/services/data-cleanup`, tên npm `@aidev/service-data-cleanup`, trần **700** dòng. Gồm `cleanup-plan.ts`,
   `cleanup.ts`, hai API `data.cleanupPreview`, `data.cleanup` và lượt nén nền khi rảnh.
2. Gói mới import `contracts`, API công khai của `kernel`, `service-audit` (bộ chạy job) và `service-settings`. `service-audit` không còn
   import `service-settings`, và không biết tới gói mới.
3. Chỉ có một bộ chạy job, do `service-audit` tạo; `engine-host` đưa nó vào gói mới. Nhờ vậy vẫn chung topic `audit`, chung
   `audit.cancel`, và mỗi loại một job.
4. Khi tắt engine: dừng nén nền trước, rồi mới bỏ các job dở, như trước khi tách.
5. Hành vi không đổi: cùng API, event, mã lỗi, mốc thời gian và cỡ lô.

## Hệ quả
- `service-audit` còn 424 / 1 000 dòng, gói mới 569 / 700.
- Gói mới thuộc mức rủi ro 2 như các package dịch vụ khác (03 §11.2).
- Test dọn dữ liệu đi theo code. Một file hỗ trợ của test nối hai gói như `engine-host`, nên nội dung test giữ nguyên.
- Cái mất đi: đọc trọn một lượt dọn phải mở hai package.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, và 01 §3, §3.1, §3.2.
