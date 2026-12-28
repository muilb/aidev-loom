# F03 — Màn hình session: plan Phase 1 (Owner duyệt 2026-12-09)

Phase 1 (đủ cho chat): R1 tối thiểu (tiêu đề, chip, thời gian chạy, Huỷ), R4, R8, R9, R10.
AC Phase 1: AC-03-01, 03, 04, 06, 07, 08, 15 (một phần) ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `kernel/views/session.ts` | `session.get`, `session.transcript({id, stepRunId?, cursor, limit ≤ 200})` đọc JSONL theo trang, `session.events({cursor})` |
| `engine-host` | topic `session:<id>`: tiến độ + dòng transcript mới, gộp ≤ 10 lần/s |
| `apps/ui/src/screens/sessions/session-view/` | header Phase 1, chip trạng thái (ký hiệu chung với cây), tab Hội thoại (markdown an toàn, tool call một dòng bung được, tool bị chặn), Huỷ (xác nhận, "Đang huỷ…"), đổi session chỉ đổi kênh subscribe |

Markdown: `react-markdown` **không** bật HTML thô, lọc URL chỉ `https:` / `http:` / `mailto:` (AC-03-08). Thêm dependency ở làn 0.

## 2. Test
- Engine: 10 000 event → trang đầu < 500 ms, không trả > 200 dòng transcript (AC-03-03, NFR-01).
- UI: `<script>`, `javascript:` hiển thị dạng text (AC-03-08); đổi A → B không lộ header của A (AC-03-04, test có độ trễ giả); nút theo trạng thái + `conflict` (AC-03-06).
- Realtime ≤ 1 s, không tải lại toàn bộ (AC-03-01).

## 3. Rủi ro
Transcript lớn: đọc JSONL theo offset (lưu offset dòng trong `agent_turns` hoặc file chỉ mục cạnh JSONL) để không quét cả file mỗi trang.

## Phase 2 — draft, chờ Owner duyệt

Phase 2 (spec §4): R1 đầy đủ (gồm R1c dòng git, R1d), R2, R3, R5, R6, R7, R11, R14. AC Phase 2: AC-03-02, 05, 09, 13, 14,
15 (đủ) ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). R12, R13 (theo vòng, bảng findings) ở Phase 3 cùng F07.
Phía engine thuộc luồng A (query / read model ở `service-views` mức 1; phần ghi trạng thái ở lõi), UI thuộc luồng U1 (engine
giả, chạy lại với engine thật sau M2 — kế hoạch §6). Dữ liệu của step `check` / `policy` / `git.*` / `decide` / approval /
memory do feature tương ứng ghi; F03 chỉ đọc và hiển thị nguyên văn (không tính lại ở UI, AC-03-09).

### 1. Module chạm tới

| Module / package | Việc | Mức dự kiến |
|---|---|---|
| `contracts/api/session.ts`, `session-views.ts` | Query `session.steps`, `session.checks`, `session.diff`; command `session.pause`; `SessionDetail` thêm `git` và `budget.decisions` / `usage.decision` | 2 (N-b) |
| `kernel/runner/` (lõi) | `session.pause` (R1): đánh dấu, chuyển `paused` ở ranh giới bước; `session.cancel` khi bước không phải agent đang chạy (R8, AC-03-02) | 2 |
| `kernel/session/repo.ts` (lõi) | `session.get` điền `git` (dữ liệu F10) và `budget.decisions` / `usage.decision` (dữ liệu F14) | 2 |
| `@aidev/service-views` | `session.steps` (snapshot + step run mới nhất + `loop_counters` + nhãn `decide`), `session.checks` (`step_runs.output_json` của check / policy, đuôi output qua `CheckOutputPort`), `session.diff` (qua `DiffPort`), `session.memoryUsage` (bảng `memory_usage` theo step run, T-03-26) — chỉ query, đúng phạm vi ADR-013 §2 | 1 |
| `engine-host` | Nối `DiffPort` (adapters/git, chỉ đọc) và `CheckOutputPort` (đuôi file output đã che secret trong `<AIDEV_HOME>/sessions/<id>/`) | 2 |
| `apps/ui/src/screens/sessions/{header,view,steps,changes,checks,events,transcript}/` | Header đủ + dòng git; hộp thoại "Chạy tiếp…"; dải bước; thẻ quyết định; tab Thay đổi / Kiểm tra / Sự kiện; khung thẻ Cần bạn; dòng Memory trong tab Hội thoại | 1 |
| `apps/ui/src/locales/*/f03.json`, `docs/glossary.md` | Chuỗi VI/JA; thuật ngữ mới (Tiếp tục / Chạy tiếp…, Chạy lại, base đã tiến, thẻ quyết định, tự động, output tail…) thêm trong cùng PR (kế hoạch §7) | 0 |
| `apps/desktop/e2e/` | E2E màn session của `implement` với engine thật + ảnh chuẩn VI/JA | 1 |

