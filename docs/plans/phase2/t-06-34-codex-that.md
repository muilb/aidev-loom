# T-06-34 — chat đổi Claude ↔ Codex với tài khoản Codex thật (Windows)

Ra Soat chạy ngày 2026-12-23 trên máy Windows 10 của Owner. Owner tự đăng nhập Codex từ trước (`~/.codex/auth.json`, agent
không đọc file này) và thao tác chat trong app. Không commit log, transcript hay state thật.

## Cách chạy

- App: bản đóng gói (`pnpm pack:dir`) từ `int/p2-2a` @ `2f12f156` (đã có T-04-28, T-04-29). Codex CLI đi kèm app
  (`out/vendor/codex`), không cần cài vào PATH.
- Project thử `m1-thu` (repo nhỏ, phạm vi đọc mặc định "chỉ trong worktree"). Lần đầu mọi mục Codex trong danh sách agent bị
  khoá với lý do "không ép được phạm vi đọc" (đúng R16 / AC-04-07); Owner bật "Cho phép dùng provider không ép được phạm vi
  đọc (Codex)" ở tab Bảo mật của project rồi mở chat mới (cờ chỉ áp cho session mới).

## Kết quả

| Lượt | Agent | Thời gian | Input / output token | Cache đọc | Ghi chú |
|---|---|---|---|---|---|
| 1 | claude / sonnet | 14 s | 19 125 / 926 | 79 % | đọc repo bằng Glob, Grep, Read |
| 2 | codex / gpt-6.2-sol | 36 s | 12 285 / 8 | 0 % | lượt đầu sau khi đổi provider ("hi") |
| 3 | codex / gpt-6.2-sol | 38 s | 12 308 / 123 | 100 % | tóm tắt phiên: có nội dung lượt 1 của Claude → đúng ngữ cảnh |
| 4 | codex / gpt-6-luna | 27 s | 15 953 / 47 | 0 % | đổi model trong Codex, trả lời đúng tên model |
| 5 | codex / gpt-6-luna | 22 s | 16 014 / 146 | 100 % | nhờ tạo `x.txt` → từ chối (chỉ đọc), không có file nào được ghi |
| 6 | claude / sonnet | 4 s | 7 849 / 344 | 50 % | đổi lại Claude, nhớ yêu cầu tạo `x.txt` ở lượt 5 |

- `session.events` có `chat_agent_changed` (`claude/sonnet` → `codex/gpt-6.2-sol`) ngay khi đổi, và `chat_context_reset`
  (`reason: provider_changed`) ở lượt đầu sau mỗi lần đổi provider (lượt 2 và lượt 6). Đổi model trong cùng Codex (lượt 4) chỉ có
  `chat_agent_changed`, không có `chat_context_reset`; rollout vẫn là một file.
- Dọn file phiên Codex (T-06-43), gọi thẳng cổng `codexSessionFiles` của `provider-codex` với `codex.exe` đi kèm app vì màn
  dọn dữ liệu (T-13-10) chưa có: chat tạo đúng một rollout (thư mục phiên Codex từ 96 lên 97 file). `sessionFilesSize` của thread
  id = 155 049 byte, id không có file = 0; `deleteSessionFiles` trả `deleted: 1` trong 1,9 s, sau đó 0 byte; 96 rollout khác
  của Owner giữ nguyên (so danh sách trước/sau).

## Chỗ chưa ổn

1. **Trích đoạn hội thoại khi đổi provider không ghi agent của từng lượt.** `runner/excerpt.ts` gói mọi câu trả lời trước trong
   `<assistant>` mà không ghi provider / model. Lượt 6, Claude nhận câu "Mình đang dùng GPT-6 Luna" của Codex là của mình rồi
   tự "sửa lại" ("thông tin đó sai, mình là Claude Sonnet"). Đề xuất: ghi agent ở mỗi lượt (ví dụ
   `<assistant agent="codex/gpt-6-luna">`) và nói rõ các lượt trước có thể do agent khác trả lời.
2. **Số cache của Codex**: lượt 2 và lượt 4 (cache đọc 0 %) ghi `cacheWriteTokens` gần bằng toàn bộ input (12 282, 15 950); Codex không báo token ghi cache, nên con số
   này có thể là cách quy đổi chưa đúng.
   Kết luận T-06-53: quy đổi đúng. `cache_write_input_tokens` là token ghi cache do Responses API báo (codex-rs 0.174 lấy
   nguyên `input_tokens_details.cache_write_tokens`); lượt đầu của thread Codex mới có cache nguội nên ghi gần hết input,
   lượt sau đọc lại đúng phần đó (lượt 3 và 5: 100 %).
3. Lượt Codex chậm hơn Claude nhiều (36–38 s cho câu trả lời rất ngắn).
