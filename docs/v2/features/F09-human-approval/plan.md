# F09 — Người tham gia: `approval` và `input`: plan Phase 2

> Trạng thái: draft — chờ Owner duyệt (plan chạm kernel / contracts, 03 §3 bước 3).

F09 thuộc trọn Phase 2 (spec không có dòng "Theo phase"): R1–R14 và AC-09-01 … AC-09-13
([spec §7](spec.md#7-tiêu-chí-chấp-nhận)); riêng AC-09-13 / R14 phụ thuộc phần ghi memory của F15 vốn ở Phase 3 (Q-F09-3).
Luồng **D** (kế hoạch Phase 2 §6), trừ ba task nằm trên đường găng M1 chuyển sang luồng **C** (T-09-02 cổng lõi, T-09-03
khung `service-review`, T-09-06 step `approval` / `input`; T-08-08, T-06-36, T-06-37 cần chúng, mà §6 cho D bắt đầu sau khi
một luồng xong): step `approval`, `input`, cổng approval của lõi, package `@aidev/service-review`
(ADR-014 §2, phương án b của Q-F09-1), phía engine của hàng "Cần bạn". UI màn
Cần bạn, badge, phím `Ctrl+Shift+N` là F16 (T-16-20, T-16-23); lọc "Cần tôi" là F01 R7. Thẻ duyệt và form `input` (component dùng
chung cho F03 và màn Cần bạn) đặt trong F09, luồng U1 (trên engine giả). INV giao cho F09: INV-10; liên quan INV-05,
INV-15, INV-18.

## 1. Module chạm tới

| Module | Việc | Mức dự kiến |
|---|---|---|
| `contracts` (N-b) | `with` của `approval` (`title`, `show: [plan, diff, checks, memory]`, `on_changes?`, `expires_in?`) và `input` (`question`, `schema`); `when` của bước `approval` chỉ tham chiếu `params.*` (R5); schema form + `validateInputValues` thuần; payload theo loại approval (`plan`, `changes`, `policy_override`, `input`, `decision`, `memory_proposal`); command `approval.decide`, `input.submit` (thêm dạng approval `{approvalId, values}` vào union với dạng chat `{sessionId, text}` đã có, hai dạng `.strict()`, Q-F09-2 đã chốt), `finding.dismiss` (lý do ≥ 10), `finding.reopen`; `approvals.pending` đủ trường; payload event `approval_requested`, `approval_decided`, `policy_override`, `finding_dismissed`, `finding_reopened` | 2 |
| `kernel/human/` (lõi) | Chỉ cổng: `HumanGateway` (`requestApproval` / `requestInput` / `outcome`, gọi port `ReviewPort` của `service-review`); một hàm áp `applyHuman` chạy phần ghi do dịch vụ đưa vào (`approvals`, `findings`) + event + chuyển state session (`waiting(approval\|input)` nhả slot — INV-05; `waiting → queued`; `failed`) trong **một** transaction (INV-03, INV-18), phần ghi báo `conflict` → rollback; áp quyết định vào step run đang chờ khi session chạy lại (passed / `goto on_changes` cause `request_changes` / `failed`); đẩy topic `approvals` | 2 |
| `services/review` (`@aidev/service-review`, mới — ADR-014 §2) | Tạo / đọc bản ghi `approvals` (`expiresAt` trong payload, cờ thông báo OS — R1); `approval.decide`, `input.submit` (approval) với kiểm theo loại (comment, lý do override, `validateInputValues`, loại `decision` chuyển Decider); hết hạn (hẹn giờ + quét sau `recover()`); `finding.dismiss` / `reopen` (dùng vòng đời finding của F06 ở cùng package, T-06-12); `registerReviewHandlers(router)` chỉ đăng ký ở router IPC (INV-10). Mọi phần ghi đi qua hàm áp của lõi | 2 |
| `engine-host` | Nối `ReviewPort` vào `HumanGateway`; gọi quét hết hạn của `service-review` sau `recover()` của lõi và lúc khởi động | 2 |
| `steps/approval`, `steps/input` | dựng payload theo `show`, chỗ gọi tuỳ chọn `scope_drift` khi có `diff` (R10, chỉ hiển thị — INV-15); chưa có Decider thì bỏ qua, nên luồng C không chờ sóng 2b, lấy trạng thái base qua `ctx.git.baseStatus` (R13, F10 R5b), `expires_in`; `input`: form từ `schema`; output sau khi trả lời | 1 |
| `services/views` | query `approvals.pending({cursor})`: cũ nhất trước (F16 R13), tên session, thời điểm tạo, hết hạn (R7); `approval.get({approvalId})`: tóm tắt + payload + trạng thái + quyết định cho thẻ (T-09-13, Owner chốt 2026-12-17) | 1 |
| `apps/ui` (component chung) | thẻ duyệt (§5 của spec): khối plan / diff / checks / memory, dòng Jev, dòng base, bảng vi phạm policy, nhận xét, Duyệt / Yêu cầu sửa / Từ chối / Override, phím `A` / `C` / `R` chỉ khi thẻ đang focus; form `input`; thẻ quyết định lên người (R11); hộp Bỏ qua / Mở lại finding (R12); namespace i18n `f09` | 1 |

Phụ thuộc: runner `when` / `goto` / `loop_counters` (T-06-11), vòng đời finding ở `service-review` (T-06-12; khung
package do T-06-44 tạo ở N-b), migration 003 bảng `approvals`
(T-06-08); Decider + điểm `approval.scope_drift` (T-14-10, nối vào chỗ gọi tuỳ chọn của T-09-06 ở sóng 2b, kèm test AC-09-09); bước `decide` với
`on_uncertain: human` tạo approval loại `decision` và ghi `decisions` `source: human` khi trả lời
(T-14-06, T-14-08); thông báo OS ở main process từ event
`approval_requested` (T-16-33 của nhóm UI; bấm thông báo mở đúng session và thẻ). Approval `policy_override` do bước `policy` của F08 tạo (T-08-08).

## 2. Interface (rút gọn)

```ts
// kernel — StepContext.human (02 §4, §9)
interface HumanGateway {
  requestApproval(req: { kind: ApprovalKind; title: string; payload: ApprovalPayload; expiresInMs?: number;
                         onChanges?: string }): StepResult<never>;                 // → { status: 'waiting', waitFor: 'approval', token }
  requestInput(req: { question: string; schema: InputSchemaSpec; kind?: 'input' | 'decision'; payload?: unknown }): StepResult<never>;
  /** Khi step chạy lại sau waiting: quyết định đã ghi (hoặc null nếu chưa có). */
  outcome(token: string): HumanOutcome | null;
}
/** Phần ghi do service-review dựng; chạy trong transaction của lõi. 'conflict' → rollback, lỗi `conflict` (R9). */
type ReviewWrite = (db: Db, emit: Emit) => 'ok' | 'conflict';
// kernel/human (lõi) — hàm áp duy nhất cho quyết định / finding của người dùng: một transaction (INV-03, INV-18)
function applyHuman(req: { sessionId: string; write: ReviewWrite;
                           session?: 'waiting_approval' | 'waiting_input' | 'queued' | { failed: StepRunReason } }): void;

// services/review — engine-host nối vào HumanGateway (lõi không import package dịch vụ)
interface ReviewPort {
  newApproval(at: { sessionId: string; stepRunId: string }, req: ApprovalRequest): { approvalId: string; write: ReviewWrite };
  outcome(approvalId: string): HumanOutcome | null;
}
type HumanOutcome =
  | { decision: 'approve' } | { decision: 'override'; reason: string }
  | { decision: 'request_changes'; comment: string } | { decision: 'reject'; comment: string }
  | { decision: 'submit'; values: Record<string, unknown> };

// contracts — command (02 §11)
'approval.decide': { approvalId; decision: 'approve' | 'request_changes' | 'reject' | 'override'; comment?: string }  // comment bắt buộc với request_changes / reject; override ≥ 10 ký tự
'input.submit':    { sessionId; text } | { approvalId; values }                     // Q-F09-2, Owner chốt 2026-12-16
'finding.dismiss': { findingId; reason: string /* ≥ 10 ký tự */ }   'finding.reopen': { findingId }
```

Quyết định đồng thời: `service-review` dựng `UPDATE approvals … WHERE state = 'pending'`, chạy trong transaction của
`applyHuman`; không dòng nào đổi → `conflict`, rollback cả event lẫn chuyển state (R9, AC-09-05). `request_changes` → runner nhảy về `on_changes` với cause `request_changes`, comment vào
`ctx.humanFeedback` của bước đích (Q2-F06-2), đếm `max_attempts` (mặc định 3) trong `loop_counters`, tăng `iteration` (02 §2.3).

## 3. Dữ liệu / migration

- Không migration riêng: bảng `approvals` của migration 003 (T-06-08) theo 02 §10.1, index `approvals(state)`.
- 02 §10.1 không có cột thời điểm tạo / hết hạn: `createdAt` lấy từ ULID của `approvals.id`, `expiresAt` nằm trong
  `payload_json` (quét hết hạn đọc bản ghi `pending`, có `limit`). Không đổi bảng của 02.
- Event dùng tên có sẵn trong danh sách đóng (F13 R1): `approval_requested`, `approval_decided`
  `{kind, decision, comment, actor: 'user'}`, `policy_override`, `finding_dismissed`, `finding_reopened`; hết hạn ghi qua
  `session_state` với `stateReason = approval_expired`.

## 4. Ngân sách LOC (ADR-013 §4, ADR-014)

- **Lõi `kernel`: khoảng 180 dòng** (trước ADR-014 là ≈ 420) — `HumanGateway` + port `ReviewPort` + topic `approvals`
  (≈ 60), hàm áp `applyHuman` một transaction (phần ghi, event, chuyển state, nhả slot, rollback khi `conflict`) (≈ 70),
  áp quyết định khi session chạy lại (≈ 50). Trần lõi 6 000 cố định (ADR-014 §1); tổng dự kiến cuối Phase 2 của mọi plan
  ≈ 5 100 (ADR-014 §3, đã tính F09 ≈ 180).
- **`service-review` (mới): khoảng 240 dòng của F09** — tạo / đọc approval (≈ 60), `approval.decide` / `input.submit` +
  kiểm theo loại (≈ 90), hết hạn (≈ 50), `finding.dismiss` / `reopen` (≈ 40). Cả package ≈ 420 cùng vòng đời finding của
  F06 (≈ 160) và khung / port (≈ 20); trần 600 (ADR-014 §4, đã duyệt); khung package do T-06-44 tạo.
- Ngoài lõi và `service-review`: dựng payload, gọi Jev, trạng thái base (`steps`), kiểm giá trị form (`contracts`), truy
  vấn `approvals.pending` (`service-views`).
- `steps`: `approval` ≈ 180, `input` ≈ 80. `service-views`: ≈ 60. `apps/ui`: thẻ duyệt và form tách component ≤ 250 dòng.

## 5. Test

- Unit lõi (`ReviewPort` giả): `applyHuman` chuyển `waiting → queued`, phần ghi báo `conflict` → rollback cả event và
  state, nhả slot khi `waiting`, áp `request_changes` / `reject` / `submit` khi session chạy lại.
- Unit `service-review`: `conflict` khi quyết định lần hai, comment bắt buộc, lý do override / bỏ qua ≥ 10 ký tự, hết hạn
  (đồng hồ giả) → `failed: approval_expired` resumable từ bước approval, quét sau `recover()`.
- Kịch bản engine (`provider-fake`): AC-09-01 (slot giảm, session trong hàng đợi chạy), AC-09-02 (prompt bước `on_changes`
  chứa comment), AC-09-03 (worktree giữ nguyên), AC-09-05, AC-09-06 (`{{steps.ask.output.scope}}`), AC-09-08 / 09 với
  `decision-fake` (đếm request: không có khi tắt Jev), AC-09-10, AC-09-12 (base tiến 2 commit, xung đột `a.ts`).
- INV-10 (AC-09-04, AC-09-11): `provider-fake` chạy lệnh thử mọi đường (`aidev-cli`, file cờ, biến env), kiểm `approvals` và
  `findings` không đổi; kiểm engine không mở cổng TCP; mở rộng test INV-10 hiện có cho `approval.decide`, `input.submit`,
  `finding.dismiss` / `reopen`.
- UI (Vitest + Testing Library): phím `A` ngoài thẻ không duyệt (AC-09-07), dòng Jev / base, form enum. E2E thẻ duyệt trên
  bản đóng gói thuộc làn 2.
- Không có task `local`.

## 6. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Lõi gần trần 6 000 (≈ 5 100 cuối Phase 2, ADR-014 §3) | Q-F09-1 đã chốt: lõi chỉ giữ cổng + hàm áp (≈ 180); cài đặt ở `service-review`, phần không cần transaction ở `steps` / `contracts` / `service-views` |
| Phần ghi của `service-review` chạy ngoài transaction của lõi | Mọi ghi `approvals` / `findings` đi qua `applyHuman` (kiểu `ReviewWrite`); test lõi kiểm rollback khi phần ghi báo `conflict` hoặc ném lỗi |
| Agent đổi được quyết định qua `when` dùng output bước trước | Validate: `when` của `approval` chỉ `params.*` (R5); `policy` không có `when` |
| Kết quả Jev lái quyết định (INV-15) | `scope_drift` chỉ nằm trong payload hiển thị; test tĩnh F14 AC-14-25 cấm module khác đọc |
| Hai cửa sổ cùng quyết định | Kiểm `pending` trong transaction, test song song (AC-09-05) |
| Hẹn giờ hết hạn mất khi engine tắt | Quét bản ghi `pending` quá hạn lúc `recover()` |

## 7. Câu hỏi mở cho Owner

- **Q-F09-1** — Đã chốt (Owner, 2026-12-15, ADR-014): trần lõi 6 000 cố định **và** phương án (b) — package
  `@aidev/service-review` (mức 2, dùng chung với vòng đời finding của F06) giữ bảng `approvals` (tạo / đọc), kiểm theo loại,
  hết hạn, `finding.dismiss` / `reopen`; lõi chỉ giữ cổng `HumanGateway` + hàm áp `applyHuman` (≈ 180 dòng). Task lõi:
  T-09-02; task `service-review`: T-09-03, T-09-04, T-09-05.
- **Q-F09-2 (đã chốt)** — `input.submit` Phase 1 là `{sessionId, text}` (chat, F04, đã có trong `contracts`); F09 §6 ghi
  `input.submit({approvalId, values})`. **Owner chốt 2026-12-16** theo đề xuất: một command, input là hợp (union) hai dạng
  `.strict()`, giữ nguyên dạng chat; không tách command riêng cho approval. 02 §11 đã ghi theo. T-09-01 không còn chờ câu này.
- **Q-F09-3** *(Owner chốt 2026-12-23: AC-09-13 sang Phase 3, đã thêm dòng "Theo phase" ở spec §7)* — AC-09-13 (và R14) cần đề xuất + commit memory (F15 R37–R39, AC-15-17) mà F15 xếp ở Phase 3. Đề xuất thêm
  dòng "Theo phase" cho F09: AC-09-13 → Phase 3 (change request, Owner duyệt). Trước khi có quyết định, T-09-11 giữ ở bảng
  nhưng bị chặn bởi phụ thuộc F15.

## Phase 3 — giao diện theo issue #447 (draft, chờ Owner duyệt)

Thứ tự, component dùng chung, test và rủi ro: [plan F16, phần Phase 3](../F16-app-shell/plan.md#phase-3--giao-diện-theo-issue-447-draft-chờ-owner-duyệt). Phần riêng của F09:

- **B (T-09-18), AC-09-14 … 17 — kiểu nút Duyệt, dòng lý do (R15), kết quả check trên thẻ (R16).**
  - `approvalConcerns()` (hàm thuần, `components/approval/model.ts`) thay `latestCheckResults`. Kết quả check lấy theo **từng
    bước** `check`: step run mới nhất của mỗi bước từ `session.steps`, rồi kết quả của step run đó từ `session.checks` lọc theo
    `stepRunId`. `checkedSha` khác `headSha` của payload → tính là trượt, không hiện ✓, ghi cả hai commit.
  - Vấn đề gồm: check trượt (kể cả bước `on_fail: continue`), check ở commit cũ, vi phạm policy, finding `critical` / `major`
    ở trạng thái `open` / `reopened`. Jev (R10) và base (R13) không tính (INV-15).
  - `DecideForm` (`ApprovalCard.tsx`): không có vấn đề → Duyệt mang `.sh-btn-primary`; có → nút thường, cạnh các nút là
    `ConcernLine`; mỗi lý do bấm được, mở đúng chỗ bằng `openFromCard` / `CardTarget` đã có. Không thêm hộp xác nhận; phím
    `A` qua `DECISION_KEYS` như cũ.
- Không đổi contracts, engine hay `service-review`: `headSha`, `checkedSha`, trạng thái finding đều đã có.
