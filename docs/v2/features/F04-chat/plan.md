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

## Phase 2 — plan (draft, chờ Owner duyệt)

Nguồn: [kế hoạch Phase 2](../../../plans/phase2/README.md) §3 (tiêu chí thoát số 2), §4 (F04 dời từ Phase 1), §6 (luồng
D, F, Làn 2), §10 (hai môi trường); [ADR-013](../../../adr/ADR-013-kernel-split.md) (`chat.setAgent` ở `kernel/src/chat/`, mức 2).

### 1. AC Phase 2
AC-04-06, AC-04-07 (đủ: phần đổi sang `codex`) ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

### 2. Hiện trạng sau Phase 1
- `chat.setAgent` (T-04-15) đã ghi `chat_agent_changed`; gateway của runner (`kernel/src/runner/agent-gateway.ts`) đã mở
  phiên mới khi provider của lượt khác provider của phiên SDK đang có, ghép trích đoạn (`runner/excerpt.ts`) và ghi
  `chat_context_reset {reason: provider_changed}`. Test `chat-set-agent.test.ts` đã kiểm nhánh này với hai provider giả.
- Phase 2 còn thiếu: provider Codex thật (F06), resolve Codex cho vai trò `assistant` (`service-agents`, luồng F), UI chọn
  Codex, kiểm với tài khoản thật (tiêu chí thoát số 2).
- AC-04-06: chat rảnh đã là `○` và không tính Cần bạn ở UI Phase 1 (T-04-20, T-01-02). Phase 2 mới có approval thật
  (F09), badge Cần bạn và overlay taskbar có số thật (F16), thông báo OS cho approval (F09 R1). F04 chỉ thêm kiểm thử kết
  hợp để bảo đảm chat không lọt vào các số đó.

### 3. "Prompt có tóm tắt" khi đổi provider (AC-04-07)
- R6 ghi: khác provider → phiên mới, đưa **trích đoạn 20 lượt gần nhất** vào prompt "như R3". R3 ghi trích đoạn ghép tất
  định, **không gọi model** (mỗi lượt ≤ 2 000 ký tự, tổng ≤ 30 000, bỏ lượt cũ nhất trước, trong khung dữ liệu).
- Plan dùng đúng trích đoạn đó (`buildExcerpt` hiện có) cho Codex. Không thêm bước tóm tắt bằng model.
- Chữ "tóm tắt" trong AC-04-07 còn từ trước khi R3 đổi sang trích đoạn (Owner duyệt 2026-12-09). Test hiểu "prompt có
  tóm tắt" = prompt có trích đoạn theo R3. Xin Owner xác nhận và cho phiên spec sửa chữ AC (Q1, §11).

### 4. Module chạm tới

| Module | Việc |
|---|---|
| `kernel/src/chat/` (lõi, mức 2) | `chat.setAgent` sang / từ `codex`: lỗi resolve của Codex (`not_logged_in`, `team_restricted`, `read_scope`) trả `validation_failed` kèm `agentErrors` như Phase 1; test đổi Claude → Codex → Codex (model khác) → Claude |
| `kernel/src/runner/agent-gateway.ts` (lõi, mức 2) | chỉ sửa nếu cần: `resumeSessionId` (02 §5) của Codex là `threadId`, lưu trong `ChatState.sdk` như phiên Claude; cùng provider khác model → tiếp tục thread |
| `providers/provider-codex` | F06 làm (luồng F); F04 dùng fixture replay Codex của F06 cho test lõi |
| `packages/services/agents` | luồng F làm (Codex cho vai trò chỉ đọc, `readScope`, `allowUnscopedProviders`); F04 không sửa |
| `apps/ui/src/screens/sessions/chat/` | header: danh sách provider + model có Codex theo `agents.resolve`, lý do khi không chọn được (`AgentPicker`) |
| `packages/engine-host/test/` | test kết hợp AC-04-06 với đủ registrar (approval của F09, `approvals.pending`, topic `approvals`) |
| `apps/desktop/e2e/` | kịch bản AC-04-06 trên bản đóng gói (badge, overlay taskbar, số thông báo OS) |
| `locales/{vi,ja}/f04.json` | lý do không chọn được Codex (nếu chưa có khoá chung của F12) |

### 5. Interface mới (rút gọn)
Không có API mới. `chat.setAgent({sessionId, provider, model})` giữ nguyên (02 §11, F04 §6).

```ts
// Hành vi lượt chat sau chat.setAgent (đã có ở Phase 1, Phase 2 áp cho Codex)
//   cùng provider, khác model  → resumeSessionId = ChatState.sdk.id (Claude: session id, Codex: threadId)
//   khác provider              → không resume; prompt = buildExcerpt(20 lượt) + "\n\n" + tin nhắn mới;
//                                 event chat_context_reset {stepRunId, reason: 'provider_changed'}
```

### 6. Dữ liệu / migration
Không thêm bảng, không cần migration 003. Event dùng lại `chat_agent_changed`, `chat_context_reset` (F13 R1).

