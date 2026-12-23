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

## Phase 2 — tasks (draft, chờ Owner duyệt)

Mỗi task ≤ ~400 dòng thay đổi, một PR, tiêu đề `T-04-xx: …`. Luồng, môi trường: [kế hoạch Phase 2](../../../plans/phase2/README.md)
§6, §10. Phụ thuộc chéo ghi bằng mã task của nhóm engine (PR #148); nếu PR #148 đổi mã, sửa theo. Plan: [Phase 2](plan.md#phase-2--plan-draft-chờ-owner-duyệt).

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-04-26 | Test kết hợp ở `engine-host` (đủ registrar): 3 chat `waiting(input)` + 1 session có bước `approval` đang chờ → `approvals.pending` đúng 1 mục, topic `approvals` `pending = 1`, `session.tree({filter: 'needs_me'})` không có chat, nguồn thông báo OS (F09 R1) chỉ nhận approval. Chỉ thêm test; lỗi tìm thấy sửa ở task của F09. Đã xong (#325): `engine-host/test/chat-approval-pending.test.ts`, không thấy lỗi | AC-04-06 (engine) | M0, T-09-02, T-09-06, T-09-07 | D | duet | 0 | done |
| T-04-27 | UI (engine giả) + E2E bản đóng gói (`provider-fake`): 3 chat chờ lượt sau + 1 approval → badge Cần bạn = 1, overlay taskbar = 1 (hook E2E của F16), 3 chat `○` ở danh sách Chats, hook thông báo OS ghi đúng 1 thông báo (của approval). Không viết lại badge / overlay / thông báo (plan Phase 2 §10) | AC-04-06 (UI) | T-04-26, T-16-20, T-16-21, T-16-33, T-09-02 | Làn 2 | duet | 1 | todo |
| T-04-28 | `kernel/src/chat/` (+ gateway nếu cần): chat đổi sang `codex` → lượt sau mở thread Codex mới (không resume), prompt có trích đoạn ≤ 20 lượt theo R3, event `chat_agent_changed` + `chat_context_reset {reason: provider_changed}`; Codex đổi model → tiếp tục thread; Codex → Claude → phiên mới; Codex không dùng được (`not_logged_in`, `team_restricted`, `read_scope`) → `validation_failed` kèm lý do, agent giữ nguyên; test bằng fixture replay Codex. Lõi thêm ≤ ~30 dòng. Đã xong (#516): lõi đủ sẵn (T-04-15, T-06-32), không thêm dòng; test engine-host `codex-chat-switch.test.ts` qua `createProviders` thật (Codex phát lại fixture) | AC-04-07 (engine) | M0, T-06-30, T-06-32 | F | duet | 2 | done |
| T-04-29 | UI header chat: danh sách provider + model có Codex theo `agents.resolve`; mục không chọn được hiện lý do (`not_logged_in`, `team_restricted`, `read_scope`); chọn Codex → `chat.setAgent`, báo áp dụng từ lượt sau như Phase 1. Đã xong (#516): lý do tính trước theo `project.config` (ràng buộc nhóm), `providers.status`, phạm vi đọc của app / project (cùng luật engine); engine từ chối → mục khoá theo `agentErrors` | AC-04-07 (UI) | M0, T-06-32 | F | duet | 1 | done |
| T-04-31 | Sửa lỗi bản chạy từ mã nguồn (`pnpm start` của apps/desktop) không chạy được lượt Claude nào (Ra Soat thấy khi kiểm T-06-47, 2026-12-23): engine là bundle `apps/desktop/out/engine.mjs`, `claudeExecutable` / `codexExecutable` của `engine-host` tìm gói provider từ file bundle (pnpm không đưa `@aidev/provider-*` lên `apps/desktop/node_modules`, Electron bỏ `NODE_PATH`) nên trả `undefined`, SDK tự tìm từ file bundle cũng hỏng. Sửa: đi qua `@aidev/engine-host` để về mã nguồn rồi tìm tiếp; gói nền tảng của SDK Claude theo máy; `codexBinary(sdkEntry?)`. Bản đóng gói không đổi. Đã xong (#519): sửa và test bundle chạy bằng Node thật. Còn lại: Ra Soat kiểm `pnpm start` trên Windows thật | ADR-001 | T-04-16, T-06-30 | dU3 | duet | 2 | doing |

Mã T-04-30 bỏ trống: chạy thật Codex trên máy Owner (AC-04-07, phần đổi sang `codex`) gộp vào T-06-34 của nhóm engine (PR #148), chạy một lần chung với AC-06-12.
