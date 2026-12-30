# ADR-034 — Tách `service-config-trust` khỏi `service-config`
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-30

Liên quan: ADR-014 (các gói dịch vụ, trần), ADR-029 (lần tách trước), INV-21, F12 R2 và R2b, F08 R1c. Bổ sung một hàng cho bảng trần ADR-014 §4.

## Bối cảnh
- `service-config` lên 1 187 / 1 200 dòng sau T-10-26, và F10 còn phải thêm ở đó (T-10-52).
- Gói này đang giữ hai việc khác nhau: đọc cấu hình `.aidev/`, và tin cậy lệnh khai trong đó. Phần tin cậy lệnh không gọi gì ở phần đọc cấu hình, chỉ mượn hai tên file.

## Phương án
1. **Tách phần tin cậy lệnh** (chọn). Khoảng 380 dòng, là phần an toàn nên đứng riêng cho dễ xem lại và dễ test.
2. Tách plugin snapshot và phần so phiên bản (`requires`). Chỉ khoảng 230 dòng, và là hai việc không liên quan nên phải thành hai gói nhỏ.
3. Nâng trần. Trái quy tắc tách gói trước khi nâng trần.

## Quyết định
1. Gói mới `packages/services/config-trust`, tên npm `@aidev/service-config-trust`, trần **600** dòng. Chỉ import `contracts`.
2. Chuyển sang: gom lệnh và so tập lệnh, băm tập lệnh, tin cậy lại, chặn lệnh lạ lúc chạy, kiểm tên branch base, và cổng đọc git (`ConfigGitPort`) mà cả hai gói dùng.
3. Chiều phụ thuộc: `service-config` → `service-config-trust`. Không có chiều ngược lại.
4. `service-config` xuất lại đúng các tên cũ, nên `service-project`, `service-project-checks` và `engine-host` không đổi. Chỉ dời code, không đổi hành vi, không đổi luật tin cậy.
5. Trần `service-config` giữ 1 200.

## Hệ quả
- `service-config` còn khoảng 830 dòng.
- Cái mất đi: thêm một gói và một cạnh phụ thuộc.
- PR tách sửa cùng lúc: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, `scripts/test/risk-level.test.ts`, CODEOWNERS, và 01 §3, §3.1, §3.2.
