# ADR-031 — Gói `service-board-plan` cho lập sprint, kế hoạch nằm trên máy người lập
Trạng thái: proposed (theo đề xuất, Owner duyệt khi gộp PR này)      Ngày: 2026-12-30

Liên quan: ADR-019 (trạm tin), ADR-026 (tách `service-board-claims`), F17 §4.7. Bổ sung một hàng cho bảng trần ADR-014 §4.

## Bối cảnh
- F17 thêm màn lập sprint: soạn trước rồi đưa nhiều thẻ sang "Sẵn sàng" một lần, dừng giữa chừng thì đi tiếp được.
- Phần gửi theo loạt (mã cố định cho từng lệnh, lưu sau mỗi bước, đi tiếp) sẽ được chat soạn thẻ dùng lại để tạo nhiều thẻ.
- `service-board` đang khoảng 1 270 / 1 600 dòng và còn việc khác phải thêm. Hai phần này ước 250–350 dòng, nên để ở đó sẽ sát trần.

## Phương án
**Kế hoạch nằm ở đâu**
1. **Bản nháp trên máy người lập** (chọn). Không đổi trạm và giao thức, làm nhanh. Nhược: người khác chưa thấy khi đang soạn; bù bằng nút chép ra Markdown.
2. Thêm trạng thái "Dự kiến" chung ở trạm. Cả nhóm cùng thấy, nhưng thêm cột, luật chuyển, migration ở trạm, và app với trạm phải cập nhật cùng lúc.

**Đưa cả nhóm đi**
1. **App gửi lần lượt từng lệnh đã có của trạm, mỗi lệnh một mã cố định** (chọn). Đi được một nửa không hại gì: chưa máy nào chạy khi chưa có người nhận.
2. Một lệnh mới của trạm cho cả nhóm. Hoặc đi hết hoặc không, nhưng phải đổi giao thức.

**Code đặt ở đâu**
1. **Gói mới** (chọn).
2. Để trong `service-board`: sát trần ngay, và chat soạn thẻ phải kéo theo cả gói đó.

## Quyết định
1. Gói mới `packages/services/board-plan`, tên npm `@aidev/service-board-plan`, trần **500** dòng. Chỉ import `contracts`, API công khai của `kernel`, và `service-station-link` cho kiểu lỗi kết nối.
2. Gói gồm: kho bản nháp, phần gửi theo loạt dùng chung, và lần đưa kế hoạch đi. Đọc bảng và gửi tới trạm qua cổng do `service-board` đưa vào.
3. `service-board` import `service-board-plan` và đăng ký lệnh `board.plan.*`, như với `service-board-claims` và `service-board-take`.
4. Bảng `board_plan` ở DB của app, migration 013. Trạm không có migration, giao thức không đổi, lõi không đổi.

## Hệ quả
- App bản cũ không mở được DB đã lên 013, như mọi migration trước.
- Hai người cùng lập cho một project không thấy nhau; ai đưa trước được trước (F17 R38).
- Cái mất đi: thêm một gói và một cạnh phụ thuộc.
- PR của T-17-77 sửa cùng lúc: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS, và 01 §3, §3.1, §3.2.
