# ADR-047 — Package `service-memory-lessons` cho phần dựng file của bài học
Trạng thái: proposed (theo luật "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2027-01-01

Bổ sung: bảng trần ADR-014 §4, một hàng cho package mới; ADR-043 §7. Các trần đã có giữ nguyên.

## Bối cảnh
- T-17-103 thêm bài học từ ghi nhớ trên trạm vào `service-memory-notes`: gói này lên 1 406 dòng, trần 1 400.
- Khoảng 510 dòng trong đó chỉ làm một việc: từ bài học đã chọn và kho ở commit base ra đúng nội dung từng file. Phần này không đọc DB, không gọi git, không biết trạm.

## Phương án
1. **Tách phần dựng file** (chọn). Ranh giới đã có sẵn: thư mục `files/`, chỉ các hàm thuần. Không đổi cách chạy.
2. **Tách phần nói chuyện với trạm.** Chỉ khoảng 180 dòng, và phần xem trước vẫn phải gọi vào giữa.
3. **Nâng trần.** Trái luật của ADR-014 §4.

## Quyết định
1. Package `packages/services/memory-lessons`, tên npm `@aidev/service-memory-lessons`, trần **620** dòng (cỡ thật cộng khoảng 20 %), mức rủi ro 2.
2. Import `contracts`, `service-memory` (bộ đọc kho) và `service-memory-retrieval`. Không import `kernel`, `service-memory-notes` hay `engine-host`.
3. `service-memory-notes` giữ phần lưu, xem trước, khoá mã băm và tạo PR. Gói này không còn import `service-memory-retrieval`.

## Hệ quả
- Không thư viện mới; `yaml` chuyển sang package mới. `contracts` không đổi. Không có migration.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/`, CODEOWNERS, 01 §3, §3.2, §3.3.
