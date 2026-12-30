# ADR-027 — Tách phần finding thành package `service-findings`
Trạng thái: proposed (Owner chọn phương án này khi duyệt plan F07, Q-F07-1; accepted khi Owner merge PR)      Ngày: 2026-12-30

Bổ sung: ADR-014 §2 và §4, bảng trần ở 01 §3.2. Trần `service-review` **hạ từ 600 xuống 400**.

## Bối cảnh
- `service-review` là **598 / 600** dòng, đo bằng `scripts/size-check.ts`.
- Package có hai phần không gọi nhau: người duyệt (bảng `approvals`) và vòng đời finding (bảng `findings`).
- Bước `review` của F07 chỉ thêm vào phần finding: gộp kết quả nhiều reviewer, so ngưỡng, xét kẹt, `session.reviews`.

## Phương án
1. **Tách phần finding** (chọn).
   - Ưu: phần duyệt không bị đụng tới khi làm F07; mỗi package một nhiệm vụ.
   - Nhược: thêm một package dịch vụ.
2. **Tách phần duyệt, giữ finding ở lại.** Đổi chỗ nhiều hơn, mà phần duyệt thì không cần thêm chỗ.
3. **Nâng trần `service-review`.** Trái luật tách trước khi nâng (ADR-013 §4).

## Quyết định
1. Package mới `packages/services/findings`, tên npm `@aidev/service-findings`, trần **800** dòng, mức rủi ro 2 (03 §11.2).
2. Chuyển sáu file: `lifecycle`, `feedback`, `fingerprint`, `dismiss`, `port`, `query`. Nội dung không đổi.
3. `service-findings` import `contracts`, `kernel`; không import package dịch vụ nào. `service-review` cũng vậy, nên hai package không thấy nhau.
4. Handler: `service-findings` đăng ký `session.findings`, `finding.dismiss`, `finding.reopen`. `service-review` giữ `approval.decide`.
5. Hành vi không đổi: cùng lệnh, cùng mã lỗi, không có migration.

## Hệ quả
- `service-review` còn 297 / 400 dòng; `service-findings` 306 / 800.
- Mỗi package có một bản hàm dựng DB cho test, vì test của package dịch vụ cũng không được import package dịch vụ khác.
- Comment trong lõi `kernel` và 02 §3.7 còn ghi `service-review` ở phần finding. PR này không chạm lõi; task của F07 sửa đặc tả thì sửa luôn.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/decision-static.ts`, hai file test trong `scripts/test/`, CODEOWNERS,
  `pnpm-lock.yaml`, 01 §3, §3.1, §3.2.
