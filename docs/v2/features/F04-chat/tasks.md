# F04 — Chat: tasks Phase 1 (Owner duyệt 2026-12-09)

Mỗi task ≤ ~400 dòng thay đổi, một PR, tiêu đề `T-04-xx: …`. Luồng: xem [README](../../../plans/phase1/README.md#4-luồng-việc-và-làn-sóng).

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-04-01 | `contracts`: envelope API (`apiVersion`, lỗi §13), `session.ts` (7 state, bảng chuyển, `assertTransition`), `common` ID/cursor/limit ≤ 500 | INV-01, INV-11 | — | N-a | done |
| T-04-02 | `contracts/api`: schema `.strict()` cho command / query / topic phía session + chat (`session.create/cancel/cancelTurn/rename/pin/archive`, `input.submit`, `chat.setAgent`, `session.get/transcript/events/tree`, `chat.list`, topic `sessions`, `session:<id>`, `slots`) | AC-02-07 | T-04-01 | N-a | done |
| T-04-03 | `contracts/api`: schema phía project / settings / provider / workflow (`project.register/update/remove/trust`, `projects.list/health`, `settings.get/update` + khoá `ui.*`, `providers.status`, `agents.resolve`, `agent.testModel`, `isolation.status`, `workflow.list/get/preview`, `approvals.pending` trả rỗng) | AC-12-04 | T-04-01 | N-a | done |
| T-04-04 | `adapters/store` mới: `openDb`, interface `Db` (ADR-005), migration runner (đánh số, mỗi migration một transaction, từ chối DB mới hơn), quy tắc dependency-cruiser "chỉ store import better-sqlite3", cấu hình `files` của electron-builder | — | — | N-b | done |
| T-04-05 | Migration 001: bảng Phase 1 theo 02 §10.1 + index + trigger chỉ-ghi-thêm cho `events` | INV-03 | T-04-04 | N-b | done |
| T-04-06 | `kernel/events`: ghi event có `hash_prev/hash/mac/key_id` (ADR-007), transaction helper, outbox phát sau commit; `kernel/index.ts` tạo sẵn export các module Phase 1 | INV-03 | T-04-01, T-04-05 | N-a | done |
| T-04-07 | `engine-host`: router RPC (MessagePort + stdio), validate zod hai đầu, từ chối `apiVersion` lạ, gộp push ≤ 10 lần/s, chế độ headless; `contracts/client.ts`; lệnh `ping`; message `subscribe` / `unsubscribe` cho topic | NFR-03 | T-04-02, T-04-03, T-04-06 | N-a | done |
| T-04-08 | `kernel/session`: `session.create` (resolve workflow built-in, `validateSessionInput`, snapshot `workflow_snapshots`, `queued` + event cùng transaction) | INV-04, AC-02-07 | M0 | A | done |
| T-04-09 | `kernel/scheduler`: slot `maxParallel`, lease, chia lượt theo cây (FIFO theo `seq` ở Phase 1), topic `slots`, lý do chờ | INV-02, INV-05, AC-01-11 (engine) | T-04-08 | A | done |
| T-04-10 | `kernel/runner` tối thiểu + `workflows/chat.yaml`: chạy bước `agent`, `waiting(input)` giữa lượt (nhả slot), `input.submit` → `queued` | AC-04-02 | T-04-09, T-06-01 | A | done |
| T-04-11 | Tiếp tục phiên SDK giữa lượt (`resumeSessionId`), mất phiên (`session_not_found`, 02 §5) → phiên mới + trích đoạn 20 lượt (R3) + `chat_context_reset` | AC-04-03, AC-04-12 | T-04-10 | A | done |
| T-04-12 | `kernel/budget`: kiểm trước lượt và sau `usage`, trần chat mặc định, event `budget_exceeded` (`action: ask`) và `budget_changed` (F13 R1), trả lời qua `session.resume({id, budget})` (F04 R9: chỉ tăng, ≤ trần; "Kết thúc" không gọi lệnh nào) | AC-04-10, AC-06-04, INV-09 | T-04-10 | A | done |
| T-04-13 | `session.cancelTurn` (≤ 5 s, về `waiting(input)`) và `session.cancel` (≤ 10 s, cả cây tiến trình) | AC-04-04, NFR-05 | T-04-10 | A | done |
| T-04-14 | `kernel/recover`: `running` có lease cũ → `failed: interrupted`, `resumable`; xoá lease | NFR-06 | T-04-09 | A | done |
| T-04-15 | `chat.setAgent`: đổi model cùng provider → cùng phiên SDK, event `chat_agent_changed`; provider không dùng được → lỗi có lý do | AC-04-07 (P1 một phần) | T-04-11, T-12-05 | A | done |
| T-04-16 | `engine-host`: đăng ký `provider-claude` (đường dẫn `claude.exe` theo ADR-001), `provider-fake` chỉ khi hằng số build của bản đóng gói E2E bật (define lúc build, không đọc env lúc chạy; bản phát hành không chứa nhánh này — test kiểm bundle, Q6) | AC-06-10 | T-04-07 | A | done |
| T-04-17 | `apps/cli`: `aidev-cli run <workflowId> --project --request --param`, headless engine với `AIDEV_HOME` riêng | AC-02-08 | T-04-10, T-02-01 | A | done |
| T-04-18 | Profile `chat` / `none` ở engine: cwd = thư mục project (working tree hiện tại, không worktree), `readAllow`; không project → `none` | AC-04-01, AC-04-05, AC-04-11, AC-06-32 | T-06-04 | A | done |
| T-04-19 | `kernel/views/chat.ts`: `chat.list` tìm theo tiêu đề / tin nhắn đầu, phân trang | AC-04-09 | T-04-08 | A | done |
| T-04-20 | UI khung chat: transcript (dùng component của T-03-02), ô nhập (`Enter` / `Shift+Enter`), trạng thái `○ rảnh` / `▶ đang trả lời`, nút Dừng lượt; chat rảnh không tính Cần bạn | AC-04-04 (UI), AC-04-02 (UI) | T-03-02 | C2 | done |
| T-04-21 | UI chọn provider + model ở header (theo `agents.resolve`), lý do khi không chọn được | AC-04-07 (UI) | T-04-20 | C2 | done |
| T-04-22 | UI danh sách Chats (mục Chats của F01): tìm, tiêu đề mặc định 60 ký tự | AC-04-09 (UI) | T-04-20 | C2 | done |
| T-04-23 | UI "Chạy workflow…" → hộp thoại Session mới điền sẵn project + tin nhắn cuối; hộp "tăng / kết thúc" budget | AC-04-08, AC-04-10 (UI) | T-02-03, T-04-20 | C2 | done |
| T-04-24 | `@` gợi ý đường dẫn file: query `project.files` (chỉ trong `readScope`, bỏ file nhạy cảm và `.gitignore`, `limit ≤ 50`; F04 §6) + UI gợi ý | F04 R4 | T-04-02, T-04-20 | A + C2 | done |
| T-04-25 | UI menu chuột phải (hoặc `Shift+F10` / phím Menu) của danh sách Chats: Đổi tên, Lưu trữ (`session.rename / archive`), xác nhận khi chat đang trả lời (B1 chạy thử Phase 1) | F04 R8 | T-04-22 | C2 | done |
