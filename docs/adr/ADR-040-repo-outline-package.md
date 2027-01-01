# ADR-040 — Gói `service-repo-outline`: mục lục của repo cho "Soạn workflow"
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-31

Liên quan: ADR-037 (đã ghi phần này ở gói riêng), ADR-014 §4 (bảng trần: thêm một hàng).

## Bối cảnh
- T-05-49 cần app tự liệt kê lệnh, skill, tài liệu trong repo, đọc tiêu đề, và quét những thứ chúng dựa vào (F05 R13).
- `workflow-library` đã 901 / 1 000 dòng. `project` 1 496 / 1 600, `config` cũng sát trần.

## Phương án
1. **Gói mới** (chọn): khoảng 200 dòng, không gọi gói dịch vụ nào.
2. Đặt trong `workflow-library`: chạm trần ngay, và gói đó hiện không biết gì về git của project.
3. Để cả trong `engine-host`: chỗ đó chỉ để nối, luật quét sẽ không có trần và ngưỡng coverage riêng.

## Quyết định
1. `packages/services/repo-outline`, tên npm `@aidev/service-repo-outline`, trần **400** dòng, mức rủi ro 2 như mọi package dịch vụ.
2. Import `contracts` và API công khai của lõi (`sensitiveRepoPath`). Đọc git qua cổng `RepoPort` do `engine-host` nối.
3. Chỉ đọc file có trong commit cấu hình. Đường dẫn giao diện gửi lên chỉ dùng để tìm trong danh sách app tự lập, không bao giờ mở thẳng trên đĩa.
4. File có tên nhạy cảm không vào danh sách. Chữ của lệnh hook không đưa ra ngoài, chỉ tên sự kiện và bộ lọc.
5. Đổi luật đặt tên lệnh thì chỉ sửa một chỗ: gói này dùng lại `commandFiles` của engine-host qua cổng.

## Hệ quả
- Hai query mới, `workflow.repoSources` và `workflow.repoOutline`. Không có migration, không thêm thư viện.
- Quét theo mẫu chữ nên có thể sót; giao diện (T-05-50) phải nói rõ điều này.

## Bổ sung (T-05-55)
- Gói này cũng giữ trạng thái của kit đi qua AI (F05 R14): bảng `workflow_kits`, migration 018. Lý do: biết kit đã đổi hay chưa cần đúng cổng git của gói. Trần 400 không đổi; gói vẫn không gọi gói dịch vụ nào.
