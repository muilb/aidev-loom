# ADR-043 — Ghi nhớ tạm trong sprint, chọn bài học khi đóng sprint
Trạng thái: accepted (Owner cho gộp #1250 ngày 2027-01-01)      Ngày: 2027-01-01

Thay phần **ghi vào** của ADR-011 (`session_end@1`, `per_step@1`, duyệt đề xuất theo từng session). Phần lấy ra, tầng memory và mọi bất biến của ADR-011 giữ nguyên.

## Bối cảnh
- Cách cũ hỏi người dùng ở từng thẻ duyệt, lúc họ đang xem code. Một điều chỉ rõ là đáng nhớ khi nhìn lại nhiều session.
- Owner chốt 2027-01-01: trong sprint chỉ tạo ghi nhớ tạm; khi đóng sprint cả nhóm chọn điều thành bài học, gồm cả thành công lẫn thất bại; chỉ bài học đã chọn vào kho, qua commit hoặc PR riêng. Cùng ngày Owner chốt thêm bốn điều, ghi ở đầu F15 §4.5.
- Phần ghi vào của ADR-011 chưa được code, nên đổi bây giờ không mất dữ liệu của ai.

## Phương án
1. **Ghi nhớ tạm rồi chọn một lần** (chọn). Ít hỏi hơn, nhìn được cả sprint. Nhược: bài học tới muộn hơn, và cần thêm một màn.
2. **Giữ duyệt theo session.** Hỏi quá nhiều, và không có chỗ cho cả nhóm.
3. **Agent tự ghi, người sửa sau.** Không chọn: trái INV-20.

## Quyết định
1. **Khoá chung, không thêm loại bước:** bước `agent` nào trả `notes` đúng khuôn thì app lưu. Thêm ba khoá dùng được cho mọi workflow: `notes: true` (viết tắt), `summary: session` (F06 R21), `on_fail: ignore` (02 §3.7).
2. **Agent không đọc ghi nhớ tạm.** Ngoại lệ duy nhất là "Nhờ AI gom nhóm", người dùng bấm mới chạy (F15 R41).
3. **Chỗ để:** trạm cho session làm thẻ, máy cho phần còn lại. Chỉ tự gửi khi prompt không có finding, lý do lúc duyệt hay output của bước khác (F15 R37).
4. **PR bài học không thuộc session:** bảng `memory_batches` thay session và phiếu duyệt; nội dung bị khoá bằng mã băm của bản đã xem trước. INV-20 và ngoại lệ policy không nới.
5. **Định dạng file của kho không đổi**, để bản app đang dùng vẫn đọc được bài học.
6. **Không tăng số phiên bản kết nối của trạm**: ghi nhớ đi đường riêng, trạm mới báo mình nhận được.
7. **Chia code:** phần ghi nhớ và bài học là một package dịch vụ mới, không thêm vào `service-memory` (phần đọc). Package là `service-memory-notes`, trần 1 400 dòng; phần gửi ghi nhớ lên trạm là `service-board-notes`, trần 400 dòng. Component ở F15 §5.
8. **Event audit** (F13 R1, danh sách đóng): thêm `memory_noted`, `memory_lessons_chosen`, `board_notes_sent`, `board_lessons_chosen`; bỏ `memory_proposed`, `memory_proposal_decided` (chưa bản app nào ghi).

## Hệ quả
- Một migration: thêm hai bảng, dựng lại `memory_commits`, bỏ `memory_proposals`. **Sau migration này, bản app cũ không mở được dữ liệu nữa** (F16 R29); muốn quay lại thì dùng bản chép app giữ trước khi nâng (T-16-73).
- Token thêm mỗi session khoảng 3 000–6 000 vào (ước lượng). Đo lại sau sprint thử đầu tiên.
- Trạm giữ thêm một loại chữ do agent viết (INV-23, F17 §6).
- Bản app cũ coi workflow có ba khoá mới là sai khuôn. Workflow có sẵn nằm trong app nên không gặp; workflow của project dùng khoá mới thì phải ghi `requires` (02 §3.9b).
