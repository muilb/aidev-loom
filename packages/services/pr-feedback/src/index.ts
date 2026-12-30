// @aidev/service-pr-feedback — góp ý trên PR GitHub do máy này tạo (F10 R8b, R11–R16; ADR-030). Nơi duy nhất ghi `pr_watch` và
// `pr_feedback_given`. Không gọi mạng, không gọi git: phần đọc GitHub và phần hỏi git đi qua cổng do `engine-host` nối.
import type { KernelRouter } from '@aidev/kernel';
import type { PrStore } from './store.ts';
import { createPrViews, type PrTargetPort } from './view.ts';

export const PACKAGE_NAME = '@aidev/service-pr-feedback';
export { createPrStore, SNAPSHOT_MAX, type PrGiven, type PrRef, type PrStore, type PrWatch } from './store.ts';
export { createPrViews, type PrTargetPort, type PrViews } from './view.ts';

export interface PrFeedbackDeps {
  store: PrStore;
  /** Nơi phần sửa sẽ được đẩy lên nếu giao bây giờ (R8b). */
  target: PrTargetPort;
}

/** Nối hai query. Đọc lại, lịch đọc và giao sửa nối ở T-10-37, T-10-39. */
export function registerPrFeedbackHandlers(router: KernelRouter, deps: PrFeedbackDeps): void {
  const views = createPrViews(router.services.db, deps);
  router.handle('pr.feedback', ({ sessionId }) => views.feedback(sessionId));
  router.handle('pr.feedbackSummary', ({ projectId }) => ({ items: views.summary(projectId) }));
}
