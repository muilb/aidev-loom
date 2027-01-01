# ADR-046 — Package `service-memory-assist` cho "Nhờ AI gom nhóm"
Trạng thái: proposed (theo luật "chạm trần thì tách package, không nâng trần"; accepted khi Owner merge PR)      Ngày: 2027-01-01

Bổ sung: bảng trần ADR-014 §4, một hàng cho package mới; ADR-043 §7. Các trần đã có giữ nguyên.

## Bối cảnh
- T-15-40 thêm lệnh `memory.lessons.group` (F15 R38): AI gợi ý các ghi nhớ trùng nhau và chữ gộp, chỉ khi người dùng bấm.
- `service-memory-notes` cộng phần tạo PR bài học đã gần trần 1 400 dòng.
- Đây là nơi **duy nhất** ghi nhớ tạm tới được một agent (F15 R41, INV-20). Để riêng thì dễ kiểm hơn.
- Lượt này không thuộc session hay bước nào. Bảng `agent_turns` bắt buộc có bước, nên không ghi token vào đó được.

## Phương án
1. **Package mới** (chọn). Một việc: dựng câu hỏi, đọc câu trả lời, ghi số token.
   - Nhược: thêm một package dịch vụ.
2. **Đặt trong `service-memory-notes`.** Chạm trần, và phần gọi AI nằm chung với phần lưu.
3. **Tạo một session ẩn để chạy lượt này.** Dùng lại được `agent_turns`, nhưng danh sách session có thêm mục người dùng không tạo, và phải chặn ở mọi chỗ đọc session.

## Quyết định
1. Package `packages/services/memory-assist`, tên npm `@aidev/service-memory-assist`, trần **400** dòng, mức rủi ro 2. Import `contracts`, API công khai của `kernel`, và `service-memory-notes` (đọc ghi nhớ, làm sạch chữ). Gói đó không import ngược lại.
2. AI là agent đầu tiên dùng được của vai trò `assistant` ở project, theo đúng cách chọn của `agents.resolve`, nên ràng buộc nhóm và phạm vi đọc vẫn có hiệu lực.
3. Màn hình đọc `agents.resolve` để nói trước "gửi gì, cho AI nào", rồi gửi lại tên AI đó trong lệnh. Lúc chạy mà thành AI khác thì không gửi gì.
4. Chỉ gửi loại, tiêu đề và ba ô chữ, đã che khoá, trong khung dữ liệu. Không gửi nguồn, thẻ, đường dẫn, tên người.
5. Một lượt, `profile: none`, chỉ nhận câu trả lời theo khuôn: AI gọi bất kỳ tool nào khác, dù bị chặn hay không, thì app dừng lượt, bỏ kết quả và báo `tool_used`. Áp cho mọi provider. Người dùng dừng được giữa chừng bằng `memory.lessons.groupStop`. Lượt không lưu phiên, trong một thư mục trống riêng; app xoá thư mục khi lượt xong. Phần chạy "một lượt không có session" dùng chung với "Thử model" (`oneTurn` của `service-agents`).
6. Bảng `memory_group_runs` (migration 021) giữ project, agent, model, token, mã lỗi. Không có chữ nào của ghi nhớ hay câu trả lời. Token cộng vào `consolidateTokens` của project.

## Hệ quả
- Không thư viện mới. `contracts`: `memory.lessons.group` có thêm ô bắt buộc `agent` ở đầu vào và đầu ra (chưa nơi nào gọi lệnh này), thêm lệnh `memory.lessons.groupStop`.
- Đóng app giữa lượt, hay engine tắt đột ngột, thì lượt đó không có dòng token. Tắt đột ngột còn để lại một thư mục trống.
- Lượt gom nhóm không tính vào tỉ lệ memory trên token của agent, vì mẫu số chỉ có lượt thuộc session.
- Ba gợi ý của Jev ở màn chọn (F15 R41) chưa làm: ba điểm chưa có ngưỡng. Nối khi đã đo ngưỡng.
- Cùng PR với ADR này: `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `scripts/test/`, CODEOWNERS, 01 §3, §3.2, §3.3, 02 §10.1.
