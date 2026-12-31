# F04 — Chat
Trạng thái: approved (Owner duyệt 2026-12-09; §7 chia AC theo phase, R3 trích đoạn thay tóm tắt, R9 budget mặc định, §6 thêm `project.files`, `chat.setAgent` theo kế hoạch Phase 1, Owner duyệt cùng ngày; R9 cách hỏi tăng budget khi duyệt F14, Owner duyệt cùng ngày; R10 sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; R3 mã `session_not_found`, R5 header chỉ có Dừng lượt, AC-04-10 sửa khớp R9, thêm AC-04-12, Owner duyệt 2026-12-10; R2b, R5, R8 chat chỉ ở mục Chats, lưu trữ / đổi tên từ danh sách Chats (B1 chạy thử Phase 1), Owner chốt 2026-12-14; R10 dời sang phase 3 theo Q1-F15-2 của kế hoạch Phase 2, Owner chốt 2026-12-15; §5 câu trả lời hiện dần theo F03 R4c (T-04-34), chờ Owner duyệt khi merge PR; §5 rời chat rồi quay lại vẫn thấy chữ đang viết và tin đang xếp hàng theo F03 R4d (T-04-36), chờ Owner duyệt khi merge PR; R6, §5 chọn provider + model ở khung ô nhập, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R5b engine không chạy theo F16 R29 (T-04-35), chờ Owner duyệt khi merge PR; R11, AC-04-16, AC-04-17 soạn thẻ nháp, theo đề xuất, Owner duyệt khi merge PR; R12, AC-04-18 soạn workflow, Owner chọn cách làm 2026-12-31, câu chữ chờ duyệt khi gộp PR [#849](https://github.com/muilb/aidev-loom/pull/849); R12 bỏ phần AI không được dùng khỏi khuôn, thêm luật chạy, theo [số đo T-05-42](../../../plans/phase3/t-05-42-do-soan-workflow.md), chờ Owner duyệt khi merge PR)   Phase: 1 (R10, R11, R12: phase 3)   Liên quan: F01, F02, F03, F06, F09, F15, F16, 02 §7.1, §7.3

## 1. Mục tiêu
Hỏi đáp tự do với agent (có hoặc không có project) — là walking skeleton của phase 1 và là lối vào nhẹ nhất cho người mới.

## 2. Phạm vi
- Trong: workflow built-in `chat`, nhiều lượt hội thoại, tiếp tục phiên SDK, chọn provider + model, đính kèm đường dẫn file trong project, ảnh và file chữ (F18, phase 3), memory dự án (phase 3), soạn thẻ nháp cho Bảng việc (phase 3).
- Ngoài: chat ghi file (muốn sửa code → chạy workflow), giọng nói.

## 3. User story
- Là người dùng, tôi muốn hỏi Claude về code của project mà không lo nó sửa gì.
- Là người dùng, tôi muốn biến một cuộc chat thành workflow khi đã rõ việc cần làm.

## 4. Hành vi
- R1. `chat` là workflow built-in một bước `agent` với `role: assistant`, `profile: chat` (đọc được project nếu có, không ghi, không Bash, không mạng).
  - Chat có project đọc **working tree hiện tại** của project (kể cả thay đổi chưa commit); không tạo worktree, không fetch.
  - Phạm vi đọc giới hạn trong thư mục project, cộng `readAllow` của project (02 §7.3).
- R2. Session chat ở trạng thái `waiting(input)` giữa các lượt; **không** giữ slot khi chờ.
- R2b. **Chat chờ lượt sau là "rảnh", không phải "cần bạn":**
  - ký hiệu `○` màu xám trong danh sách Chats (R8) và header (ngoại lệ của F01 R6);
  - không tính vào hàng Cần bạn, badge trên thanh icon, số trên taskbar (F16 R6), không làm session cha hiện chấm cam;
  - không gửi thông báo OS;
  - không giữ app ở khay khi đóng cửa sổ (F16 R17 chỉ tính `running` / `queued`).
  Khi agent đang trả lời, chat là `running` (`▶`) như mọi session.
- R3. Mỗi tin nhắn người dùng = một lượt agent mới, tiếp tục phiên SDK (`resumeSessionId`). Phiên SDK không còn (provider trả lỗi `session_not_found`, 02 §5) → mở phiên mới, đưa **trích đoạn 20 lượt gần nhất** vào prompt, ghi event `chat_context_reset`. Trích đoạn ghép tất định, **không gọi model**: mỗi lượt gồm tin nhắn người dùng + câu trả lời cuối của agent, mỗi lượt cắt ≤ 2 000 ký tự, tổng ≤ 30 000 ký tự (bỏ lượt cũ nhất trước), đặt trong khung dữ liệu. File đính kèm của lượt cũ chỉ còn tên trong trích đoạn (F18 R16).
- R4. Ô nhập: `Enter` gửi, `Shift+Enter` xuống dòng, `@` gợi ý đường dẫn file trong project (chỉ chèn đường dẫn, agent tự đọc). Ảnh và file ngoài project: dán, kéo thả hoặc nút Đính kèm (F18 R1).
- R4b. Bấm gửi: ô nhập trống ngay và tin hiện ngay ở cuối hội thoại, không đợi engine; mục thật của engine tới thì thay chỗ, không hiện hai lần. Không gửi được → tin rời hội thoại, nội dung và file đính kèm về lại ô nhập (đứng trước phần đã gõ thêm) kèm mã lỗi. Chat mới tạo hiện tin đầu ngay khi mở.
- R5b. Từ lúc bấm gửi tới khi trả lời xong, cuối hội thoại có dòng "đang làm gì" như F03 R4b (không có tên bước). Chat rảnh, đã dừng hoặc lỗi thì không có. Engine không chạy → như F03 R4b ("Engine đã dừng", F16 R29).
- R5. Đang trả lời: nút **Dừng lượt** (`cancelTurn`; abort lượt, session quay về `waiting(input)`). Header của chat chỉ có nút này: giữa hai lượt không có tiến trình nào chạy nên không có gì để dừng. Muốn cất chat thì lưu trữ từ danh sách Chats (R8).
- R6. Chọn provider + model ở trong khung ô nhập, cạnh nút Gửi (danh sách theo kết quả resolve, 02 §7.2; phase 1 chỉ có Claude, Codex có từ phase 2). Đổi giữa cuộc chat áp dụng từ lượt sau, ghi event `chat_agent_changed`:
  - cùng provider, khác model → tiếp tục phiên SDK đang có;
  - khác provider (Claude ↔ Codex) → mở phiên mới của provider mới, đưa trích đoạn 20 lượt gần nhất vào prompt (như R3), ghi thêm `chat_context_reset`.
  Provider bị ràng buộc nhóm loại (`team_restricted`) hoặc chưa đăng nhập → không chọn được, có lý do.
- R7. "Chạy workflow từ chat": mở hộp thoại Session mới (F02) với project của chat, ô yêu cầu điền sẵn tin nhắn cuối của agent (sửa được), người dùng chọn workflow. File đính kèm của chat hiện ở đó, mặc định chưa chọn (F18 R20).
- R8. Danh sách chat (mục **Chats** ở F01 R2): tìm theo tiêu đề/nội dung tin nhắn đầu, tiêu đề mặc định = 60 ký tự đầu của tin nhắn đầu.
  - Đây là **chỗ duy nhất** liệt kê chat; chat không nằm trong cây session, kể cả chat gắn project (F01 R2). Mỗi mục ghi
    tên project của chat (nếu có).
  - Menu chuột phải của một chat: Đổi tên, Lưu trữ (`session.rename / archive`, có xác nhận nếu chat đang `running`
    như F01 R8).
- R9. Budget mặc định của chat thấp hơn workflow (cấu hình ở F12; giá trị mặc định ở 02 §14.2 — Phase 1 dùng cố định, chưa có UI sửa); chạm trần → lượt đang chạy dừng, session `failed: budget_exceeded` (resume được, 02 §14.2); khung chat hỏi:
  - "Tăng budget và tiếp tục" → `session.resume({id, budget})` (chỉ tăng, không vượt trần project / app, như F02 R6b), ghi `budget_changed {reason: 'ask'}` (F13 R1); lượt bị dừng không chạy lại, người dùng gửi tin nhắn tiếp.
  - "Kết thúc" → không làm gì thêm; chat giữ `failed: budget_exceeded`, mở lại được bằng cách tăng budget sau.
- R9b. Chat `failed` vì lý do khác budget mà chạy tiếp được (hết hạn mức, lỗi đăng nhập, app tắt giữa lượt…): khung chat hiện nút "Tiếp tục chat" → `session.resume({id})`, lịch sử giữ nguyên. Lượt đã báo lỗi không chạy lại, chat về chờ tin nhắn ngay; app tắt giữa lượt (`interrupted`) thì tin chưa được trả lời chạy lại, xong mới chờ tin nhắn. Hộp nói rõ trường hợp nào. Đổi provider / model trước hay sau khi bấm đều được (R6). *(Owner chốt 2026-12-24)* Hết hạn mức thì khung chat và transcript báo bằng câu, không hiện mã lỗi, kèm giờ dùng lại được khi hãng có báo (T-04-41, chờ Owner duyệt câu chữ khi gộp PR).
- R10. **Memory dự án** (phase 3, F15; dời từ phase 2 theo Q1-F15-2, Owner chốt 2026-12-15): chat có project nhận memory mức `lean` (F15 R33: chỉ kho nhóm + cá nhân, chỉ điểm engine) liên quan đến tin nhắn của lượt đó, trong khung dữ liệu; mỗi lượt hiện dòng "Memory: N mục" như F03 R14. Project tắt memory → không có. Chat không có project → không có memory dự án.
- R11. **Soạn thẻ** (phase 3, F17 R43): chat có project có thêm nút "Soạn thẻ" cạnh "Gửi". Chat không có project → không có nút.
  - Tin gồm câu người dùng gõ, rồi tới **phần kèm** do app viết (khuôn trả lời và danh sách có thật), ngăn nhau bằng dấu cố định. Hội thoại hiện câu người dùng kèm nhãn "Soạn thẻ"; bấm nhãn thì xem trọn phần kèm. Lịch sử giữ đúng nguyên văn đã gửi. Ô nhập trống → hiểu là "từ những gì vừa nói".
  - Phần kèm tối đa 8 000 ký tự, nằm trong trần của một tin; ô nhập báo số ký tự còn lại. Tin gửi thường không kèm gì.
  - Khối thẻ trong câu trả lời hiện thành "8 thẻ nháp · [Xem và tạo]". Chữ người dùng dán có sẵn dấu ngăn hay khuôn khối thì vẫn chỉ là chữ: app chỉ đọc khối trong câu trả lời của agent, từ lượt "Soạn thẻ" trở đi (F17 R43).
- R12. **Soạn workflow** (phase 3, F05 R12): chat có project có thêm nút "Soạn workflow", dùng cùng cách gửi phần kèm, đọc khối và "Nhờ AI sửa lỗi" như R11. Chat không có project → không có nút.
  - Phần kèm gồm khuôn khối, khuôn các loại bước, **luật chạy**, vai trò, tên check, luật của project và danh sách workflow đang có; trần riêng 16 000 ký tự. Thiếu chỗ thì cắt danh sách workflow trước và nói rõ là đã cắt; không cắt khuôn, không cắt luật chạy.
  - Khuôn gửi đi bỏ sẵn những chỗ bản AI viết không được dùng (F05 R12: model, `policy`) và những chỗ chỉ dành cho chat. App lọc từ khuôn thật, không giữ bản chép tay.
  - Luật chạy là phần khuôn không nói được: thứ tự bước, `on_fail` chỉ quay lại bước trước, cách viết `when`, những `{{…}}` dùng được, điều kiện để bước agent được sửa file, và luật trước khi tạo PR.
  - Chỉ khối mới nhất mở được, và app chỉ đọc khối ở lượt "Soạn workflow". Câu trả lời có từ hai khối trở lên, hoặc khối viết dở → sai khuôn. Còn thiếu ý thì AI hỏi lại, không trả khối.

## 5. Giao diện
Dùng khung F03 không có dải bước:
```
┌ Giải thích module auth · web-shop                         [Chạy workflow…] ┐
│ ▶ đang trả lời                                          [Dừng lượt]        │
│ Bạn: giải thích luồng đăng nhập                                            │
│ Claude: Luồng bắt đầu ở src/auth/login.ts …    ▸ Memory: 2 mục             │
│   ▸ Read src/auth/login.ts ✓                                               │
├────────────────────────────────────────────────────────────────────────────┤
│ Nhắn tin… (@ để chèn file, Enter gửi, Shift+Enter xuống dòng)              │
│                                               [claude · sonnet ▾]  [Gửi]   │
└────────────────────────────────────────────────────────────────────────────┘
```
Giữa hai lượt, dòng trạng thái là `○ rảnh` và không có nút Dừng lượt.

Câu trả lời hiện dần trong lúc agent viết theo F03 R4c (phase 2; chỉ provider gửi chữ dở, hiện là Claude). Dừng lượt giữa câu → phần đã hiện được giữ với nhãn "Bị ngắt — phần này không được lưu"; lượt sau dùng câu trả lời đã lưu (R3), không dùng phần đó. Rời chat hay tải lại khi model đang viết, hoặc khi tin vừa gửi còn đang xếp hàng → mở lại vẫn thấy chữ đang viết và tin đó (F03 R4d).

## 6. Dữ liệu và API
- Command `session.create({workflowId:'chat', projectId?, request})` (yêu cầu = tin nhắn đầu), `input.submit({sessionId, text})`, `session.cancelTurn`, `chat.setAgent({sessionId, provider, model})` (R6, có hiệu lực từ lượt sau), `session.resume({id, budget})` (R9).
- Query `chat.list({query, cursor})`, `project.files({projectId, prefix, limit≤50})` (gợi ý `@`, R4: chỉ đường dẫn trong `readScope`, bỏ file nhạy cảm 02 §7.3 và file bị `.gitignore`).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01–05, 08–12; một phần AC 07 (đổi model trong Claude — phần Codex Phase 2). Phase 2: AC 06, 07 (đủ), 14, 15. Phase 3: AC 16, 17, 18.

- AC-04-01: Chat trong project → agent dùng được Read/Glob/Grep; yêu cầu "hãy sửa file X" → không có tool ghi nào được thực thi (tool bị từ chối, hiển thị).
- AC-04-02: Giữa hai lượt, session ở `waiting(input)` và số slot đang dùng không tính chat này.
- AC-04-03: Khởi động lại app rồi gửi tin nhắn tiếp → agent còn ngữ cảnh (cùng phiên SDK) hoặc có event `chat_context_reset` nếu phiên mất.
- AC-04-04: Bấm Dừng lượt → lượt bị abort ≤ 5 s, có thể gửi tin tiếp ngay.
- AC-04-05: Chat không có project → agent không có tool nào truy cập file.
- AC-04-06: Có 3 chat đang chờ lượt sau và 1 approval → badge Cần bạn = 1, số trên taskbar = 1; 3 chat hiện `○`; không có thông báo OS nào cho chat.
- AC-04-07: Đổi `claude/sonnet` → `claude/opus` giữa chat → lượt sau chạy opus, cùng phiên SDK, có event `chat_agent_changed`, không có `chat_context_reset`. Đổi sang `codex` (phase 2) → phiên mới, prompt có tóm tắt, có cả hai event.
- AC-04-08: "Chạy workflow…" từ chat trong `web-shop` → hộp thoại Session mới có project `web-shop`, ô yêu cầu là tin nhắn cuối của agent; chat vẫn còn nguyên, không đổi trạng thái.
- AC-04-09: 200 chat, tìm một từ chỉ có trong tin nhắn đầu của 1 chat → danh sách Chats chỉ còn chat đó.
- AC-04-10: Chat chạm trần budget → session `failed: budget_exceeded`, khung chat hỏi "tăng / kết thúc"; ô tăng không cho vượt trần project / app; chọn tăng → `session.resume` với budget mới, gửi tin tiếp được; chọn kết thúc → không gọi lệnh nào, session giữ `failed: budget_exceeded`, lịch sử còn nguyên, sau này tăng budget vẫn mở lại được.
- AC-04-11: Sửa file `a.ts` trong project mà chưa commit, hỏi chat về `a.ts` → agent đọc được nội dung đã sửa; hỏi file ngoài thư mục project (không có trong `readAllow`) → bị từ chối, hiển thị.
- AC-04-12: Provider giả trả `session_not_found` khi resume → engine mở phiên SDK mới, prompt có trích đoạn ≤ 20 lượt gần nhất, có event `chat_context_reset`, lượt đó trả lời bình thường; phiên mới cũng trả `session_not_found` → lượt báo lỗi, không mở phiên lần thứ ba.
- AC-04-13: Lượt chat ra lỗi `quota` → session `failed: agent_quota`, ô gửi khoá, có nút "Tiếp tục chat"; đổi sang provider khác, bấm nút → gửi tin tiếp được trong cùng chat. App tắt giữa lượt → cùng nút đó, hộp báo tin vừa rồi sẽ chạy lại. Chạm trần budget → chỉ hỏi budget (AC-04-10), không có nút này.
- AC-04-14: Gửi tin khi engine chưa trả lời → tin hiện ngay, ô nhập trống, cuối hội thoại báo đang gửi, rồi đang suy nghĩ / đang chạy công cụ nào và đã bao lâu; mục thật tới thì vẫn chỉ một dòng; trả lời xong thì dòng báo mất.
- AC-04-15: `input.submit` lỗi → tin không còn trong hội thoại, nội dung về lại ô nhập, có mã lỗi.
- AC-04-16 (R11): Bấm "Soạn thẻ" với một câu → hội thoại hiện đúng câu đó kèm nhãn, bấm nhãn thấy trọn phần kèm; tiêu đề chat và tìm kiếm lấy câu người dùng, không lấy phần kèm. Gửi thường ngay sau đó → tin không có phần kèm.
- AC-04-17 (R11): Người dùng dán chữ có sẵn dấu ngăn và một khối thẻ → tin hiện trọn dạng chữ, không gập, không thành thẻ nháp.
- AC-04-18 (R12): Bấm "Soạn workflow" → hội thoại chỉ hiện câu người dùng kèm nhãn. AI trả đúng một khối → có nút mở bản nháp; trả hai khối hoặc khối dở → báo sai khuôn kèm "Nhờ AI sửa lỗi". Soạn lại → chỉ khối mới nhất mở được. Chat không có project → không có nút.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Thời hạn giữ chat: giữ vô thời hạn; người dùng tự lưu trữ (R8).
- (Đã chốt 2026-12-14, B1 chạy thử Phase 1) Chat chỉ có ở mục Chats, không nằm trong cây project (F01 R2).
