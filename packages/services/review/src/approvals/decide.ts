// `approval.decide` và `input.submit({approvalId, values})` (F09 R2, R3, R8, R9, R11; F08 R10): kiểm theo loại approval,
// rồi ghi qua `applyHuman` của lõi — `UPDATE … WHERE state = 'pending'` + event `approval_decided` `actor=user` + session
// `waiting → queued` trong MỘT transaction (INV-03). Không dòng nào đổi → `conflict` (R9, AC-09-05). Lõi áp quyết định
// vào bước khi session chạy lại (T-09-02). Chỉ tới từ command UI qua router IPC (INV-10).
import {
  ApiFailure, apiError, decisionInputSpec, DECISION_INPUT_FIELD, validateInputValues, type ApiParsedInput,
  type ApprovalDecidedPayload, type ApprovalDecision, type ApprovalKind, type Db, type PolicyOverridePayload,
} from '@aidev/contracts';
import { applyHuman, type Emit, eventText, type KernelServices, type ReviewWrite } from '@aidev/kernel';
import { readApproval, type ApprovalRow, type ReviewDeps } from './row.ts';

/** Quyết định `approval.decide` nhận theo loại; `input` / `decision` trả lời bằng `input.submit` (R3, R11). */
const DECISIONS_BY_KIND: Record<ApprovalKind, readonly ApprovalDecision[]> = {
  plan: ['approve', 'request_changes', 'reject'],
  changes: ['approve', 'request_changes', 'reject'],
  policy_override: ['override', 'reject'],
  memory_proposal: ['approve', 'reject'],
  input: [],
  decision: [],
};

function invalid(message: string, reason: string, fieldErrors?: Record<string, string>): never {
  throw new ApiFailure(apiError('invalid_input', message, { reason, ...(fieldErrors ? { fieldErrors } : {}) }));
}

/** Đánh dấu approval `decided` nếu còn `pending` (R9) và ghi event `approval_decided`. */
function markDecided(db: Db, emit: Emit, row: ApprovalRow, decision: ApprovalDecidedPayload['decision'], stored: string | null, now: number): boolean {
  const r = db
    .prepare(`UPDATE approvals SET state = 'decided', decision = ?, comment = ?, decided_at = ? WHERE id = ? AND state = 'pending'`)
    .run(decision, stored, now, row.id);
  if (r.changes === 0) return false;
  // Event giữ phần đầu của lời dài (F13 R2); bản đủ ở `approvals.comment`.
  const comment = decision === 'submit' || stored === null ? null : eventText(stored);
  const event: ApprovalDecidedPayload = { approvalId: row.id, kind: row.kind, decision, comment, actor: 'user' };
  emit({ type: 'approval_decided', actor: 'user', sessionId: row.sessionId, payload: { ...event } });
  return true;
}

/** `approval.decide`: trả id session (handler dựng `SessionDetail`). */
export function decideApproval(services: KernelServices, input: ApiParsedInput<'approval.decide'>): string {
  const row = readApproval(services.db, input.approvalId);
  if (!DECISIONS_BY_KIND[row.kind].includes(input.decision)) {
    invalid(`approval loại ${row.kind} không nhận quyết định ${input.decision}`, 'decision_not_allowed', { decision: 'not_allowed_for_kind' });
  }
  // Schema đã buộc comment với request_changes / reject và lý do override ≥ 10 ký tự (R2, F08 R10).
  const comment = input.comment ? input.comment : null;
  const write: ReviewWrite = (db, emit) => {
    if (!markDecided(db, emit, row, input.decision, comment, services.now())) return 'conflict';
    if (input.decision === 'override' && row.payload.kind === 'policy_override') {
      const event: PolicyOverridePayload = {
        approvalId: row.id, checkedSha: row.payload.checkedSha, reason: eventText(comment ?? ''), violations: row.payload.violations.length,
      };
      emit({ type: 'policy_override', actor: 'user', sessionId: row.sessionId, payload: { ...event } });
    }
    return 'ok';
  };
  applyHuman(services, { sessionId: row.sessionId, write, session: 'queued' });
  return row.sessionId;
}

/** `input.submit` dạng approval (Q-F09-2): giá trị kiểm bằng `validateInputValues`; loại `decision` ghi `decisions` `source: human`. */
export function submitApproval(d: ReviewDeps, input: { approvalId: string; values: Readonly<Record<string, unknown>> }): string {
  const { services } = d;
  const row = readApproval(services.db, input.approvalId);
  const payload = row.payload;
  if (payload.kind !== 'input' && payload.kind !== 'decision') {
    invalid(`approval loại ${row.kind} trả lời bằng approval.decide`, 'not_input_approval', { approvalId: 'not_input_approval' });
  }
  const spec = payload.kind === 'input' ? payload.schema : decisionInputSpec(payload);
  const check = validateInputValues(spec, input.values);
  if (!check.ok) {
    invalid('giá trị form không hợp lệ', 'input_values', Object.fromEntries(check.errors.map((e) => [`values.${e.field}`, e.code])));
  }
  const write: ReviewWrite = (db, emit) => {
    if (!markDecided(db, emit, row, 'submit', JSON.stringify(check.values), services.now())) return 'conflict';
    // R11: nơi duy nhất ghi `decisions` `source: human`, cùng transaction (INV-16); chưa nối Decider → bỏ qua.
    if (payload.kind === 'decision') d.decisions?.recordHuman(payload.decisionId, String(check.values[DECISION_INPUT_FIELD]));
    return 'ok';
  };
  applyHuman(services, { sessionId: row.sessionId, write, session: 'queued' });
  return row.sessionId;
}
