// @aidev/service-findings — vòng đời finding 02 §10.3 (F06, F09 R12), feedback cho bước đích và query `session.findings`.
// Tách từ `service-review` (ADR-027): trần 800 dòng, mức rủi ro 2.
import type { KernelRouter } from '@aidev/kernel';
import { setFindingDismissed } from './dismiss.ts';
import { registerFindingsQuery } from './query.ts';
import { registerReviewsQuery } from './reviews.ts';

export { createFindingsPort, type FindingsDeps } from './port.ts';
export { fingerprint, normalizeMessage } from './fingerprint.ts';
export type { ReportedFinding } from './lifecycle.ts';
export { FAIL_WITHOUT_REASON, mergeReviews, openReviewFindings } from './merge.ts';
export { FEEDBACK_MAX } from './feedback.ts';
export { sessionFindings, type FindingsPage } from './query.ts';
export { sessionReviews } from './reviews.ts';

/** Đăng ký query `session.findings` (T-09-15), `session.reviews` (T-07-12) và command `finding.dismiss` / `finding.reopen` (T-09-05) lên router IPC (INV-10). */
export function registerFindingsHandlers(router: KernelRouter): void {
  registerFindingsQuery(router);
  registerReviewsQuery(router);
  router.handle('finding.dismiss', (input) => {
    setFindingDismissed(router.services, input.findingId, input.reason);
    return { ok: true as const };
  });
  router.handle('finding.reopen', (input) => {
    setFindingDismissed(router.services, input.findingId, null);
    return { ok: true as const };
  });
}
