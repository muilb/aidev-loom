# F04 — Chat: plan Phase 1 (Owner duyệt 2026-12-09)

Liên quan: [README kế hoạch](../../../plans/phase1/README.md), [phạm vi AC](spec.md#7-tiêu-chí-chấp-nhận). Chạm `contracts`, `kernel`, store → Owner duyệt (03 §3).

F04 là walking skeleton: nó kéo theo toàn bộ đường đi engine (contracts → store → kernel → steps → engine-host). Các task
nền dùng chung của Phase 1 (làn 0) mang ID của F04 vì F04 là feature đầu tiên cần chúng.

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `contracts/api/` | `envelope.ts` (`apiVersion`, request / response / lỗi §13), `session.ts`, `chat.ts`, `project.ts`, `settings.ts`, `workflow.ts`, `topics.ts`; `index.ts` gộp thành `EngineApi` |
| `contracts/session.ts` | 7 state, `waitingFor`, `SESSION_TRANSITIONS`, `assertTransition` (INV-01) |
| `contracts/workflow.ts` | tập con DSL Phase 1: `id`, `title`, `input.request`, `budget`, `steps[{id, uses: agent, with:{role, profile, prompt}}]`, `loop: input` cho chat |
| `contracts/client.ts` | `createEngineClient(transport)` thuần: validate input / output bằng zod ở phía gọi |
| `adapters/store` (mới) | ADR-005: `openDb(path)`, `Db {exec, prepare, tx}`, migration runner, `001_phase1.sql` |
| `kernel/events/` | ghi event (hash chuỗi + HMAC theo `key_id`), outbox: chỉ phát sau commit (INV-03) |
| `kernel/session/` | `create` (snapshot, INV-04), `cancel`, `cancelTurn`, `input.submit`, `rename/pin/archive` |
| `kernel/scheduler/` | slot `maxParallel` (mặc định 2), lease (INV-02), chỉ `running` giữ slot (INV-05), topic `slots` |
| `kernel/runner/` | chạy tuần tự bước; bước `agent` có `loop: input` → `waiting(input)` giữa lượt, không giữ slot (F04 R2) |
| `kernel/budget/` | kiểm trước lượt + sau `usage` (02 §14.2, `budgetTokens`), trần chat mặc định; hỏi "tăng / kết thúc" |
| `kernel/recover/` | khởi động: `running` → `failed: interrupted`, `resumable` (01 §7.2, NFR-06) |
| `kernel/views/chat.ts` | `chat.list({query, cursor})` tìm theo tiêu đề / tin nhắn đầu (FTS hoặc LIKE có index) |
| `steps/agent/` | xem [F06 plan](../F06-agent-step/plan.md) |
| `workflows/chat.yaml` | built-in: một bước `agent`, `role: assistant`, `profile: chat` |
| `engine-host` | router RPC, đăng ký handler từng module, provider registry (Claude; fake khi test) |
| `apps/cli` | `aidev-cli run chat --project <path> --request "…"` headless |
| `apps/ui/src/screens/sessions/chat/` | xem T-04-20…23 |

## 2. Interface mới (rút gọn)

```ts
// contracts/api/envelope.ts
export const API_VERSION = 1;
type Request = { apiVersion: 1; id: string; kind: 'command' | 'query'; name: string; input: unknown };
type Response = { id: string; ok: true; output: unknown } | { id: string; ok: false; error: { code: ApiErrorCode; message: string; fieldErrors?: Record<string, string> } };
type Push = { topic: 'sessions' | `session:${string}` | 'slots' | 'approvals'; events: TopicEvent[] }; // gộp ≤ 10 lần/s

// kernel
interface Clock { now(): number }
interface EngineDeps { db: Db; registry: ProviderRegistry; clock: Clock; keyring: AuditKeyring; home: string }
function createEngine(deps: EngineDeps): { router: Router; scheduler: Scheduler; recover(): Promise<void>; close(): Promise<void> };
```

Lệnh / truy vấn Phase 1 của F04: `session.create({workflowId:'chat', projectId?, request})`, `input.submit({sessionId, text})`,
`session.cancelTurn({sessionId})`, `session.cancel`, `chat.list`, `chat.setAgent({sessionId, provider, model})` (F04 R6), `project.files({projectId, prefix, limit})` (F04 R4)
— cả hai đã có trong 02 §11 và F04 §6 (Q5 duyệt 2026-12-09), topic `sessions`, `session:<id>`.

## 3. Dữ liệu
Migration 001 (02 §10.1, chỉ bảng Phase 1). Transcript: `<AIDEV_HOME>/sessions/<id>/transcript/<stepRunId>-<turn>.jsonl`
(đã che secret). Event mới (tên theo F13 R1): `session_created`, `session_state`, `step_started`, `step_finished`, `agent_turn`,
`chat_agent_changed`, `chat_context_reset`, `budget_exceeded` (`action: ask`), `budget_changed`, `tool_blocked`, `agent_compacted`, `agent_rate_limited`.

## 4. Test
- Unit: `assertTransition` (INV-01, đủ 49 ô của bảng §2.2), envelope, `validateSessionInput`, budget.
- Store: migration lên / từ chối DB mới hơn; trigger chặn UPDATE / DELETE `events`; chuỗi hash + MAC.
- Kịch bản engine (Vitest + `provider-fake` + thư mục tạm): chat nhiều lượt, Dừng lượt ≤ 5 s, 3 chat > `maxParallel`,
  crash giữa lượt → `interrupted`, phiên SDK mất → `chat_context_reset`, budget chạm trần.
- Replay fixture Claude thật (đã có `resume-1/2`, `read-file`, `blocked`…) cho AC-04-03, AC-04-07.
- E2E (làn 2): luồng tiêu chí thoát.

## 5. Rủi ro
- Chat "rảnh" (`waiting(input)`) phải không giữ slot và không tính Cần bạn — kiểm cả engine (slot) lẫn UI (badge).
- Tóm tắt 20 lượt khi phiên SDK mất (R3) tốn token: tóm tắt **không gọi model**, chỉ ghép trích đoạn các lượt (đề xuất; cần phiên spec xác nhận nếu R3 muốn tóm tắt bằng model).
