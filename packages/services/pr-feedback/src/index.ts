// @aidev/service-pr-feedback — góp ý trên PR GitHub do máy này tạo (F10 R11–R16; ADR-030): lưu, đọc theo lịch, hiện. Nơi duy nhất ghi
// `pr_watch` và `pr_feedback_given`; phần giao sửa ở `service-pr-fix`, dùng `source` dưới đây. Không gọi mạng, không gọi git: phần đọc GitHub và phần hỏi git đi qua cổng do `engine-host` nối.
import { ApiFailure, apiError } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createPrSchedule, PR_POLL, type PrSchedule, type ReadPrPort } from './schedule.ts';
import { createPrStore, type PrRef, type PrStore } from './store.ts';
import { createPrViews, type PrTargetPort, type PrViews } from './view.ts';

export const PACKAGE_NAME = '@aidev/service-pr-feedback';
export { createPrSchedule, PR_POLL, type PrRate, type PrRead, type PrSchedule, type ReadPrPort } from './schedule.ts';
export { createPrStore, SNAPSHOT_MAX, type PrGiven, type PrRef, type PrSnapshot, type PrStore, type PrWatch } from './store.ts';
export { createPrViews, type PrTargetPort, type PrViews } from './view.ts';

export interface PrFeedbackDeps {
  read: ReadPrPort;
  /** Nơi phần sửa sẽ được đẩy lên nếu giao bây giờ (R8b). */
  target: PrTargetPort;
  /** Hẹn lặp, trả hàm dừng; vắng → không đọc nền. */
  every?: ((fn: () => void, ms: number) => () => void) | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export interface PrFeedbackWired {
  /** Gọi khi tắt engine. */
  stop(): void;
  /** Phần đã lưu mà việc giao sửa cần. */
  source: Pick<PrViews, 'prOf' | 'running' | 'origin'> & Pick<PrStore, 'give' | 'isFix'> & Pick<PrSchedule, 'refresh'> & { latest: PrStore['get'] };
}

export function registerPrFeedbackHandlers(router: KernelRouter, { read, target, every, onError = () => {} }: PrFeedbackDeps): PrFeedbackWired {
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
    source: { prOf: views.prOf, running: views.running, origin: views.origin, latest: store.get, refresh: schedule.refresh, give: store.give, isFix: store.isFix },
    stop(): void {
      stopTimer?.();
      stopListening();
      schedule.stop();
    },
  };
}
