# ADR-033 — Gói `service-board-drafts` cho việc tạo nhiều thẻ từ danh sách nháp
Trạng thái: proposed (theo đề xuất, Owner duyệt khi gộp PR này)      Ngày: 2026-12-30

Liên quan: ADR-031 (`service-board-plan`, phần gửi theo loạt), F17 R42, R45, plan F17 §12. Bổ sung một hàng cho bảng trần ADR-014 §4.

## Bối cảnh
- F17 cho tạo tới 200 thẻ một lần từ danh sách nháp, dừng giữa chừng thì đi tiếp được mà không tạo trùng.
- Plan §12.1 đặt phần này trong `service-board-plan`. Viết xong thì gói đó thành khoảng 640 dòng, trần là 500.
- `service-board` đang khoảng 1 330 / 1 600 dòng; thêm vào thì còn khoảng 60 dòng.

## Phương án
1. **Gói mới** (chọn). Tạo thẻ và lập sprint không dùng chung dữ liệu, chỉ dùng chung phần gửi theo loạt.
2. Để trong `service-board`. Không thêm gói, nhưng gói đó gần chạm trần và việc kế tiếp lại phải tách.
3. Nâng trần `service-board-plan`. Không tách được gì, và gói đó thành hai việc khác nhau.

## Quyết định
1. Gói mới `packages/services/board-drafts`, tên npm `@aidev/service-board-drafts`, trần **400** dòng. Chỉ import `contracts`, API công khai của `kernel`, `service-board-plan` cho phần gửi theo loạt, và `service-station-link` cho kiểu lỗi kết nối.
2. Gói không có bảng riêng: thẻ nháp nào đã thành thẻ nào đọc từ event `board_drafts_sent` và `board_draft_created`. Không có migration.
3. `service-board` import gói này và đăng ký `board.drafts.get`, `board.drafts.create`. Đọc bảng và gửi tới trạm qua cổng do `service-board` đưa vào.
4. `service-board-plan` không import ngược lại.

## Hệ quả
- Nội dung thẻ không nằm trong nhật ký, nên sau khi mở lại app, màn hình phải đưa lại đúng nội dung cũ thì thẻ gửi dở mới gửi lại được bằng mã cũ. Nội dung khác đi thì app so tiêu đề và hỏi.
- Cái mất đi: thêm một gói và hai cạnh phụ thuộc.
