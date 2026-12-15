# F09 — Người tham gia: `approval` và `input`: plan Phase 2

> Trạng thái: draft — chờ Owner duyệt (plan chạm kernel / contracts, 03 §3 bước 3).

F09 thuộc trọn Phase 2 (spec không có dòng "Theo phase"): R1–R14 và AC-09-01 … AC-09-13
([spec §7](spec.md#7-tiêu-chí-chấp-nhận)); riêng AC-09-13 / R14 phụ thuộc phần ghi memory của F15 vốn ở Phase 3 (Q-F09-3).
Luồng **D** (kế hoạch Phase 2 §6): step `approval`, `input`, phần approval của lõi, phía engine của hàng "Cần bạn". UI màn
Cần bạn, badge, phím `Ctrl+Shift+N` là F16 (T-16-20, T-16-23); lọc "Cần tôi" là F01 R7. Thẻ duyệt và form `input` (component dùng
chung cho F03 và màn Cần bạn) đặt trong F09, luồng U1 (trên engine giả). INV giao cho F09: INV-10; liên quan INV-05,
INV-15, INV-18.

## 1. Module chạm tới

| Module | Việc | Mức dự kiến |
|---|---|---|
| `contracts` (N-b) | `with` của `approval` (`title`, `show: [plan, diff, checks, memory]`, `on_changes?`, `expires_in?`) và `input` (`question`, `schema`); `when` của bước `approval` chỉ tham chiếu `params.*` (R5); schema form + `validateInputValues` thuần; payload theo loại approval (`plan`, `changes`, `policy_override`, `input`, `decision`, `memory_proposal`); command `approval.decide`, `input.submit` (dạng approval, Q-F09-2), `finding.dismiss` (lý do ≥ 10), `finding.reopen`; `approvals.pending` đủ trường; payload event `approval_requested`, `approval_decided`, `policy_override`, `finding_dismissed`, `finding_reopened` | 2 |
| `kernel/human/` (lõi) | `HumanGateway`: `requestApproval` / `requestInput` (bản ghi `approvals(pending)` + event + session `waiting(approval\|input)` cùng transaction, nhả slot — INV-05); `approval.decide`, `input.submit` (approval), `finding.dismiss` / `reopen` (chỉ đăng ký ở router IPC — INV-10); áp quyết định vào step run đang chờ khi session chạy lại (passed / `goto on_changes` cause `request_changes` / `failed`); hết hạn (hẹn giờ + quét lúc `recover()`); đẩy topic `approvals` | 2 |
| `steps/approval`, `steps/input` | dựng payload theo `show`, chỗ gọi tuỳ chọn `scope_drift` khi có `diff` (R10, chỉ hiển thị — INV-15); chưa có Decider thì bỏ qua, nên luồng D không chờ sóng 2b, lấy trạng thái base qua `ctx.git.baseStatus` (R13, F10 R5b), `expires_in`; `input`: form từ `schema`; output sau khi trả lời | 1 |
| `services/views` | query `approvals.pending({cursor})`: cũ nhất trước (F16 R13), tên session, thời điểm tạo, hết hạn (R7) | 1 |
| `apps/ui` (component chung) | thẻ duyệt (§5 của spec): khối plan / diff / checks / memory, dòng Jev, dòng base, bảng vi phạm policy, nhận xét, Duyệt / Yêu cầu sửa / Từ chối / Override, phím `A` / `C` / `R` chỉ khi thẻ đang focus; form `input`; thẻ quyết định lên người (R11); hộp Bỏ qua / Mở lại finding (R12); namespace i18n `f09` | 1 |

Phụ thuộc: runner `when` / `goto` / `loop_counters` (T-06-11), vòng đời finding (T-06-12), migration 003 bảng `approvals`
(T-06-08); Decider + điểm `approval.scope_drift` (T-14-10, nối vào chỗ gọi tuỳ chọn của T-09-06 ở sóng 2b, kèm test AC-09-09); bước `decide` với
`on_uncertain: human` tạo approval loại `decision` và ghi `decisions` `source: human` khi trả lời
(T-14-06, T-14-08); thông báo OS ở main process từ event
`approval_requested` (T-16-20, T-16-23). Approval `policy_override` do bước `policy` của F08 tạo (T-08-08).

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
type HumanOutcome =
  | { decision: 'approve' } | { decision: 'override'; reason: string }
  | { decision: 'request_changes'; comment: string } | { decision: 'reject'; comment: string }
  | { decision: 'submit'; values: Record<string, unknown> };

// contracts — command (02 §11)
'approval.decide': { approvalId; decision: 'approve' | 'request_changes' | 'reject' | 'override'; comment?: string }  // comment bắt buộc với request_changes / reject; override ≥ 10 ký tự
'input.submit':    { sessionId; text } | { approvalId; values }                     // Q-F09-2
'finding.dismiss': { findingId; reason: string /* ≥ 10 ký tự */ }   'finding.reopen': { findingId }
```

Quyết định đồng thời: kernel kiểm `approvals.state = 'pending'` trong cùng transaction với `UPDATE`; bản ghi đã quyết định →
`conflict` (R9, AC-09-05). `request_changes` → runner nhảy về `on_changes` với cause `request_changes`, comment vào
`ctx.feedback` của bước đích, đếm `max_attempts` (mặc định 3) trong `loop_counters`, tăng `iteration` (02 §2.3).

## 3. Dữ liệu / migration

- Không migration riêng: bảng `approvals` của migration 003 (T-06-08) theo 02 §10.1, index `approvals(state)`.
- 02 §10.1 không có cột thời điểm tạo / hết hạn: `createdAt` lấy từ ULID của `approvals.id`, `expiresAt` nằm trong
  `payload_json` (quét hết hạn đọc bản ghi `pending`, có `limit`). Không đổi bảng của 02.
- Event dùng tên có sẵn trong danh sách đóng (F13 R1): `approval_requested`, `approval_decided`
  `{kind, decision, comment, actor: 'user'}`, `policy_override`, `finding_dismissed`, `finding_reopened`; hết hạn ghi qua
  `session_state` với `stateReason = approval_expired`.

## 4. Ngân sách LOC

- **Lõi `kernel`: khoảng 420 dòng** — `HumanGateway` + bản ghi approval (≈ 90), `approval.decide` / `input.submit` + kiểm
  theo loại + transaction (≈ 160), áp quyết định khi session chạy lại (≈ 60), hết hạn (≈ 50), `finding.dismiss` / `reopen`
  (≈ 50, dùng hàm vòng đời của T-06-12), topic `approvals` (≈ 10). Đã dời ra ngoài lõi: dựng payload, gọi Jev, trạng thái
  base (vào `steps`), kiểm giá trị form (`contracts`), truy vấn `approvals.pending` (`service-views`).
- **Tổng dự kiến vào lõi của ba plan luồng B / C / D: khoảng 740 dòng** (F08 ≈ 90, F09 ≈ 420, F10 ≈ 230), chưa tính
  runner Phase 2 (F06) và Decider (F14). Chỗ trống theo ADR-013 §4 khoảng 550 dòng → cần quyết định ở bước plan (Q-F09-1).
- `steps`: `approval` ≈ 180, `input` ≈ 80. `service-views`: ≈ 60. `apps/ui`: thẻ duyệt và form tách component ≤ 250 dòng.

## 5. Test

- Unit lõi: chuyển `waiting → queued` khi quyết định, `conflict` khi quyết định lần hai, comment bắt buộc, lý do
  override / bỏ qua ≥ 10 ký tự, hết hạn (đồng hồ giả) → `failed: approval_expired` resumable từ bước approval, quét khi
  `recover()`.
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
| Lõi vượt trần 4 000 | Q-F09-1; phần không cần transaction với state đã dời ra `steps` / `contracts` / `service-views` |
| Agent đổi được quyết định qua `when` dùng output bước trước | Validate: `when` của `approval` chỉ `params.*` (R5); `policy` không có `when` |
| Kết quả Jev lái quyết định (INV-15) | `scope_drift` chỉ nằm trong payload hiển thị; test tĩnh F14 AC-14-25 cấm module khác đọc |
| Hai cửa sổ cùng quyết định | Kiểm `pending` trong transaction, test song song (AC-09-05) |
| Hẹn giờ hết hạn mất khi engine tắt | Quét bản ghi `pending` quá hạn lúc `recover()` |

## 7. Câu hỏi mở cho Owner

- **Q-F09-1** — Ngân sách lõi: ba plan F08 / F09 / F10 dự kiến thêm khoảng 740 dòng vào lõi (F09 ≈ 420), vượt chỗ trống
  ≈ 550 của ADR-013 §4 trước cả runner F06 và Decider F14. Phương án: (a) ADR nâng trần lõi; (b) package dịch vụ mới
  (ví dụ `@aidev/service-human`, cần trần theo ADR-013 §4 — ADR mới) giữ bảng `approvals`, kiểm theo loại, hết hạn,
  `finding.dismiss` / `reopen`; lõi chỉ giữ cổng `HumanGateway` + một hàm áp quyết định (ghi state + event + phần ghi do dịch
  vụ đưa vào trong **một** transaction, INV-03), còn khoảng 180 dòng; (c) giữ approval trong lõi như kế hoạch §5 và cắt chỗ
  khác. Plan này viết theo (c); các task lõi (T-09-02 … T-09-05) chờ câu trả lời.
- **Q-F09-2** — `input.submit` Phase 1 là `{sessionId, text}` (chat, F04, đã có trong `contracts`); F09 §6 và 02 §11 ghi
  `input.submit({approvalId, values})`. Đề xuất: hợp (union) hai dạng `.strict()`, giữ nguyên dạng chat. Hay tách command
  riêng cho approval?
- **Q-F09-3** — AC-09-13 (và R14) cần đề xuất + commit memory (F15 R37–R39, AC-15-17) mà F15 xếp ở Phase 3. Đề xuất thêm
  dòng "Theo phase" cho F09: AC-09-13 → Phase 3 (change request, Owner duyệt). Trước khi có quyết định, T-09-11 giữ ở bảng
  nhưng bị chặn bởi phụ thuộc F15.
