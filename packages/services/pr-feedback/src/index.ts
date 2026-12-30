// @aidev/service-pr-feedback — góp ý trên PR GitHub do máy này tạo (F10 R8b, R11–R16; ADR-030). Nơi duy nhất ghi `pr_watch` và
// `pr_feedback_given`. Không gọi mạng, không gọi git: phần đọc GitHub và phần hỏi git đi qua cổng do `engine-host` nối.
import { ApiFailure, apiError } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createPrSchedule, PR_POLL, type ReadPrPort } from './schedule.ts';
import { createPrStart, type PrFixPort } from './start.ts';
import { createPrStore, type PrRef } from './store.ts';
import { fixSummary } from './summary.ts';
import { createPrViews, type PrTargetPort } from './view.ts';

export const PACKAGE_NAME = '@aidev/service-pr-feedback';
export { createPrSchedule, PR_POLL, type PrRate, type PrRead, type PrSchedule, type ReadPrPort } from './schedule.ts';
export { createPrStore, SNAPSHOT_MAX, type PrGiven, type PrRef, type PrSnapshot, type PrStore, type PrWatch } from './store.ts';
export type { PrFixInput, PrFixPort } from './start.ts';
export { createPrTarget, type PrTargetDeps } from './target.ts';
export { createPrViews, type PrTargetPort, type PrViews } from './view.ts';

export interface PrFeedbackDeps {
  read: ReadPrPort;
  /** Nơi phần sửa sẽ được đẩy lên nếu giao bây giờ (R8b). */
  target: PrTargetPort;
  /** Tạo session sửa; vắng → `pr.feedback.start` trả `unsupported`. */
  fork?: PrFixPort | undefined;
  /** Hẹn lặp, trả hàm dừng; vắng → không đọc nền. */
  every?: ((fn: () => void, ms: number) => () => void) | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

/** Trả hàm dừng; gọi khi tắt engine.  */
export function registerPrFeedbackHandlers(router: KernelRouter, { read, target, fork, every, onError = () => {} }: PrFeedbackDeps): { stop(): void } {
  const { services } = router;
  const store = createPrStore(services);
  const views = createPrViews(services.db, { store, target });
  const changed = ({ prUrl, projectId, sessionId }: PrRef): void => router.publish('pr', [{ type: 'pr_feedback', prUrl, projectId, sessionId }]);
  const schedule = createPrSchedule(services, { store, views, read, onRead: changed, onError });

  router.handle('pr.feedback', ({ sessionId }) => views.feedback(sessionId));
  router.handle('pr.feedbackSummary', ({ projectId }) => ({ items: views.summary(projectId) }));
  router.handle('pr.feedback.refresh', async ({ sessionId }) => {
    const pr = views.prOf(sessionId);
    if (pr) await schedule.refresh(pr);
    const view = await views.feedback(sessionId);
    if (!view) throw new ApiFailure(apiError('not_found', 'Session này không có PR do máy này tạo', { reason: 'no_pr' }));
    return view;
  });

  router.handle('pr.fixSummary', ({ sessionId }) => fixSummary(router.services.db, store, sessionId));
  if (fork) {
    const start = createPrStart({ store, views, target, refresh: schedule.refresh, fork });
    router.handle('pr.feedback.start', async (input) => ({ session: await start(input) }));
  }

  // Session đang sửa đổi trạng thái: màn của PR đó đổi dòng "Đang sửa theo góp ý".
  const stopListening = services.bus.subscribe((events) => {
    const fixed = new Set(events.map((e) => (e.type === 'session_state' && e.sessionId !== null ? store.fixOf(e.sessionId) : null)));
    for (const url of fixed) {
      const watch = url === null ? null : store.get(url);
      if (watch) changed(watch);
    }
  });
  const guarded = (work: () => void | Promise<void>): void => void Promise.resolve().then(work).catch(onError);
  if (every) guarded(schedule.trackAll);
  const stopTimer = every?.(() => guarded(schedule.tick), PR_POLL.tick);
  return {
    stop(): void {
      stopTimer?.();
      stopListening();
      schedule.stop();
    },
  };
}
