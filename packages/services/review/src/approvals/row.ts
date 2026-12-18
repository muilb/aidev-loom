// Đọc bản ghi `approvals` (F09, T-09-03) dùng chung cho `ReviewPort` và command quyết định.
import { ApiFailure, apiError, ApprovalPayloadSchema, type ApprovalDecision, type ApprovalKind, type ApprovalPayload, type Db, type DecisionGateway } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

export interface ReviewDeps {
  services: KernelServices;
  /** Ghi `decisions` `source: human` khi trả lời thẻ `decision` (R11, T-14-06 cài); vắng → bỏ qua. */
  decisions?: Pick<DecisionGateway, 'recordHuman'>;
}

export interface ApprovalRow {
  id: string;
  sessionId: string;
  stepRunId: string;
  kind: ApprovalKind;
  state: string;
  payload: ApprovalPayload;
  decision: ApprovalDecision | 'submit' | null;
  comment: string | null;
}

/** Bản ghi approval; payload không khớp schema là lỗi dữ liệu → `internal`. Không có → `not_found`. */
export function readApproval(db: Db, approvalId: string): ApprovalRow {
  const r = db
    .prepare(`SELECT id, session_id AS sessionId, step_run_id AS stepRunId, kind, state, payload_json AS p, decision, comment
                FROM approvals WHERE id = ?`)
    .get<Omit<ApprovalRow, 'payload'> & { p: string }>(approvalId);
  if (!r) throw new ApiFailure(apiError('not_found', `approval ${approvalId} không tồn tại`, { reason: 'approval_not_found' }));
  const parsed = ApprovalPayloadSchema.safeParse(JSON.parse(r.p));
  if (!parsed.success || parsed.data.kind !== r.kind) {
    throw new ApiFailure(apiError('internal', `approval ${approvalId}: payload hỏng`, { reason: 'approval_invalid' }));
  }
  const { p: _p, ...rest } = r;
  return { ...rest, payload: parsed.data };
}
