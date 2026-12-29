# ADR-022 — Tách phần dọn worktree và branch thành package `service-project-cleanup`
Trạng thái: proposed (Owner chốt hướng "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2026-12-29

Bổ sung: ADR-013 §2 và bảng trần ADR-014 §4, mỗi chỗ một hàng cho package mới. Trần `service-project` 1 600 giữ nguyên.

## Bối cảnh
- `service-project` là **1 600 / 1 600** dòng, đo bằng `scripts/size-check.ts` ngày 2026-12-29. T-17-16 (ghép project với trạm) cần thêm
  một hàm ghi ở đây, nên không thêm được dòng nào.
- Phần lớn package là một khối gắn chặt: bản ghi project, tin cậy, ràng buộc nhóm và cổng tạo session cùng dùng `store.ts`.
- `cleanup.ts` (197 dòng) đứng riêng: chọn worktree và branch remote để dọn theo F10 R9, làm việc với git qua cổng `CleanupPort`. File này
  chỉ mượn của package một hàm tạo lỗi, và ba trường của bản ghi project (`id`, `path`, `namespace`).

## Phương án
1. **Tách `cleanup.ts`, `service-project` dùng gói mới** (chọn).
   - Ưu: một nhiệm vụ rõ, chỉ di chuyển code, nơi gọi không phải sửa.
   - Nhược: thêm một package dịch vụ và một cạnh phụ thuộc.
2. **Tách phần tin cậy** (`trust-*`, `workflow-trust`).
   - Ưu: bớt được nhiều dòng hơn.
   - Nhược: cùng đọc, ghi bản ghi project với `store.ts` và `gate.ts`, nên phải chuyển thêm hoặc tạo vòng; chạm phần bảo mật chỉ để lấy chỗ.
3. **Nâng trần.** Không chọn: Owner đã chốt tách thay vì nâng.

## Quyết định
1. Package mới `packages/services/project-cleanup`, tên npm `@aidev/service-project-cleanup`, trần **300** dòng. Chỉ import `contracts` và API
   công khai của `kernel`; không import package dịch vụ nào.
2. `service-project` được import `service-project-cleanup`. Nó vẫn đăng ký ba lệnh `project.cleanupWorktrees`, `project.remoteBranches`,
   `project.deleteRemoteBranches`, và xuất lại `CleanupPort`, `SessionWs`, `sessionWorkspaces` với tên cũ.
3. Hành vi không đổi: cùng API, cùng mã lỗi, cùng điều kiện chọn mục.
4. Test `project-cleanup.test.ts` ở lại `service-project` vì gọi qua `registerProjectHandlers`; chuyển sang gói mới sẽ tạo vòng phụ thuộc.

## Hệ quả
- `service-project` còn 1 403 / 1 600 dòng, trống 197; gói mới 210 / 300.
- Gói mới thuộc mức rủi ro 2 như các package dịch vụ khác (03 §11.2).
- Cái mất đi: sửa phần dọn dẹp phải chạy test ở `service-project`; người đọc phải mở hai package để thấy hết lệnh `project.*`.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, và 01 §3, §3.1, §3.2.
