# ADR-025 — Tách bảng việc của trạm thành package `station-board`
Trạng thái: proposed (Duet chốt cách tách ở #748; accepted khi Owner merge PR)      Ngày: 2026-12-29

Bổ sung: ADR-019 §2 và bảng trần ở 01 §3.2. Thay trần `apps/station` 2 200 của plan F17 §3 bằng hai trần: `station-board` **1 200**, `apps/station` **1 600**.

## Bối cảnh
- `apps/station` là **2 091 / 2 200** dòng ở T-17-59, đo bằng `scripts/size-check.ts`, đã qua mức cảnh báo 90 %.
- Trạm đang làm hai việc: giữ bảng việc trong DB (thẻ, sprint, mã giữ, lịch sử, thành viên và máy), và chạy như một chương trình (HTTPS, chứng chỉ, thư
  mục dữ liệu, sao lưu, dòng lệnh).
- Phần bảng việc đứng riêng được: chỉ cần DB và `contracts`, không biết gì về HTTP hay đĩa.

## Phương án
1. **Tách phần bảng việc** (chọn).
   - Ưu: hai nhiệm vụ rõ ràng; gần như chỉ chuyển file; hàm ghi thẳng vào DB được giấu trong gói.
   - Nhược: thêm một package.
2. **Tách phần cài đặt** (`cli/`, `setup/`, `backup/`, `cert/`).
   - Ưu: phần bảng việc không phải đụng tới.
   - Nhược: các phần này gọi lẫn nhau và gọi cả HTTP lẫn DB, nên phải mở nhiều cổng.
3. **Nâng trần.** Không chọn: Owner đã chốt tách thay vì nâng.

## Quyết định
1. Package mới `packages/station-board`, tên npm `@aidev/station-board`. Không nằm trong `packages/services/`, vì nó không dùng lõi và không chạy trong app.
2. Chuyển 19 file: cả `store/`, cả `board/`, và `members`, `secrets`, `redact` của `access/`. Ba file sau phải đi cùng:
   - `members`: bảng máy và thành viên nằm chung lược đồ với bảng thẻ, và ảnh chụp bảng có danh sách máy. Để lại thì hai gói phụ thuộc vòng.
   - `secrets`: `members` chỉ lưu bản băm của mã mời và khoá máy.
   - `redact`: gói tự che khoá trong lệnh ghi trước khi lưu, không trông vào bên gọi.
3. `index.ts` chỉ xuất những hàm trạm đang gọi. Hai chỗ trạm từng chạm thẳng vào bảng nay là hai hàm hẹp:
   - `recordContactChanges` ghi việc máy mất liên lạc hoặc nối lại. Nhờ vậy `appendChange` không xuất ra ngoài.
   - `recognizeDevice` nhận khoá máy và ghi lần nối cuối. Nhờ vậy `hashSecret` không xuất ra ngoài.
4. Luật phụ thuộc:
   - `station-board` chỉ import `contracts`, `adapters/store`, và không được dùng `http`, `https`, `net`, `tls`.
   - Chỉ `apps/station` được import `station-board`.
   - `@aidev/station-board/testing` có vài hàm ghi thẳng để dựng dữ liệu; chỉ file test được import.
5. Hành vi không đổi: cùng đường HTTP, cùng lược đồ DB, cùng dòng lệnh. Bản cài vẫn gói vào một file.

## Hệ quả
- `station-board` 909 / 1 200 dòng; `apps/station` còn 1 195 / 1 600.
- Gói mới ở mức rủi ro 2 như `apps/station` (03 §11.2), test chạy trên cả Windows và Linux.
- **Còn lại:** lúc khôi phục, `backup/restore.ts` vẫn đọc và sửa thẳng ba bảng `meta`, `devices`, `invites` của bản sao lưu, như trước khi tách. Đổi ba bảng này
  thì phải xem cả hai gói.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/risk-level/rules.ts`, ba file test trong `scripts/test/`, CODEOWNERS,
  `ci.yml`, `pnpm-lock.yaml`, 01 §3, §3.1, §3.2, 03 §5.1, §11.2 và plan F17 §3.
