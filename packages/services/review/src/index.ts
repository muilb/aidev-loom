// @aidev/service-review — review: bảng `approvals` (F09) và vòng đời finding 02 §10.3 (F06).
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 600 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';
import { registerFindingsQuery } from './findings/query.ts';

export { createFindingsPort, type FindingsDeps } from './findings/port.ts';
export { fingerprint, normalizeMessage } from './findings/fingerprint.ts';
export { FEEDBACK_MAX } from './findings/feedback.ts';
export { sessionFindings, type FindingsPage } from './findings/query.ts';

/** Đăng ký handler của `service-review` lên router: query `session.findings` (T-09-15). */
export function registerReviewHandlers(router: KernelRouter): void {
  registerFindingsQuery(router);
  // Approval và `finding.dismiss` / `reopen` (command người tham gia, chỉ router IPC — INV-10) do task F09 thêm.
}
