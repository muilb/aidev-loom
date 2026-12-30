// @aidev/service-review — người duyệt: bảng `approvals`, quyết định và hết hạn (F09).
// Khung do T-06-44 tạo (ADR-014 §2, §4: mức rủi ro 2); vòng đời finding ở `service-findings` (ADR-027, trần còn 400 dòng). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import { ApiFailure, apiError } from '@aidev/contracts';
import { sessionEngine, type KernelRouter } from '@aidev/kernel';
import { decideApproval } from './approvals/decide.ts';

export { createReviewPort } from './approvals/port.ts';
export { decideApproval, submitApproval } from './approvals/decide.ts';
export { EXPIRY_RETRY_MS, EXPIRY_SWEEP_LIMIT, startApprovalExpiry, type ApprovalExpiry, type ExpiryOptions, type ExpiryTimers } from './approvals/expiry.ts';
export type { ReviewDeps } from './approvals/row.ts';

/** Đăng ký `approval.decide` (T-09-03) lên router IPC (INV-10: không có đường nào khác). `input.submit` dạng approval đi qua `ReviewPort.submit` (lõi giữ command). */
export function registerReviewHandlers(router: KernelRouter): void {
  router.handle('approval.decide', (input) => {
    const engine = sessionEngine(router);
    if (!engine) throw new ApiFailure(apiError('unsupported', 'chưa gắn runtime session', { reason: 'not_configured' }));
    return { session: engine.detail(decideApproval(router.services, input)) };
  });
}
