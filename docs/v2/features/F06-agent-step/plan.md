# F06 — Bước agent: plan Phase 1 (Owner duyệt 2026-12-09)

Phạm vi Phase 1 theo F06 §4: registry, `provider-claude`, `provider-fake`, `provider-testkit`, profile `chat`; R1 (chưa có
khối feedback / memory), R3–R6, R8, R9, R9b, R10, R11, R12–R14, R16, R17. Provider và testkit đã xong ở Phase 0
(contract 02 §5 vòng 2, fixture thật); Phase 1 làm **bước `agent` trong `steps`** và phần kernel quanh nó.

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `steps/agent/` | `run(ctx)`: dựng message đầu (R1), gọi `provider.run(input)`, chuyển event provider → event miền + transcript, kết thúc lượt (R7) |
| `steps/agent/transcript.ts` | ghi JSONL theo lượt qua `redactSecrets` (INV-12), `agent_turns` (usage tách 4 loại + `costUsd`, R4) |
| `steps/agent/errors.ts` | `AgentErrorCode` → `reason` của step / `stateReason` của session (§13); `transient` thử lại 2 lần (10 s, 30 s); `rate_limited` chờ `retryAfterMs`; `session_not_found` → mở phiên mới (R15), không fail |
| `kernel/guard/` | `toolGuard` Phase 1: profile → danh sách nhạy cảm → `readScope` (worktree = thư mục project cho chat, R9b). Guard script là Phase 2 |
| `kernel/agents/` | `resolveAgent` Phase 1 (xem F12 T-12-05) |

## 2. Interface

```ts
// steps (contract 02 §4, rút gọn cho Phase 1)
interface StepContext { session: SessionView; step: StepSnapshot; signal: AbortSignal; agents: AgentRunner; emit(e: DomainEvent): void; budget: BudgetGate; home: string }
interface StepType { id: 'agent'; run(ctx: StepContext): Promise<StepResult> }
```

## 3. Test
- Replay fixture Claude thật đã có (`read-file`, `blocked`, `max-turns`, `resume-1/2`, `compact`…): usage, cache %, `tool_blocked`, `max_turns`, compaction, AC-06-24 (đã có replay ở provider, thêm kiểm ở tầng step).
- `provider-fake`: lỗi `transient` 2 lần, `auth`, `rate_limited`, abort giữa lượt.
- Guard: đường dẫn tuyệt đối, `..`, junction, tên 8.3, `~/.ssh/id_rsa` khi `unrestricted` (INV-13 phần chặn trực tiếp; phần Grep / Glob gián tiếp chạy test thật `AIDEV_REAL=1`, không trong CI).

## 4. Rủi ro
- INV-13 phần đọc gián tiếp chỉ kiểm bằng test thật → ghi lịch chạy `AIDEV_REAL=1` trước demo Phase 1.
- `steps/agent` ≤ 300 dòng / step type (01 §3.2): tách transcript, errors, prompt ra file riêng.