### 7. Contract cần ở M0
- `input.submit`: F04 §6 dùng `{sessionId, text}` (chat, contracts Phase 1); F09 §6 dùng `{approvalId, values}` (bước
  `input`). Contract v2 phải giữ dạng chat chạy được khi thêm dạng của F09 (ví dụ union theo trường, hoặc tên lệnh riêng).
  N-b chốt trong T-09-01 (PR #148, theo Q-F09-2); F04 không có task contracts riêng; xem Q3.
- `RESOLVE_SKIP_REASONS` đã có `not_logged_in`, `team_restricted`, `read_scope`; `ProviderIdSchema` nhận `codex`: không đổi.

### 8. Số dòng dự kiến thêm vào lõi `kernel`
**Tối đa khoảng 30 dòng, mục tiêu 0.** Nhánh đổi provider đã có ở Phase 1; dòng mới chỉ cần nếu Codex khác Claude ở cách
lưu / tiếp tục `threadId` hay ở lỗi resume (Codex phải trả `session_not_found` khi thread không còn, AC-06-36 của F06). Test thêm ở
`packages/kernel/test/` không tính vào trần.

### 9. Chiến lược test
- Lõi (Vitest, `provider-testkit` + fixture replay Codex của F06, provider Claude giả): Claude → Codex giữa chat → lượt
  sau không resume, prompt có trích đoạn chứa các lượt trước, có `chat_agent_changed` và
  `chat_context_reset {reason: provider_changed}`; Codex đổi model → cùng thread, không có `chat_context_reset`; Codex →
  Claude → phiên mới. Codex không dùng được → `validation_failed`, agent giữ nguyên (AC-04-07 engine).
- UI (engine giả): header liệt kê Codex, mục bị khoá có lý do, chọn Codex gọi `chat.setAgent` (AC-04-07 UI).
- Thật (`local`, máy Windows của Owner, tài khoản Claude + ChatGPT; làm trong T-06-34 của PR #148): đổi sang Codex giữa chat trong project, lượt sau trả
  lời đúng ngữ cảnh, có hai event; ghi kết quả vào PR hoặc `docs/plans/phase2/`, không commit khoá, token, log có dữ liệu
  thật (kế hoạch §10.4 mục 6).
- AC-04-06 engine (`engine-host`): 3 chat `waiting(input)` + 1 approval đang chờ → `approvals.pending` 1 mục, topic
  `approvals` `pending = 1`, nguồn thông báo OS chỉ có approval.
- AC-04-06 UI + E2E (runner `windows-latest`, bản đóng gói `provider-fake`): badge Cần bạn = 1, overlay taskbar = 1 (hook
  E2E của F16), 3 chat `○` ở danh sách Chats, hook thông báo OS ghi đúng 1 thông báo.

### 10. Phân việc với F16, F09 (AC-04-06)
- F16 (AC-16-04) làm badge Cần bạn, overlay taskbar và hook E2E đọc overlay; F09 làm approval, `approvals.pending`,
  topic `approvals`, thông báo OS (R1: chat không gửi). F04 không viết lại phần nào trong đó.
- F04 chỉ thêm kịch bản kết hợp "chat rảnh + approval" ở hai tầng (engine, E2E) để giữ R2b khi các phần trên đổi. Thông báo
  OS và hook E2E đếm thông báo nằm ở T-16-33 (desktop, F16 R11 + F09 R1); T-04-27 phụ thuộc task đó.
- Kiểm mắt overlay trên taskbar Windows thật: gộp vào việc `local` của F16 (AC-16-04) hoặc demo M3, không có task `local`
  riêng cho F04 (Q4).

### 11. Rủi ro
- Fixture replay Codex phụ thuộc F06 (luồng F). Chưa có fixture → T-04-28 chỉ kiểm được với provider giả mang tên
  `codex`, chưa đạt AC đủ.
- Codex SDK có thể không tiếp tục thread sau khi đổi model; khi đó cùng provider khác model cũng phải mở phiên mới. Phát
  hiện ở T-04-28 thì dừng và hỏi phiên spec (R6 ghi tiếp tục phiên).
- UI header Codex (luồng F, sóng 2b) nằm trong thư mục `apps/ui/src/screens/sessions/**` của luồng U1 (sóng 2a): chỉ làm
  khi U1 không có PR mở chạm `sessions/chat/` (kế hoạch §10.4 mục 4).
- `input.submit` trùng tên giữa chat và bước `input`: đổi contract sai có thể làm hỏng chat Phase 1 (test Phase 1 bắt).

### 12. Câu hỏi mở cho Owner
- **Q1. Chữ "tóm tắt" trong AC-04-07.** R3 / R6 dùng trích đoạn không gọi model. Đề xuất: test theo trích đoạn R3; phiên
  spec sửa AC-04-07 thành "prompt có trích đoạn" trong PR spec riêng.
- **Q2. Luồng của UI header Codex.** Kế hoạch §6 xếp "đổi agent trong chat" vào luồng F. Đề xuất: giữ ở F (cần
  `agents.resolve` có Codex), làm sau khi U1 xong phần chạm `sessions/chat/`.
- **Q3. Dạng `input.submit` cho chat và bước `input`.** F04 §6 và F09 §6 ghi hai dạng khác nhau cho cùng tên lệnh (02 §11
  chỉ ghi tên). Đề xuất: giữ một lệnh, input là union `{sessionId, text}` | `{approvalId, values}`; N-b chốt ở M0, phiên
  spec ghi lại 02 §11.
- **Q4. Hook E2E và kiểm taskbar thật cho AC-04-06.** Đã xếp: thông báo OS và hook đếm làm ở T-16-33 (desktop), hook
  overlay trong task của F16 (AC-16-04); còn hỏi: kiểm mắt taskbar thật gộp vào việc `local` của F16 hoặc demo M3.
- **Q5. F04 R10 (memory dự án cho chat).** Spec F04 ghi R10 là "phase 2, F15", nhưng §7 của spec (Theo phase) không có AC
  cho R10 và plan F04 Phase 2 không có task. Plan F15 (PR #148, Q1-F15-2) đề xuất dời phần memory cho chat. Đề xuất: theo
  Q1-F15-2; nếu Owner giữ R10 ở Phase 2 thì phần engine là task của F15 (mức `lean`), F04 chỉ thêm kịch bản test chat có
  project nhận memory; phiên spec sửa dòng R10 trong PR spec riêng cho khớp quyết định.
