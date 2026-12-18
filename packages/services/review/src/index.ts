// @aidev/service-review — review: bảng `approvals` (F09) và vòng đời finding 02 §10.3 (F06).
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 600 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import { ApiFailure, apiError } from '@aidev/contracts';
import { sessionEngine, type KernelRouter } from '@aidev/kernel';
import { decideApproval } from './approvals/decide.ts';
import { registerFindingsQuery } from './findings/query.ts';

export { createReviewPort } from './approvals/port.ts';
export { decideApproval, submitApproval } from './approvals/decide.ts';
export { EXPIRY_RETRY_MS, EXPIRY_SWEEP_LIMIT, startApprovalExpiry, type ApprovalExpiry, type ExpiryOptions, type ExpiryTimers } from './approvals/expiry.ts';
export type { ReviewDeps } from './approvals/row.ts';
export { createFindingsPort, type FindingsDeps } from './findings/port.ts';
export { fingerprint, normalizeMessage } from './findings/fingerprint.ts';
export { FEEDBACK_MAX } from './findings/feedback.ts';
export { sessionFindings, type FindingsPage } from './findings/query.ts';

/**
 * Đăng ký handler của `service-review` lên router IPC (INV-10: không có đường nào khác): query `session.findings`
 * (T-09-15), command `approval.decide` (T-09-03). `input.submit` dạng approval đi qua `ReviewPort.submit` (lõi giữ command).
 */
export function registerReviewHandlers(router: KernelRouter): void {
  registerFindingsQuery(router);
  router.handle('approval.decide', (input) => {
    const engine = sessionEngine(router);
    if (!engine) throw new ApiFailure(apiError('unsupported', 'chưa gắn runtime session', { reason: 'not_configured' }));
    return { session: engine.detail(decideApproval(router.services, input)) };
  });
  // `finding.dismiss` / `reopen` (T-09-05) thêm ở đây.
}
