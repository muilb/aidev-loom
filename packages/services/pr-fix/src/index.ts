// @aidev/service-pr-fix — giao agent sửa theo góp ý trên PR (F10 R8b, R14; ADR-030). Góp ý đã lưu, lịch đọc và việc tách session đi qua
// cổng do `engine-host` nối; gói này không gọi mạng, không gọi git.
import type { KernelRouter } from '@aidev/kernel';
import { pushBlocked } from './blocked.ts';
import type { FeedbackPort, FixTargetPort, StopsPort } from './ports.ts';
import { createPrStart, type PrFixPort } from './start.ts';
import { fixSummary } from './summary.ts';

export const PACKAGE_NAME = '@aidev/service-pr-fix';
export type { FeedbackPort, FixPr, FixReading, FixTargetPort, StopsPort } from './ports.ts';
export type { PrFixInput, PrFixPort } from './start.ts';
export { createPrTarget, type PrTargetDeps } from './target.ts';

export interface PrFixDeps {
  feedback: FeedbackPort;
  target: FixTargetPort;
  /** Tạo session sửa; vắng → `pr.feedback.start` trả `unsupported`. */
  fork?: PrFixPort | undefined;
  /** "Dừng hết" bấm trong lúc đang giao thì không tạo session nữa (F17 R17). */
  stops: StopsPort;
}

export function registerPrFixHandlers(router: KernelRouter, { feedback, target, fork, stops }: PrFixDeps): void {
  router.handle('pr.fixSummary', ({ sessionId }) => fixSummary(router.services.db, feedback, sessionId));
  router.handle('pr.pushBlocked', ({ sessionId }) => pushBlocked(router.services.db, sessionId));
  if (!fork) return;
  const start = createPrStart({ feedback, target, fork, stops });
  router.handle('pr.feedback.start', async (input) => ({ session: await start(input) }));
}
