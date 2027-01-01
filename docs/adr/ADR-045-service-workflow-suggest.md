# ADR-045 — Package `service-workflow-suggest` cho gợi ý workflow bằng Jev
Trạng thái: proposed (theo luật "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2027-01-01

Bổ sung: bảng trần ADR-014 §4, một hàng cho package mới. Các trần đã có giữ nguyên.

## Bối cảnh
- T-02-17 thêm command `workflow.suggest` (F02 R10, F14 R12): lần đầu Jev được hỏi khi **chưa có session**.
- Hai nơi hợp nhất để đặt đều sát trần: `service-decisions` khoảng 850 / 900 dòng, `service-workflow-catalog` 972 / 1 000.
- Kernel có một ràng buộc sẵn: code của `kernel/decider` và các package quyết định không được tự mở transaction hay phát event (INV-15, kiểm tĩnh AC-14-10).

## Phương án
1. **Package mới** (chọn). Một việc rõ: kiểm điều kiện, đếm trần, hỏi, dựng bản ghi.
   - Nhược: thêm một package dịch vụ, phụ thuộc `service-decisions`.
2. **Đặt trong `service-decisions`.** Vượt trần ngay khi thêm.
3. **Đặt trong `engine-host`.** Phần luật sẽ nằm ngoài kiểm tĩnh của code quyết định, mất lớp giữ INV-15.

## Quyết định
1. Package `packages/services/workflow-suggest`, tên npm `@aidev/service-workflow-suggest`, trần **300** dòng, mức rủi ro 2. Import `contracts`, API công khai của `kernel`, và `service-decisions` (cách dựng câu hỏi, cách đọc câu trả lời), để hai đường hỏi Jev không lệch nhau.
2. Package nằm trong kiểm tĩnh INV-15: chỉ đăng ký `workflow.suggest`, chỉ câu `SELECT`, không chạm `events`, `bus` hay API có quyền. Kết quả chỉ là một gợi ý để hiện.
3. Ghi bản ghi: kernel có thêm `writeSessionlessDecision`, chỉ nhận điểm `workflow.route` và bản ghi không có session, bước hay file state. `engine-host` mở transaction và gọi hàm này (INV-16).
4. **Hash của nội dung trộn một giá trị ngẫu nhiên không lưu lại.** Bản ghi không chứa yêu cầu, và không dò ngược được từ hash. Đổi lại, lần hỏi này không dùng được memo.
5. **Một bản ghi cho mỗi lần đã gửi**, kể cả bị huỷ, quá 3 giây hay lỗi. Mã lỗi của bản ghi thêm `cancelled`. Lần chưa ghi được vẫn tính vào trần ngày trong bộ nhớ của engine, tới khi engine tắt.
6. Lời gọi mang `dialog` (một chuỗi cho mỗi lần mở hộp thoại) để huỷ đúng lần đang chờ. Lý do: engine có một kết nối cho mọi cửa sổ.

## Hệ quả
- Không migration, không thư viện mới. `contracts` chỉ thêm: command mới, khoá `suggestWorkflow`, mã `cancelled`, mã `not_kept`.
- Khoá cũ `workflowSuggest` vẫn đọc được nhưng không còn tác dụng (F02 R10e).
- Engine tắt đột ngột giữa lúc đang chờ Jev thì lần đó không có bản ghi; tắt bình thường thì có.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/decision-static.ts`, `scripts/test/`, CODEOWNERS, 01 §3, §3.2, §3.3.