### 2. Interface

```ts
// contracts — query mới (02 §11, F03 §6)
type StepState = 'not_started' | 'pending' | 'running' | 'passed' | 'failed' | 'skipped' | 'cancelled';
interface StepView {                        // một dòng của dải bước (R2)
  stepId: StepId; uses: string; auto: boolean;          // auto = policy do kernel chèn (02 §3.8 quy tắc 6)
  state: StepState; attempts: number; durationMs: number | null; lastStepRunId: Id | null;
  loop: { count: number; max: number } | null;           // từ loop_counters, cạnh bước đích (`↺ n/max`)
  decision: { label: string; probability: number | null } | null;  // bước decide: giá trị lưu ở `decisions`
}
'session.steps':  ({ sessionId }) => { items: StepView[] }                         // ≤ 60 (30 bước + policy trước mỗi git.pr)
'session.checks': ({ sessionId, stepRunId?, cursor?, limit≤50 }) => Page<CheckRunView>  // F08 §6 + outputTail (≤ 16 KB, đã che)
'session.diff':   ({ sessionId, file?, from?, to? }) =>
  | { files: { path; oldPath?; status; added; deleted; protected: boolean; runnerConfig: boolean; binary: boolean }[] }
  | { file: { path; hunks: string; truncated: boolean } };                          // from/to dùng cho R12 (Phase 3)
'session.memoryUsage': ({ sessionId, stepRunId?, cursor?, limit≤50 }) =>                // R14, T-03-25
  Page<{ stepRunId; level: MemoryLevel | null; createdAt; records: MemoryUsageRecord[] /* ≤ 500 */; moreRecords: number }>
'session.pause':  ({ sessionId, reason?: 'user' | 'app_quit' }) => { session: SessionDetail }
                  // `running` → dừng ở ranh giới bước; `queued` → `paused` ngay; `waiting` / trạng thái cuối → conflict
                  // SessionDetail.pauseReason: 'user' | 'app_quit' | null (cột sessions.pause_reason, T-06-08)

interface SessionDetail {                   // thêm
  git: null | { branch: string; baseRef: string; baseSha: string; fetchedAt: Timestamp | null; stale: boolean;
                baseStatus: { aheadBy: number; conflicts: string[] /* ≤ 5 */; moreConflicts: number } | null;
                prUrl: HttpsUrl | null; pushedSha: string | null };
  budget: Budget & { decisions?: { calls: number; memoryCalls: number } };          // 02 §14.2
  usage: SessionUsage & { decision?: { calls: number; memoryCalls: number; inputTokens: number; outputTokens: number } };
}

// service-views — port do engine-host nối
interface DiffPort { files(worktree: string, from: string, to: string): Promise<DiffFile[]>; file(worktree, from, to, path, maxBytes): Promise<FileDiff> }
interface CheckOutputPort { tail(sessionId: string, outputPath: string, maxBytes: number): Promise<string | null> } // chặn đường dẫn ngoài thư mục session
```

Realtime: không thêm loại event cho topic `session:<id>`. UI làm mới `session.steps` / `session.checks` / `session.get` khi
nhận event miền đã commit có sẵn trên topic (`step_started`, `step_finished`, `check_result`, `policy_result`,
`decision_made`, `pushed`, `pr_created`, `base_conflict`, `loop_iteration` — engine-host đã đẩy dạng `{type: 'event'}`).

Dữ liệu từ feature khác (UI dùng type của contracts tương ứng): approval / input của thẻ Cần bạn (T-09-01, F09), bản ghi
quyết định + "Xem state đã gửi" (`decisions.list`, T-14-01), `session.fork` (T-10-01). Dòng Memory (R14) dùng query riêng
`session.memoryUsage` (T-03-25, Owner chốt 2026-12-17): `memory.usage` chỉ có số tổng theo project, không có bản ghi
theo step run.

### 3. Dữ liệu / migration

Không thêm bảng, không migration riêng. Chỉ đọc bảng của 02 §10.1 do migration 003 (T-06-08) tạo: `step_runs`
(`output_json`, `head_before`, `head_after`, `checked_sha`), `loop_counters`, `decisions`, `approvals`, `memory_usage`;
`workflow_snapshots.policy_json` (đường dẫn bảo vệ / runner config cho tab Thay đổi). Dòng git đọc từ chỗ lưu branch /
base / PR của F10 (cột do T-06-08 tạo).

