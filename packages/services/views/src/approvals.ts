// @aidev/service-views (approvals) — hàng "Cần bạn" `approvals.pending` (F09 R7, F16 R13, T-09-07) và thẻ
// `approval.get` (F09 R8, T-09-13). Chỉ đọc bảng `approvals` (ghi bởi `service-review`). 02 §10.1 không có cột tạo /
// hết hạn: `createdAt` giải từ ULID của `approvals.id`, `title` / `expiresAt` nằm trong `payload_json` (plan F09 §3).
import {
  ApiFailure, apiError, APPROVAL_DECISIONS, ApprovalPayloadSchema, ApprovalStateSchema,
  type ApiOutput, type ApiParsedInput, type ApprovalPayload, type ApprovalSummary, type ApprovalView, type Db,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

type Decision = NonNullable<ApprovalView['decision']>['decision'];
const DECISIONS: readonly string[] = [...APPROVAL_DECISIONS, 'submit'];
const isDecision = (v: string | null): v is Decision => v !== null && DECISIONS.includes(v);

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Thời điểm tạo (ms epoch) = 48 bit đầu của ULID (10 ký tự đầu, Crockford base32). */
export function ulidTime(id: string): number {
  let t = 0;
  for (const ch of id.slice(0, 10)) t = t * 32 + ULID_ALPHABET.indexOf(ch);
  return t;
}

/** Cột chung của truy vấn tóm tắt: bí danh `a` = `approvals`, `s` = `sessions`. */
export const SUMMARY_COLUMNS = `a.id, a.session_id AS sessionId, a.kind, a.payload_json AS payloadJson, s.seq, s.title AS sessionTitle,
  s.project_id AS projectId`;

export interface SummaryRow {
  id: string;
  sessionId: string;
  kind: string;
  payloadJson: string;
  seq: number;
  sessionTitle: string;
  projectId: string | null;
}

/** Payload đã lưu; sai schema hoặc lệch `kind` của dòng là lỗi dữ liệu → `internal` (giống `readApproval` của `service-review`). */
export function payloadOf(r: Pick<SummaryRow, 'id' | 'kind' | 'payloadJson'>): ApprovalPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(r.payloadJson);
  } catch {
    raw = undefined;
  }
  const parsed = ApprovalPayloadSchema.safeParse(raw);
  if (!parsed.success || parsed.data.kind !== r.kind) {
    throw new ApiFailure(apiError('internal', `approval ${r.id}: payload hỏng`, { reason: 'approval_invalid' }));
  }
  return parsed.data;
}

/** Tóm tắt một approval. Tiêu đề session rỗng → `#seq` (contracts bắt `sessionTitle` ≥ 1 ký tự). */
export function summaryOf(r: SummaryRow, payload: ApprovalPayload): ApprovalSummary {
  return {
    id: r.id,
    sessionId: r.sessionId,
    sessionTitle: r.sessionTitle.trim() === '' ? `#${r.seq}` : r.sessionTitle.slice(0, 200),
    projectId: r.projectId,
    kind: payload.kind,
    title: payload.title,
    createdAt: ulidTime(r.id),
    expiresAt: payload.expiresAt,
  };
}

function parseCursor(cursor: string): string {
  if (!ULID_RE.test(cursor)) {
    throw new ApiFailure(apiError('invalid_input', 'Cursor không hợp lệ', { reason: 'cursor', fieldErrors: { cursor: 'invalid' } }));
  }
  return cursor;
}

/**
 * `approvals.pending`: bản ghi `state = pending`, **cũ nhất trước** (F16 R13: `Ctrl+Shift+N` mở mục đầu). ULID tăng theo
 * thời điểm tạo nên `ORDER BY a.id` = theo `createdAt` rồi `id`; cursor = `id` cuối trang. ≤ `limit` (≤ 100) dòng (INV-11).
 */
export function approvalsPending(db: Db, input: ApiParsedInput<'approvals.pending'>): ApiOutput<'approvals.pending'> {
  const after = input.cursor === undefined ? '' : ' AND a.id > ?';
  const params: (string | number)[] = input.cursor === undefined ? [] : [parseCursor(input.cursor)];
  const rows = db
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM approvals a JOIN sessions s ON s.id = a.session_id
      WHERE a.state = 'pending'${after} ORDER BY a.id ASC LIMIT ?`)
    .all<SummaryRow>(...params, input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => summaryOf(r, payloadOf(r))),
    nextCursor: rows.length > input.limit && last ? last.id : null,
  };
}

interface ViewRow extends SummaryRow {
  stepRunId: string;
  state: string;
  decision: string | null;
  comment: string | null;
  decidedAt: number | null;
}

const corrupt = (id: string, what: string): never => {
  throw new ApiFailure(apiError('internal', `approval ${id}: ${what} hỏng`, { reason: 'approval_invalid' }));
};

/**
 * `approval.get` (F09 R8, T-09-13): một approval đủ để vẽ thẻ — tóm tắt như `approvals.pending`, payload, trạng thái,
 * quyết định (`decision` / `comment` / `decided_at`) khi và chỉ khi `decided`. Không có → `not_found`. Chỉ đọc (INV-15).
 * `comment` trả nguyên cột: với `submit`, `service-review` (#302) lưu giá trị form dạng JSON ở đây.
 */
export function approvalGet(db: Db, approvalId: string): ApiOutput<'approval.get'> {
  const r = db
    .prepare(`SELECT ${SUMMARY_COLUMNS}, a.step_run_id AS stepRunId, a.state, a.decision, a.comment, a.decided_at AS decidedAt
      FROM approvals a JOIN sessions s ON s.id = a.session_id WHERE a.id = ?`)
    .get<ViewRow>(approvalId);
  if (!r) throw new ApiFailure(apiError('not_found', `approval ${approvalId} không tồn tại`, { reason: 'approval_not_found' }));
  const payload = payloadOf(r);
  const state = ApprovalStateSchema.safeParse(r.state);
  if (!state.success) return corrupt(r.id, 'state');
  let decision: ApprovalView['decision'] = null;
  if (state.data === 'decided') {
    if (!isDecision(r.decision) || r.decidedAt === null) return corrupt(r.id, 'decision');
    decision = { decision: r.decision, comment: r.comment, decidedAt: r.decidedAt };
  }
  return { approval: summaryOf(r, payload), stepRunId: r.stepRunId, state: state.data, payload, decision };
}

/** Đăng ký query approval của read model: chỉ cần DB. */
export function registerApprovalViewHandlers(router: KernelRouter): void {
  const services: KernelServices = router.services;
  router.handle('approvals.pending', (input) => approvalsPending(services.db, input));
  router.handle('approval.get', ({ approvalId }) => approvalGet(services.db, approvalId));
}
