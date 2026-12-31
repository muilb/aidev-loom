# ADR-023 — Tách phần gọi trạm thành package `service-station-link`
Trạng thái: proposed (Duet chốt cách tách ở #748; accepted khi Owner merge PR)      Ngày: 2026-12-29

Bổ sung: ADR-013 §2, ADR-019 §2 và bảng trần ở 01 §3.2, mỗi chỗ một hàng cho package mới. Trần `service-board` 1 800 giữ nguyên.

## Bối cảnh
- `service-board` là **1 682 / 1 800** dòng ở T-17-29, đo bằng `scripts/size-check.ts`. Còn bốn task chưa thêm vào: theo dõi session,
  sửa sau review, tự lấy việc, tạm dừng.
- Package đang làm hai việc: gọi trạm qua mạng, và giữ bảng việc trong DB của máy.
- Phần gọi trạm đứng riêng được: không đọc DB, không dùng gì của lõi, chỉ cần địa chỉ, chứng chỉ và khoá máy.

## Phương án
1. **Tách phần gọi trạm** (chọn).
   - Ưu: hai nhiệm vụ rõ ràng; chỉ di chuyển file; chỉ một package còn được mở kết nối mạng.
   - Nhược: thêm một package dịch vụ và một cạnh phụ thuộc.
2. **Tách phần tự lấy việc.**
   - Ưu: `service-board` không phải sửa.
   - Nhược: phần này dùng gần hết các file còn lại (bản sao, việc đã nhận, giữ thẻ, hàng chờ), nên phải mở nhiều cổng nội bộ ra ngoài.
3. **Nâng trần.** Không chọn: Owner đã chốt tách thay vì nâng.

## Quyết định
1. Package mới `packages/services/station-link`, tên npm `@aidev/service-station-link`, trần **1 000** dòng. Chỉ import `contracts`.
2. Chuyển sáu file, nội dung giữ nguyên: `client`, `pin`, `changes`, `connection`, `outgoing`, `problems`. `connection` tự khai báo hai cổng nó
   đọc (cài đặt trạm, khoá máy) thay vì mượn kiểu của `service-board`.
3. `service-board` được import `service-station-link`, và không còn được dùng `https`, `tls`. Luật `station-link-only-https-client` thay cho
   `board-only-https-client`.
4. Trạm giả cho test chuyển theo, mở ra ở entry `@aidev/service-station-link/testing`; chỉ file test được import.
5. Hành vi không đổi: cùng lệnh `board.*`, cùng mã lỗi.

## Hệ quả
- `service-board` còn 1 102 / 1 800 dòng; gói mới 583 / 1 000.
- Gói mới ở mức rủi ro 2 như `service-board` (03 §11.2).
- Cái mất đi: đổi cách nối trạm có thể phải sửa hai package trong một PR.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, ba file test trong `scripts/test/`, CODEOWNERS, `pnpm-lock.yaml`,
  01 §3, §3.1, §3.2 và plan F17 §3.
