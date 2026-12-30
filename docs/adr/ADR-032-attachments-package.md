# ADR-032 — Gói `service-attachments` cho ảnh và file ở ô nhập, và event `attachments_sent`
Trạng thái: proposed (theo đề xuất, Owner duyệt khi gộp PR này)      Ngày: 2026-12-30

Liên quan: F18, ADR-013 (tách lõi), ADR-014 §4 (bảng trần), F13 R1 (danh sách event đóng). Số ADR và số migration lấy lại lúc gộp nếu trùng.

## Bối cảnh
- F18 cho người dùng đưa ảnh và file chữ vào chat và hộp Session mới. Workflow soạn bằng AI (#849) cũng cần đọc file người dùng chọn.
- Phần nhận file, kiểm loại, che khoá, giữ và dọn ước 450–550 dòng. Không gói nào hiện có hợp: `service-views` 1 393 / 1 400, `service-audit` 939 / 1 000, và lõi không nên biết về bảng mã hay phần đầu file ảnh.
- Danh sách event là danh sách đóng, thêm event phải có ADR.

## Phương án
**AI nhận file bằng cách nào**
1. **App gửi thẳng** (chọn). AI chắc chắn thấy; chat không có project vẫn dùng được; không nới luật chặn đọc 02 §7.3.
2. Để file cho agent tự mở. Nhẹ hơn với file dài, nhưng phải mở ngoại lệ chỉ đọc trong `<AIDEV_HOME>`. Để dành cho bản sau, cần ADR riêng.

**Code đặt ở đâu**
1. **Một gói mới, dùng chung với #849** (chọn). Một chỗ giữ file, một bộ giới hạn, một luật che khoá.
2. Mỗi tính năng tự đọc file: hai bảng, hai bộ giới hạn, dễ lệch ở phần che khoá.

## Quyết định
1. Package mới `packages/services/attachments`, tên npm `@aidev/service-attachments`, trần **700** dòng, mức rủi ro 2. Chỉ import `contracts` và API công khai của `kernel`.
2. Gói gồm: nhận bản nháp, kiểm loại và giới hạn, đọc chữ, che khoá, bảng `session_inputs`, chép sang session khác, danh sách và việc dọn. Lõi chỉ hỏi qua một cổng "đính kèm của lượt này"; phần nối vào lượt đặt ở file riêng của `kernel`.
3. `AgentRunInput` thêm `attachments?`: danh sách ảnh theo **đường dẫn**. Adapter Claude tự đọc file thành khối ảnh, adapter Codex đưa đường dẫn cho CLI. File chữ không đi qua trường này, vì đã nằm trong prompt.
4. Event mới `attachments_sent` `{stepRunId, provider, model, items: [{kind, bytes, hash}]}`, không có tên file. `data_cleanup.kind` thêm `attachments`.
5. Không thêm thư viện. Vẽ lại ảnh bằng canvas của cửa sổ; đọc phần đầu ảnh và bảng mã bằng code của mình và `TextDecoder`.

## Hệ quả
- Với Codex, file phải còn trên đĩa chừng nào chat hoặc session còn chạy tiếp được, nên việc dọn phải theo F18 R19.
- Mã băm trong Audit cho biết hai lần gửi có cùng một file hay không, nhưng không cho biết là file gì.
- App bản cũ không mở được DB đã có bảng mới, như mọi migration trước.
- Cái mất đi: thêm một gói và một cổng ở lõi.
- PR của T-18-03 sửa cùng lúc: 01 §3, §3.1, §3.2, `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/gates.test.ts`, CODEOWNERS.
