// `finding.dismiss` / `finding.reopen` (F09 R12, 02 §10.3, T-09-05): chỉ command UI qua router IPC (INV-10). Đổi state
// finding + event `actor=user` qua `applyHuman` một transaction, không đổi state session (`session` vắng): có hiệu lực ở
// mọi state session (`failed: stuck` resume được ngay). `dismissed` không vào feedback (INV-18, `readFeedback`).
import { ApiFailure, apiError, type FindingDismissedPayload, type FindingReopenedPayload } from '@aidev/contracts';
import { applyHuman, eventText, type KernelServices } from '@aidev/kernel';

/** `reason` có → bỏ qua (≥ 10 ký tự, schema kiểm); null → mở lại. Sai state → `conflict`; không có → `not_found`. */
export function setFindingDismissed(services: KernelServices, findingId: string, reason: string | null): void {
  const f = services.db.prepare('SELECT session_id AS sessionId FROM findings WHERE id = ?').get<{ sessionId: string }>(findingId);
  if (!f) throw new ApiFailure(apiError('not_found', `finding ${findingId} không tồn tại`, { reason: 'finding_not_found' }));
  const { sessionId } = f;
  try {
    applyHuman(services, { sessionId, write: (db, emit) => {
      const now = services.now();
      const r = reason === null
        ? db.prepare(`UPDATE findings SET state = 'reopened', resolution_note = NULL, updated_at = ? WHERE id = ? AND state = 'dismissed'`).run(now, findingId)
        : db.prepare(`UPDATE findings SET state = 'dismissed', resolution_note = ?, updated_at = ?
                       WHERE id = ? AND state IN ('open', 'reopened', 'marked_resolved')`).run(reason, now, findingId);
      if (r.changes === 0) return 'conflict';
      const reopened: FindingReopenedPayload = { findingId };
      const dismissed: FindingDismissedPayload | null = reason === null ? null : { findingId, reason: eventText(reason) }; // bản đủ ở `resolution_note`
      emit(dismissed ? { type: 'finding_dismissed', actor: 'user', sessionId, payload: { ...dismissed } }
        : { type: 'finding_reopened', actor: 'user', sessionId, payload: { ...reopened } });
      return 'ok';
    } });
  } catch (err) {
    if (!(err instanceof ApiFailure && err.error.code === 'conflict')) throw err;
    throw new ApiFailure(apiError('conflict', `finding ${findingId} không ở trạng thái ${reason === null ? 'mở lại' : 'bỏ qua'} được`, { reason: 'state' }));
  }
}