### 4. Ngân sách LOC (ADR-013 §4, trần lõi theo ADR-014)

| Package | Dự kiến thêm | Lý do |
|---|---|---|
| `kernel` (lõi) | **≈ 110 dòng** | `session.pause` + chuyển `paused` ở ranh giới bước (~55); huỷ bước không phải agent, chờ ≤ 10 s (~20); `session.get` điền `git`, `decisions` (~35) |
| `service-views` | ≈ 300 | `session.steps` (~110), `session.checks` (~90), `session.diff` (~100); 312 → ≈ 610 / 1 400 (trần ADR-014 §4), chưa tính read model Audit (F13) |
| `engine-host` | ≈ 60 | Hai port |
| `contracts` | ≈ 250 (+ test) | Schema 3 query, 1 command, `SessionDetail` mở rộng |

Trần lõi 6 000 dòng cố định (ADR-014 §1); 110 dòng lõi của F03 đã nằm trong tổng lõi cuối Phase 2 dự kiến ~5 100 (ADR-014 §3).

### 5. Test

- Kịch bản engine (provider-fake, repo git tạm): `session.pause` với `running` dừng ở ranh giới bước, nhả slot (INV-05),
  `queued` → `paused` ngay và rời hàng đợi, `waiting` / trạng thái cuối → `conflict`, `pauseReason` lưu và đọc lại đúng (AC-03-06); check chạy lâu, Huỷ → `cancelled` ≤ 10 s và không còn tiến trình con (AC-03-02, kiểm
  danh sách process, chạy cả trên CI `windows-latest`); `session.get` có branch / PR đúng (AC-03-14); `session.steps` trả
  nhãn + xác suất `decide` bằng đúng bản ghi `decisions` (AC-03-09); mọi query ≤ 500 bản ghi (INV-11).
- Unit `service-views` với port giả: `session.diff` đánh dấu đường dẫn bảo vệ, file nhị phân / lớn; `session.checks` lọc
  theo step run, cursor.
- UI (Vitest + engine giả): nút theo trạng thái (AC-03-06 mở rộng), chép branch đúng chuỗi, link PR chỉ `https://`
  (AC-03-14), hộp thoại Chạy tiếp (AC-03-05), dải bước ở thang xám phân biệt mọi trạng thái bằng ký hiệu (AC-03-15), thẻ
  quyết định hiện nguyên giá trị (AC-03-09), dòng Memory khớp `memory_usage` (AC-03-13).
