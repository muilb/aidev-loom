# ADR-041 — Tách phần chốt base và namespace thành package `service-workspace-precheck`
Trạng thái: proposed (Owner chốt hướng "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2026-12-31

Bổ sung: ADR-013 §2 và bảng trần ADR-014 §4, mỗi chỗ một hàng cho package mới. Trần `service-project` 1 600 giữ nguyên.

## Bối cảnh
- Ghép đủ các phần đang chờ vào `int` thì `service-project` là **1 606 / 1 600** dòng, đo bằng `scripts/size-check.ts` ngày 2026-12-31.
- `workspace-precheck.ts` và `pr-pin.ts` làm một việc riêng: hỏi git lúc tạo session để chốt commit base, namespace và `git lfs` (F10 R1, R18).
  Hai file này chỉ đọc vài trường của bản ghi project (`id`, `path`, remote, branch base, namespace, thư mục checkout) và ghi mốc fetch.

## Phương án
1. **Tách hai file đó, `service-project` dùng gói mới** (chọn).
   - Ưu: một nhiệm vụ rõ, chỉ dời code. Nơi gọi duy nhất là `gate.ts`.
   - Nhược: thêm một package dịch vụ và một cạnh phụ thuộc.
2. **Tách `store.ts` hoặc phần tin cậy.** Bớt được nhiều dòng hơn, nhưng gần như mọi file của gói cùng dùng, nên dễ tạo vòng phụ thuộc.
3. **Nâng trần.** Không chọn: Owner đã chốt tách thay vì nâng.

## Quyết định
1. Package mới `packages/services/workspace-precheck`, tên npm `@aidev/service-workspace-precheck`, trần **300** dòng. Chỉ import `contracts`
   và API công khai của `kernel`; không import package dịch vụ nào.
2. Gói mới tự khai phần bản ghi project mà nó đọc (`PrecheckProject`) và nơi ghi mốc fetch (`FetchMarks`). `service-project` đưa bản ghi
   và kho của nó vào.
3. Cổng tạo session (`gate.ts`) ở lại `service-project`. Gói này vẫn xuất lại `WorkspacePrecheckPort` và ba kiểu đi kèm với tên cũ, nên
   `engine-host` không đổi.
4. Hành vi không đổi: cùng thứ tự hỏi git, cùng mã lỗi và lý do chặn, cùng dữ liệu ghi.
5. Test ở lại `service-project`, vì gọi qua cổng tạo session.

## Hệ quả
- `service-project` còn 1 375 / 1 600 dòng trên `int` hôm nay, khoảng 1 450 khi ghép đủ các phần đang chờ. Gói mới 172 / 300.
- Gói mới thuộc mức rủi ro 2 như các package dịch vụ khác (03 §11.2).
- Cái mất đi: sửa phần tiền kiểm phải chạy test ở `service-project`; đọc cổng tạo session phải mở hai package.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, và 01 §3, §3.1, §3.2.
