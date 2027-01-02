// @aidev/service-data-cleanup — giữ và dọn dữ liệu (F13 R9, F12 R14b; T-13-10, T-13-11): xem trước, dọn đúng bản đã xem, nén nền khi
// app rảnh. Tách từ `service-audit` (ADR-042, T-13-28); job chạy bằng bộ chạy job của gói đó, nên vẫn huỷ bằng `audit.cancel`.
import type { KernelRouter } from '@aidev/kernel';
import type { AuditJobs } from '@aidev/service-audit';
import { type CleanupItems, type CleanupPorts, createCleanupPlans } from './cleanup-plan.ts';
import { createCleaner, IDLE_CHECK_MS, idleGzip } from './cleanup.ts';

export {
  type CleanupItems, type CleanupPlans, type CleanupPorts, createCleanupPlans, GZIP_AFTER_DAYS, PLAN_TTL_MS, PLANS_MAX, scanCleanup,
  type SdkSessionItem, SPLIT_CALLS_MAX, type TranscriptItem,
} from './cleanup-plan.ts';
export { type Cleaner, CLEANUP_BATCH, createCleaner, IDLE_AFTER_MS, IDLE_CHECK_MS, IDLE_EVERY_MS, idleGzip, PROVIDER_FAILS_MAX } from './cleanup.ts';

/** Cổng engine-host nối vào service-data-cleanup. */
export interface DataCleanupPorts extends CleanupPorts {
  /** Gọi `fn` lặp lại mỗi `ms` cho tới khi gọi hàm trả về; vắng = không nén nền khi rảnh. */
  every?: ((fn: () => void, ms: number) => () => void) | undefined;
}

/** Đăng ký `data.cleanupPreview`, `data.cleanup` và lượt nén nền. Trả hàm dừng nén nền: gọi khi tắt engine, trước `jobs.close()`. */
export function registerDataCleanupHandlers(router: KernelRouter, jobs: Pick<AuditJobs, 'start'>, ports: DataCleanupPorts = {}): () => void {
  const plans = createCleanupPlans(router.services, ports);
  router.handle('data.cleanupPreview', () => plans.preview());
  const cleaner = createCleaner(router.services, ports);
  const clean = (items: CleanupItems, actor: 'user' | 'system') => jobs.start('cleanup', (ctx) => cleaner.run(items, actor, ctx));
  router.handle('data.cleanup', ({ planId }) => {
    router.services.events.assertWritable();
    return plans.take(planId, (items) => clean(items, 'user'));
  });
  const idle = idleGzip(router.services, ports, (items) => clean(items, 'system'));
  let closed = false;
  // Tắt engine giữa lúc quét thì DB đã đóng: lỗi đó không cần báo.
  const stop = ports.every?.(() => void idle().catch((err: unknown) => void (closed || ports.onError?.(err))), IDLE_CHECK_MS);
  return () => {
    closed = true;
    stop?.();
  };
}