- E2E Playwright trên bản đóng gói sau M2 (provider-fake, decision-fake, remote bare + `gh` giả) + ảnh chuẩn VI/JA; thread Duet
  của T-03-23 tự tạo, xem và commit ảnh chuẩn vào cùng PR (câu hỏi 10 của PR #147, Owner chốt 2026-12-15). Không test nào cần `AIDEV_REAL=1`.

### 6. Rủi ro

- Màn session hiển thị dữ liệu của 6 feature khác (F08, F09, F10, F14, F15, F06): UI làm trước trên engine giả theo contract
  N-b; contract đổi sau M0 → làm lại. E2E chia hai task theo sóng (2a: check / git / huỷ / chạy tiếp; 2b: Jev / memory).
- `service-views` mức 1 nhưng đọc file (đuôi output) và git (diff): đặt việc đọc sau port do `engine-host` (mức 2) nối;
  output đã che secret khi ghi (INV-12), port không che lại và không ghi file (ADR-013 §2).
- Diff repo lớn: danh sách file chỉ `--numstat`, nội dung tải từng file khi bung, có trần kích thước.
- Huỷ trong lúc check (AC-03-02) phụ thuộc kill cây tiến trình của `adapters/process` (F08, AC-08-07); test chập chờn trên
  Windows đã thấy ở Phase 1 (kế hoạch §10.3) → nếu đỏ chập chờn, agent local tái hiện.

### 7. Câu hỏi mở cho Owner

- **Q2-F03-1** — Fork (R1, F10 R8: "cùng workflow hoặc workflow khác"): (a) nút Fork mở hộp thoại Session mới điền sẵn
  workflow + yêu cầu + tham số, base khoá "fork từ #seq @ sha", đổi được workflow; (b) tạo ngay session cùng workflow. Đề
  xuất (a). Contract `session.fork` thuộc T-10-01 cần nhận `workflowId` / `request` / `params` nếu chọn (a).
- **Q2-F03-2 (đã chốt)** — F16 R18 ghi khi thoát "session `queued` → `paused` ngay", nhưng bảng 02 §2.2 (INV-01) chưa có chuyển
  `queued → paused`. **Owner chốt 2026-12-15: thêm `queued → paused` vào 02 §2.2** (phiên ADR-014 sửa 02 trong PR #152). Hợp
  đồng chung với nhóm UI (T-16-25): `session.pause({sessionId, reason?: 'user' | 'app_quit'})`, lưu `pauseReason` (cột
  `sessions.pause_reason`, migration 003, T-06-08). Trên session `queued`, chỉ `reason: 'app_quit'` được chuyển sang `paused`;
  `reason: 'user'` hoặc không có lý do trả `conflict` (F03 R1). T-03-06 không còn chờ câu này.
- **Q2-F03-3** — `docs/glossary.md` §4 ghi "Pause / Resume = Tạm dừng / Chạy tiếp", còn F03 R1 (và F16 R20) phân biệt
  "Tiếp tục" (từ `paused`) với "Chạy tiếp…" (từ `failed` resumable). Đề xuất giữ hai nhãn theo spec; glossary thêm dòng
  "Continue (paused) = Tiếp tục / 再開" và đổi dòng Resume thành "Resume… (failed) = Chạy tiếp… / 続きから実行…" — chữ JA
  cần Owner chốt.
- **Q4-F03-4 (đã chốt)** — AC-03-13 đòi dòng Memory "3 mục (2 engine, 1 Jev)", nhưng F15 Phase 2 không hỏi Jev khi chọn
  memory (T-15-06; T-15-18 kiểm 0 request từ memory). **Owner chốt 2026-12-15:** Phase 2 kiểm phần không cần Jev (mục
  engine + mục tự đọc, khớp `memory_usage`, T-03-24); phần "1 Jev" dời sang Phase 3 cùng các điểm `memory.*` của F14. Dòng
  "Theo phase" ở §7 của spec F03 đã sửa theo (AC-03-13 một phần ở Phase 2, đủ ở Phase 3).

## Phase 3 — giao diện theo issue #447 (draft, chờ Owner duyệt)

Thứ tự, component dùng chung, test và rủi ro: [plan F16, phần Phase 3](../F16-app-shell/plan.md#phase-3--giao-diện-theo-issue-447-draft-chờ-owner-duyệt). Phần riêng của F03:

- **C1 (T-03-32), AC-03-25, 26 — cột duyệt và thanh.** `SessionView.tsx` đặt `NeedYou` cạnh `.sv-body` thay vì giữa `StepStrip` và
  các tab. Khung chính của session có `container-type: inline-size`; từ 1 100 px là cột 380 px, hẹp hơn là thanh. Một cây DOM cho
  cả hai dạng, nên chữ nhận xét còn khi đổi mốc. Thanh dùng `ConcernLine` của B và dòng base (`BaseLine` đã có). Bung thanh là
  state của `NeedYou`, không phụ thuộc bề rộng. Thẻ `input` và thẻ quyết định trên thanh chỉ có nút "Trả lời…".
- **C2 (T-03-33), AC-03-27 — bề rộng hội thoại.** Chỉ sửa `transcript.css` và `ConversationTab`: khung `--w-content`, căn giữa
  phần còn lại bên trái cột duyệt; đoạn văn `--w-prose`; tin người dùng căn theo mép phải đoạn văn; khối code cuộn ngang, có
  `tabIndex=0` và nhãn để cuộn bằng bàn phím. Chat dùng lại `ConversationTab` nên không sửa riêng `ChatView`.
- **D (T-03-34), AC-03-28; R1d — header, menu "⋯", dải bước.** `SessionHeader` thành hai dòng, dòng thứ ba chỉ khi `GitLine`
  có cảnh báo (sau bước `git.pr`). Menu "⋯" dùng lại `SessionMenu` / `sessionMenuActions` của cây (đã có mục mở cửa sổ mới),
  thêm mục riêng của header nếu thiếu. "Chi tiết" chứa phần còn lại của R1, R1c, R11, tiêu đề và branch đầy đủ, step type của
  từng bước. `StepStrip` gọn một dòng, bước bỏ qua gom cuối sau nhãn "bỏ qua:". Test phải sửa: `header/header-full.test.tsx`,
  `screens/sessions/screen.test.tsx`, `test/shell/session-window.test.tsx`; mask của ảnh `e2e/session-view.e2e.ts`.
- Không đổi contracts hay engine.
