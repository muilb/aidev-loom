// Cài `ReviewPort` của lõi (F09, T-09-03; ADR-014 §2): tạo / đọc bản ghi `approvals`. `engine-host` nối vào
// `KernelRuntime.review`. Mọi phần ghi là `ReviewWrite` chạy trong transaction của lõi (INV-03); bảng `approvals` của
// 02 §10.1 không có cột hết hạn / tạo: `expiresAt` nằm trong payload, thời điểm tạo lấy từ ULID (plan F09 §3).
import { ApprovalPayloadSchema, CHAT_WORKFLOW_ID, type ApprovalPayload, type ApprovalRequestedPayload, type HumanOutcome, redactSecrets } from '@aidev/contracts';
import { eventText, newId, type HumanRequest, type ReviewPort, type ReviewWrite } from '@aidev/kernel';
import { submitApproval } from './decide.ts';
import type { ApprovalRow, ReviewDeps } from './row.ts';

const TITLE_MAX = 200;

/** Payload lưu của yêu cầu từ bước: trường của bước + `kind` / `title` / `expiresAt` do dịch vụ đặt; sai schema → ném. */
function buildPayload(req: HumanRequest, now: number): ApprovalPayload {
  const extra = typeof req.payload === 'object' && req.payload !== null ? (req.payload as Record<string, unknown>) : {};
  if (req.type === 'approval') {
    const expiresAt = req.expiresInMs === undefined ? null : now + req.expiresInMs;
    const review = req.kind === 'plan' || req.kind === 'changes' ? { onChanges: req.onChanges ?? null } : {};
    return ApprovalPayloadSchema.parse({ ...extra, ...review, kind: req.kind, title: req.title, expiresAt });
  }
  const title = redactSecrets(req.question).slice(0, TITLE_MAX); // che trước khi cắt, để không còn nửa khoá
  const form = (req.kind ?? 'input') === 'input' ? { schema: req.schema } : {};
  return ApprovalPayloadSchema.parse({ title, ...extra, ...form, question: req.question, kind: req.kind ?? 'input', expiresAt: null });
}

function newApprovalWrite(now: () => number, at: { sessionId: string; stepRunId: string }, req: HumanRequest) {
  const approvalId = newId(now());
  const payload = buildPayload(req, now());
  const write: ReviewWrite = (db, emit) => {
    const ctx = db
      .prepare(`SELECT sr.step_id AS stepId, json_extract(w.workflow_json, '$.workflow.id') AS workflowId FROM step_runs sr
                  JOIN sessions s ON s.id = sr.session_id JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot
                 WHERE sr.id = ? AND sr.session_id = ?`)
      .get<{ stepId: string; workflowId: string }>(at.stepRunId, at.sessionId);
    if (!ctx) throw new Error(`service-review: step run ${at.stepRunId} không thuộc session ${at.sessionId}`);
    db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, ?, 'pending', ?)`)
      .run(approvalId, at.sessionId, at.stepRunId, payload.kind, JSON.stringify(payload));
    // R1: thông báo OS mặc định bật cho approval / input của workflow, tắt cho chat (F04 R2b).
    const event: ApprovalRequestedPayload = {
      approvalId, kind: payload.kind, stepId: ctx.stepId, title: eventText(payload.title), expiresAt: payload.expiresAt, notify: ctx.workflowId !== CHAT_WORKFLOW_ID,
    };
    emit({ type: 'approval_requested', actor: 'system', sessionId: at.sessionId, payload: { ...event } });
    return 'ok';
  };
  return { approvalId, write };
}

/** Quyết định đã ghi → `HumanOutcome` cho lõi. `submit`: giá trị (đã kiểm) lưu ở cột `comment` dạng JSON. */
function outcomeOf(row: Pick<ApprovalRow, 'state' | 'decision' | 'comment'>): HumanOutcome | null {
  if (row.state !== 'decided' || row.decision === null) return null;
  const comment = row.comment ?? '';
  switch (row.decision) {
    case 'approve':
      return { decision: 'approve' };
    case 'override':
      return { decision: 'override', reason: comment };
    case 'request_changes':
    case 'reject':
      return { decision: row.decision, comment };
    case 'submit':
      return { decision: 'submit', values: JSON.parse(comment) as Record<string, unknown> };
  }
}

// Session không chạy tiếp được nữa (02 §2.2); `failed` resumable / `paused` giữ nguyên. Tham số null = mọi session.
const CLOSE_ENDED = `UPDATE approvals SET state = 'cancelled' WHERE state = 'pending' AND session_id IN (SELECT id FROM sessions
  WHERE id = COALESCE(?, id) AND (state IN ('cancelled', 'succeeded') OR (state = 'failed' AND resumable = 0)))`;

export function createReviewPort(d: ReviewDeps): ReviewPort {
  const db = d.services.db;
  return {
    newApproval: (at, req) => newApprovalWrite(() => d.services.now(), at, req),
    outcome: (approvalId) => {
      const r = db.prepare('SELECT state, decision, comment FROM approvals WHERE id = ?')
        .get<Pick<ApprovalRow, 'state' | 'decision' | 'comment'>>(approvalId);
      return r ? outcomeOf(r) : null;
    },
    pending: () => db.prepare(`SELECT COUNT(*) AS n FROM approvals WHERE state = 'pending'`).get<{ n: number }>()?.n ?? 0,
    closeEnded: (sessionId) => (w) => (w.prepare(CLOSE_ENDED).run(sessionId), 'ok'),
    submit: (input) => submitApproval(d, input),
  };
}
