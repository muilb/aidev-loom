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

## Phase 2 — draft, chờ Owner duyệt

> Trạng thái: draft — chờ Owner duyệt (plan chạm kernel / contracts, 03 §3 bước 3). Vị trí module ghi theo **sau** PR tách
> kernel (G2, ADR-013): lõi `packages/kernel` giữ `events`, `session`, `runner`, `scheduler`, `guard`, `budget`, `recover`,
> `chat/`; dịch vụ ở `packages/services/<tên>` (`@aidev/service-<tên>`), thêm 4 package của ADR-014 (F06 dùng
> `service-review` và `service-config`).

AC Phase 2 (F06 [§4 "Theo phase"](spec.md#4-hành-vi), AC ở [§7](spec.md#7-tiêu-chí-chấp-nhận)): AC-06-02, AC-06-03, AC-06-09,
AC-06-11, AC-06-12, AC-06-15, AC-06-16, AC-06-17, AC-06-18, AC-06-20, AC-06-25, AC-06-28, AC-06-29, AC-06-30, AC-06-31,
AC-06-34, AC-06-35, AC-06-37 (18 AC). Quy tắc: R1 (khối feedback, khối memory), R2 / R2b (plugin snapshot, skill,
`settings` deny), R7 (`output_schema`, `no_changes`), R12 (Codex không có `maxTurns`), R15, R17 (Codex), guard script
(02 §7.3 bước 4).

Ngoài AC của F06, phần này giữ việc chung đã phân ở kế hoạch Phase 2 (§6, §7): làn 0 (migration 003, dependency + khung
step type ở `engine-host`, contracts DSL, khung 4 package dịch vụ mới của ADR-014 — T-06-44), runner đầy đủ (02 §3.6–3.7, §10.3, §2.5, §3.10, §14.2; INV-04, INV-09,
INV-14, INV-18), `workflows/implement.yaml`, `apps/cli` chạy `implement` headless tới PR (M1), luồng F (Codex) và các
việc làn 2 phía runner. Phần engine của F02 / F03 (luồng A) do plan của F02 / F03 ghi.

### 1. Module chạm tới

| Module / package | Việc | Nơi | Mức |
|---|---|---|---|
| `adapters/store/src/migrations/003_*` | Mọi bảng Phase 2 của 02 §10.1 + index; `workflow_snapshots.memory_versions_json` | adapter | 2 |
| `contracts/workflow.ts` | DSL Phase 2: phong bì bước chung (`uses` bất kỳ, `with` validate theo `configSchema` của step type), `when`, `on_fail` (`stop` / `continue` / `{goto, max_attempts, feedback}`), `timeout`, template, phiên bản schema §3.9b; `with` đủ của `agent` (§4.1) | contracts | 2 |
| `contracts/agent.ts`, `contracts/step.ts` (mới), `api/*`, `settings.ts` | `AgentRunInput` thêm `plugin`, `skills`, `denyRules`; `done.contextTokens`; kiểm JSON Schema tập con strict + đổi sang zod (ADR-003); interface các gateway của `StepContext` (02 §4) chỉ là type; payload event `agent_handoff`, `tool_blocked.guard`; khoá settings guard cấp app | contracts | 2 |
| `kernel/runner/` (lõi) | `when`, `goto` lùi + `loop_counters` cùng transaction, `iteration`, `cause`, output / template giữa bước, chạy mọi step type đã đăng ký, `StepContext` đủ trường, `previous` cho `continue_session`; gọi port `FindingsPort` và chạy phần ghi finding / `step_run_feedback` do dịch vụ đưa vào trong transaction kết quả bước / tạo step run (INV-18) | lõi | 2 |
| `services/review` (`@aidev/service-review`, mới — ADR-014 §2) | Vòng đời finding 02 §10.3 (fingerprint, `finding_occurrences`, `resolved` / `reopened`), `selectFeedback` → `ctx.feedback`, dựng phần ghi `step_run_feedback`; cùng package với approval của F09 (Q-F09-1) | dịch vụ | 2 |
| `kernel/session/resume.ts`, `kernel/recover/`, `kernel/runner/snapshot.ts` (lõi) | Resume `fromStepId` / `note` / HEAD (02 §2.5), `paused`; recover Phase 2; snapshot đủ 02 §3.10 (prompt file, guard, vai trò tuỳ chỉnh, plugin snapshot, `teamConfigSha`, phiên bản memory) | lõi | 2 |
| `kernel/budget/` (lõi) | Budget workflow (≤ trần app), phút không tính lúc chờ rate limit (02 §14.2, INV-09 không-fanout) | lõi | 2 |
| `kernel/scheduler/` (lõi) | `maxPerProject` cho session có worktree (02 §14.1); `waiting(approval)` không giữ slot | lõi | 2 |
| `kernel/guard/` (lõi) | Bước 4 của chuỗi: guard script theo thứ tự, `match`, fail-closed (INV-14), lý do deny trả agent; gọi port `GuardScriptHost`, `ShellInspector` | lõi | 2 |
| `adapters/process/` | Cài đặt `GuardScriptHost`: `persistent` (JSON-lines, khởi động lại khi lỗi) và `spawn`; timeout ≤ 10 s | adapter | 2 |
| `adapters/isolation/` | Cài đặt `ShellInspector`: lexer Bash / PowerShell mang từ PoC (AC-06-17) — cùng lớp cô lập theo profile; lõi chỉ quyết định deny qua port (01 §3.1) | adapter | 2 |
| `steps/agent/` | Khối feedback (20 KB), ghi chú resume, `prompt_file`, khối memory T-15-10; `no_changes`; `output_schema` (validate lại, thử lại 1 lần bằng resume); `continue_session` + gói bàn giao (R15); viết lại `/<lệnh>` | steps | 1 |
| `services/config` (`@aidev/service-config`, mới — ADR-014 §2, Q3-F06-3) | Plugin snapshot: chép `.claude/commands/**`, `.claude/skills/**`, CLAUDE.md từ commit cấu hình, làm sạch (ADR-004), manifest; đọc git qua port do `engine-host` nối | dịch vụ | 2 |
| `services/workflow-catalog` | Validate phần F06 (`/lệnh` theo danh sách lệnh của plugin snapshot qua port, tập con strict, cảnh báo Codex `max_turns`, cảnh báo làm sạch) | dịch vụ | 2 |
| `services/agents` | `allowUnscopedProviders`, từ chối Codex cho vai trò base `implementer` (gốc và tuỳ chỉnh) khi lưu / validate | dịch vụ | 2 |
| `providers/provider-claude` | `plugins` + `managedSettings` (ADR-004), tool `Skill` khi `skills` khác `off`, `settings` deny từ danh sách nhạy cảm (02 §7.3), `contextTokens` cuối lượt | provider | 2 |
| `providers/provider-codex` | Lên mức sản phẩm: đăng ký trong registry, `codexPathOverride` + PATH (ADR-001), profile `none` | provider | 2 |
| `providers/provider-fake` | Kịch bản theo bước + attempt cho `implement` (R10): file ghi, `structured`, `contextTokens`, `session_not_found` | provider | 2 |
| `engine-host` | Khung đăng ký step type Phase 2; nối port (guard host, shell inspector, plugin snapshot của `service-config`, finding của `service-review`, gateway); đăng ký Codex | host | 2 |
| `apps/desktop/build/vendor.ts` | Đóng gói vendor Codex (ADR-001 §89) | app | 2 |
| `workflows/implement.yaml`, `workflows/prompts/` | Workflow built-in `implement` (02 §3.1) | workflows | 1 |
| `apps/cli` | `run implement` headless tới PR: kịch bản `provider-fake`, in tiến độ bước, mã thoát khi chờ duyệt (không có lệnh duyệt / tin cậy, Q5-F06-5 Owner đã chốt) | app | 2 |
| `scripts/trace-check` (+ `lib/trace-phase.ts`) | `--phase 2`: `PHASE_INVS[2]`, feature thuộc trọn Phase 2 (Q9-F06-9) | scripts | 2 |

### 2. Interface (rút gọn)

```ts
// contracts/step.ts (mới, chỉ type — Q2-F06-2, Owner chốt 2026-12-16): gateway của StepContext theo 02 §4; feature chủ điền chi tiết
interface StepContextPorts {
  feedback?: Finding[];            // open/reopened, không dismissed (02 §3.7, INV-18)
  humanFeedback?: { approvalId: string; comment: string };  // comment "Yêu cầu sửa" của F09 (AC-09-02)
  workspace?: WorkspaceHandle;     // T-10-08: worktree, danh sách file đổi
  checks: CheckRunner;             // F08 (T-08-05)
  git: GitGateway;                 // F10 (T-10-09)
  human: HumanGateway;             // F09 (T-09-02)
  decide: DecisionGateway;         // F14 (T-14-05)
  memory: MemoryGateway;           // F15 (T-15-10)
}
type StepResult<O> =
  | { status: 'passed'; output: O; findings?: Finding[] }
  | { status: 'failed'; reason: StepRunReason; findings: Finding[]; output?: Partial<O> }
  | { status: 'waiting'; waitFor: 'approval' | 'input' | 'children'; token: string };

// kernel/runner (lõi)
interface AgentTurnRequest {        // thêm vào bản Phase 1
  outputSchema?: JsonSchemaStrict;  // R7, ADR-003
  resumeSessionId?: string;         // continue_session / thử lại output_invalid
  persistSession: boolean;          // R17
  skills: 'off' | 'all' | string[]; // R2b
  projectInstructions: boolean;     // CLAUDE.md từ snapshot vào systemAppend
}
interface PreviousRun { sdkSessionId: string; contextTokens?: number; contextWindow?: number; filesChanged: string[] }
interface StepContext { previous?: PreviousRun; resumeNote?: string; /* + StepContextPorts */ }
interface AgentGateway { noteHandoff(e: { fromSdkSession: string; reason: 'context_full' | 'session_not_found' }): void }

// services/review cài đặt, engine-host nối; lõi chỉ gọi và chạy `write` trong transaction của mình (INV-03, INV-18).
// `ReviewWrite = (db, emit) => 'ok' | 'conflict'` — kiểu chung với hàm áp của F09 (plan F09 §2).
interface FindingsPort {
  applyFindings(stepRun: StepRunRow, reported: Finding[], scope: 'full' | 'partial'): ReviewWrite; // cùng tx với kết quả bước
  selectFeedback(sessionId: string, fromStepId: string, stepRunId: string): { feedback: Finding[]; write: ReviewWrite }; // write ghi step_run_feedback
}

// port do engine-host nối (lõi không import adapter, 01 §3.1)
interface GuardScriptHost {
  open(sessionId: string, guards: GuardSpec[], env: AgentEnv): Promise<void>;          // persistent: ≤ 1 s
  ask(sessionId: string, guard: string, input: GuardInput): Promise<GuardVerdict>;      // lỗi / timeout / JSON sai → deny
  close(sessionId: string): Promise<void>;
}
interface ShellInspector { paths(cmd: string, shell: 'bash' | 'powershell'): { paths: string[]; inlineRead: boolean } | { unparsable: true } }
interface PluginSnapshotPort {     // services/config cài đặt, gọi lúc tạo session
  build(projectId: string, configSha: string): Promise<{ dir: string; hash: string; commands: string[]; skills: string[]; changes: SanitizeChange[] }>;
}

// contracts/agent.ts
interface AgentRunInput { plugin?: { path: string }; skills: 'off' | 'all' | string[]; denyRules: string[] /* + Phase 1 */ }
interface ProviderSessionFiles {
  sessionFilesSize(sdkSessionIds: string[]): Promise<{ bytes: number }>;   // xem trước dọn dẹp
  deleteSessionFiles(sdkSessionIds: string[]): Promise<{ deleted: number }>;
} // R17, F13 R9 (T-06-15, T-06-43)
type DoneEvent = { type: 'done'; sdkSessionId: string; finalText: string; structured?: unknown; contextTokens?: number };
```

### 3. Dữ liệu / migration

- Migration **003** (số đã cấp cho làn 0, kế hoạch §7): `loop_counters`, `findings`, `finding_occurrences`,
  `step_run_feedback`, `approvals`, `decisions`, `memory_units`, `memory_links`, `memory_fts`, `memory_usage`,
  `memory_proposals`, `memory_commits`, `personal_memory`, `memory_eval_runs` và mọi index 02 §10.1. Bảng cũ:
  `workflow_snapshots`: đổi tên `memory_tree_hash` (001) → `memory_versions_json`, giữ `memory_config_json` (001), để
  schema đúng 02 §10.1 (plan F15 cũng ghi đổi tên); `sessions` thêm `workspace_json` (F10) và
  `pause_reason` (F03 R1 / F16 R18, `'user' | 'app_quit' | null`; đã có ở 02 §10.1). `step_runs` đã có
  `head_before`, `head_after`, `checked_sha` (001); `agent_turns` đã có chi phí và `compactions` (002). Index
  `memory_usage(scope, unit_id, created_at)` theo 02 §10.1 (đã sửa từ `entry_id`; Q8-F06-8 đã đóng).
- Snapshot (02 §3.10) tách thành T-06-45, không chờ worktree; resume / recover (T-06-13) chạy theo snapshot đã lưu.
  Fixture Claude thật do T-06-29 (`local`) ghi và làm sạch, test replay do T-06-46 (`duet`) viết (kế hoạch §10.2).
- Không tạo migration riêng cho F06. Đầu ra `structured`, `filesChanged`, `contextTokens` của bước nằm trong
  `step_runs.output_json`.
- Snapshot (02 §3.10) thêm vào `workflow_json` / `policy_json` hiện có: nội dung prompt file, guard đã áp, vai trò tuỳ
  chỉnh dùng tới, hash + danh sách của plugin snapshot, `teamConfigSha`; thư mục plugin ở
  `<AIDEV_HOME>/sessions/<id>/plugin/`.

### 4. Ngân sách LOC (ADR-013 §4, ADR-014)

Ước lượng theo kích thước code Phase 1 cùng loại (runner 251, guard/chain 122, budget 88, steps/agent 162).

| Package | Dự kiến thêm | Gồm |
|---|---|---|
| **`kernel` (lõi)** | **~640** (600–740) | runner `when` / `goto` / `loop_counters` / template / dispatch + lời gọi `FindingsPort` trong transaction ~240; resume + recover + snapshot ~130; gateway (`previous`, handoff, chuyển `plugin` / `skills` / `denyRules`) ~90; guard bước 4 + port ~90; budget workflow ~45; scheduler `maxPerProject` ~30; port `ShellInspector` ~15 |
| `contracts` | ~450 | DSL Phase 2 ~250; agent / step / API / settings ~200 (gồm kiểm tập con strict + đổi sang zod ~80) |
| `steps` | ~230 (`agent`) + khung 7 step type ~70 | feedback ~50, `output_schema` ~60, handoff ~60, `no_changes` ~20, `/lệnh` ~25, memory ~15 |
| `service-review` (mới) | ~160 | vòng đời finding 02 §10.3 + `selectFeedback` (cùng package với F09 ≈ 240) |
| `service-config` (mới) | ~220 | plugin snapshot + làm sạch |
| `service-workflow-catalog` | ~80 | validate F06 |
| `service-agents` | ~120 | `allowUnscopedProviders`, từ chối Codex theo base |
| `adapters/process` | ~180 | `GuardScriptHost` |
| `adapters/isolation` | ~280 | lexer shell (PoC) |
| `providers/*` | ~150 | claude ~80, codex ~40, fake ~30 |
| `engine-host` | ~120 | khung đăng ký + nối port + Codex |
| `apps/cli` | ~150 | kịch bản fake, tiến độ, lệnh duyệt / tin cậy |

**Lõi:** trần 6 000 cố định (ADR-014 §1). Plan này thêm ~640 (trước ADR-014 là ~800; vòng đời finding ~160 sang
`service-review`); tổng dự kiến cuối Phase 2 của mọi plan ~5 100 (ADR-014 §3). Ngoài lõi: vòng đời finding
(`service-review`), plugin snapshot (`service-config`), lexer shell (`adapters/isolation`), process guard
(`adapters/process`), quyết định handoff và `output_schema` (`steps`), type gateway (`contracts`). Phần còn lại (runner,
lời gọi ghi finding, resume, budget) phải chạy trong transaction của lõi (INV-03, INV-18).

`steps/agent` dự kiến ~390 dòng, quá "một step type 300 dòng" (01 §3.2) nếu tính cả step type (Q4-F06-4).
`service-workflow-catalog` 221 + ~80 = ~300 trước phần của F05. Trần theo ADR-014 §4 (đã duyệt):
`service-review` 600, `service-config` 1 200, `service-workflow-catalog` 1 000. Khung 4 package mới do một task N-b tạo (T-06-44).

### 5. Test

- **Unit (Vitest):** `when` (4 dạng ngữ pháp); goto chỉ lùi, `max_attempts` hết → `stop`; template `steps.<id>.output` /
  `status`, tra cứu thiếu → `template_error`; fingerprint (bỏ số dòng, chữ thường, khoảng trắng) và chuyển trạng thái
  finding (`service-review`); lõi chạy phần ghi của `FindingsPort` trong transaction (port giả); feedback 20 KB cắt theo severity; kiểm tập con strict + đổi sang zod; bộ làm sạch plugin (đủ ca ADR-004 §8);
  lexer shell (`cat ~/.ssh/id_rsa`, `node -e`, `python -c`, `powershell -Command`, redirect, `cd`, chuỗi `&&` / `|`).
- **Contract:** step type `agent` qua bộ contract chung (02 §4: abort, timeout, output đúng schema); `provider-testkit`
  thêm `contextTokens`; adapter Claude: hook không nhánh nào trả `allow` (AC-06-30 phần unit), `settings` deny sinh
  từ cùng nguồn danh sách nhạy cảm của guard, `plugins` / `managedSettings` / tool `Skill`.
- **Kịch bản engine** (`provider-fake` + git thật thư mục tạm): goto + feedback 3 vòng; crash giữa bước rồi resume không
  reset `loop_counters` (**INV-18**); resume `fromStepId` trước bước dở, HEAD lệch → `conflict`; sửa workflow / guard
  khi session chạy (**INV-04**); budget workflow chạm trần (**INV-09**); guard script timeout / exit 1 / JSON sai /
  process chết → deny (**INV-14**); `maxPerProject` + `waiting(approval)` (**INV-05**, **INV-02**); `continue_session`
  62 % / 30 % và `session_not_found` hai lần (AC-06-25, AC-06-37). Tên test chứa ID.
- **Replay fixture thật:** plugin snapshot `/hello`, shell nhúng, `skills`, `.claude/settings.json` của repo (AC-06-02,
  AC-06-28, AC-06-29, AC-06-31) — fixture ghi bằng `AIDEV_RECORD=1` trên máy Owner (task `local`); chat Codex trong
  project (AC-06-12).
- **CLI / M1:** `aidev-cli run implement --fake-agent` với remote bare cục bộ + `gh` giả (Q8 kế hoạch) tới PR; nhánh
  chính và nhánh check trượt → goto `code` có feedback.
- **Làn 2:** fake agent đi mọi nhánh của `implement` (phần agent); E2E `implement` trên bản đóng gói (CI
  `windows-latest`); `trace-check --phase 2` strict.
- **`local` (Q6 kế hoạch):** `implement` qua `aidev-cli` với Claude thật (nửa sau M1); chat chọn Codex bằng tài khoản thật
  (tiêu chí thoát 2); INV-13 / AC-06-30 với `AIDEV_REAL=1`; ghi fixture thật cho plugin snapshot.

### 6. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Lõi gần trần 6 000 (~5 100 cuối Phase 2, ADR-014 §3) | Vòng đời finding ở `service-review`, plugin snapshot ở `service-config`, phần thuần / process ngoài lõi; plan Phase 3 chạm lõi ghi số dòng dự kiến |
| Phần ghi finding của `service-review` chạy ngoài transaction kết quả bước (vỡ INV-18) | `FindingsPort` chỉ trả `ReviewWrite`, lõi chạy trong transaction của mình; kịch bản crash giữa bước kiểm finding và `loop_counters` cùng commit |
| Phase 1 chặn mọi Bash / PowerShell (`guard/chain.ts` fail-closed) → `workspace-write` với Claude thật gần như chỉ có Write / Edit | T-06-25 (lexer) phải merge trước task `local` chạy `implement` thật (T-06-38) |
| T-06-11 (runner) sát giới hạn ~400 dòng / task | Type gateway tách sang T-06-16, scheduler sang T-06-17; nếu vẫn lớn thì phiên spec thêm task mới (không đánh số lại) |
| `StepContext` là điểm chung của F08 / F09 / F10 / F14 / F15 | T-06-16 khai type một lần ở làn 0 theo 02 §4; sau M0 đổi bằng PR contracts riêng mức 2 |
| Fixture plugin snapshot chỉ ghi được bằng Claude thật | Task `local` T-06-29 ghi fixture + test replay; trước đó test unit ánh xạ option ở T-06-27 |
| FTS5 trigram `remove_diacritics` cần SQLite ≥ 3.45 trong driver của ADR-005 | T-06-08 kiểm phiên bản SQLite lúc migrate, thiếu → lỗi rõ ràng, không âm thầm bỏ index |
| Codex: vendor ~439 MB (ADR-001), `apps/desktop/build/vendor.ts` cũng là file của luồng app shell | Một PR riêng (T-06-31), phiên điều phối xếp thứ tự với luồng đang sửa `apps/desktop` |
| CLI headless phải trả lời approval trong khi INV-10 chỉ cho command của UI | Không có cờ tự duyệt và không có lệnh duyệt / tin cậy trong CLI; Owner chốt Q5-F06-5 ngày 2026-12-15 |

### 7. Câu hỏi mở cho Owner

- **Q1-F06-1 — Lõi vượt trần.** Đã chốt (Owner, 2026-12-15, ADR-014): trần 6 000 cố định + tách package. Vòng đời
  finding (~160) sang `@aidev/service-review` (cùng approval của F09), lõi chỉ gọi port và chạy phần ghi trong transaction
  kết quả bước; dựng snapshot giữ trong lõi. Lõi của plan này ~640.
- **Q2-F06-2 (đã chốt) — Nơi khai type gateway của `StepContext`.** **Owner chốt 2026-12-16** theo đề xuất: khai ở
  `contracts/step.ts` (chỉ type; ADR-013 §2 cho phép "contracts / kernel") để tiết kiệm ~60 dòng lõi, lõi re-export. Thêm
  trường `humanFeedback?: {approvalId; comment}` để comment "Yêu cầu sửa" vào prompt (F09 AC-09-02; `feedback` của 02 §4
  chỉ nhận `Finding[]`); 02 §4 đã sửa theo. T-06-16 không còn chờ câu này.
- **Q3-F06-3 — Nơi đặt plugin snapshot** (~220 dòng). Đã chốt (Owner, 2026-12-15, ADR-014 §2): `@aidev/service-config`
  (cùng chỗ đọc `.aidev/` ở commit cấu hình); `service-workflow-catalog` chỉ validate `/lệnh` theo snapshot qua port.
- **Q4-F06-4 — "Một step type 300 dòng" (01 §3.2).** `steps/agent` dự kiến ~390 dòng (chia nhiều file ≤ 400). Giới hạn
  tính cho cả step type hay cho từng file? Nếu cả step type: chuyển phần dựng gói bàn giao (R15, ~60) vào lõi (thêm LOC
  lõi) hay nâng giới hạn bằng ADR?
- **Q5-F06-5 (đã chốt) — CLI headless và INV-10 / INV-21.** M1 cần đi qua bước `approval` của `implement` và tin cậy lệnh
  check của repo fixture. Đề xuất cũ (lệnh `aidev-cli approve|reject|trust`) bị bỏ vì ở Phase 2 agent có shell (T-06-25) gọi
  được chính lệnh đó, phá INV-10. **Owner chốt 2026-12-15:** CLI không có lệnh duyệt / tin cậy; `aidev-cli run` dừng với mã
  thoát khi chờ duyệt, người dùng duyệt / tin cậy trong app desktop rồi `aidev-cli resume`; kịch bản M1 tự động (T-06-37)
  gọi router IPC trong tiến trình test như UI (chỉ có trong test).
  **Owner sửa 2026-12-21** (chat Claude Code): giữ quyết định CLI không có lệnh duyệt / tin cậy; bỏ câu "duyệt / tin cậy trong
  app desktop rồi `aidev-cli resume`", vì CLI bắt buộc `AIDEV_HOME` riêng và từ chối thư mục của app nên app không thấy session
  của CLI. CLI dùng cho test và CI. Session cần duyệt hoặc project cần tin cậy thì tạo và chạy trong app desktop. CLI gặp
  `waiting(approval)` thì dừng với mã thoát 3 và hướng dẫn chạy trong app; `aidev-cli resume` dùng cho session `paused` hoặc
  `failed` còn chạy tiếp được. Nửa sau M1 với Claude thật (T-06-38) chạy trong app desktop thay cho CLI.
- **Q6-F06-6 — `continue_session` khi provider không báo `contextTokens`** (Codex: SDK không có `getContextUsage`). R15
  không nói. Đề xuất: không biết mức context → mở phiên mới kèm gói bàn giao (`reason: context_full`), vì an toàn hơn
  tiếp phiên có thể đã đầy. Hay tiếp phiên cũ?
- **Q7-F06-7 — `task_budget` (R12, §4.1).** Không có trong danh sách Phase 2 của §4 và không có AC; option SDK còn alpha.
  Phase 2 có thêm trường vào schema `with` không (schema `.strict()` nên workflow có trường này sẽ lỗi validate)?
  Đề xuất: chưa thêm.
- **Q8-F06-8 (đã đóng) — Index `memory_usage(scope, entry_id, created_at)`** của 02 §10.1 trỏ cột `entry_id`, bảng có
  `unit_id`. Đã sửa: 02 §10.1 dùng `memory_usage(scope, unit_id, created_at)` và có cột `sessions.pause_reason` (dòng
  trạng thái của 02, Owner duyệt khi merge PR #152). T-06-08 không còn chờ câu này.
- **Q10-F06-10 — 02 còn ghi vòng đời finding "do kernel quản lý"** (§3.7, §10.3), trong khi ADR-014 §2 dời sang
  `service-review` (T-06-12; lõi giữ `applyHuman`). Việc của phiên spec: sửa câu đó trong 02 (cùng đợt sửa Decider ở
  Q1-F14-4).
- **Q9-F06-9 — Strict `trace-check --phase 2` cần 03 §2.** 03 §2 chưa có danh sách INV áp dụng cho Phase 2 (tiêu chí thoát
  3 của kế hoạch: mọi INV-01…INV-21), và F08 / F09 / F10 thuộc trọn Phase 2 nên không có dòng "Theo phase" (script hiện
  bỏ qua feature không có dòng này). Việc của phiên spec: thêm danh sách INV Phase 2 vào 03 §2 và quy tắc cho feature
  thuộc trọn một phase; T-06-42 chỉ sửa script theo đó.
