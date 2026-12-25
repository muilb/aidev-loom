// @aidev/service-audit — audit (F13 R4, R6, R9): xác minh chuỗi, xuất JSONL đã che secret, giữ và dọn dữ liệu.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 000 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung. T-13-01: bộ chạy job nền dùng chung + `audit.cancel`; `audit.verify` (T-13-03), `audit.export`
// (T-13-06), `data.cleanup` (T-13-11, thêm lượt nén nền khi app rảnh) đăng ký job của mình qua `AuditJobs.start`.
import type { KernelRouter } from '@aidev/kernel';
import { type AuditJobs, type AuditJobsOptions, createAuditJobs } from './jobs.ts';
import { type AnchorSource, prepareVerify, runVerify } from './verify.ts';
import { type ExportPorts, prepareExport, runExport } from './export.ts';
import { type CleanupItems, type CleanupPorts, createCleanupPlans } from './cleanup-plan.ts';
import { createCleaner, IDLE_CHECK_MS, idleGzip } from './cleanup.ts';

export {
  type AuditJobKind, type AuditJobResult, type AuditJobs, type AuditJobsOptions, createAuditJobs, ENGINE_CLOSED, type JobContext, jobError,
  type JobTimers, PROGRESS_INTERVAL_MS,
} from './jobs.ts';
export { type AnchorSource, prepareVerify, runVerify } from './verify.ts';
export { eventLine, type ExportJob, type ExportPorts, prepareExport, runExport } from './export.ts';
export {
  type CleanupItems, type CleanupPlans, type CleanupPorts, createCleanupPlans, GZIP_AFTER_DAYS, PLAN_TTL_MS, PLANS_MAX, scanCleanup,
  type SdkSessionItem, SPLIT_CALLS_MAX, type TranscriptItem,
} from './cleanup-plan.ts';
export { type Cleaner, CLEANUP_BATCH, createCleaner, IDLE_AFTER_MS, IDLE_CHECK_MS, IDLE_EVERY_MS, idleGzip, PROVIDER_FAILS_MAX } from './cleanup.ts';

/** Cổng engine-host nối vào service-audit. */
export interface AuditPorts extends AuditJobsOptions, ExportPorts, CleanupPorts {
  /** Neo `logs/audit-anchors.log` (F13 R3, R4); vắng = không neo. */
  anchors?: AnchorSource;
  /** Gọi `fn` lặp lại mỗi `ms` cho tới khi gọi hàm trả về; vắng = không nén nền khi rảnh. */
  every?: ((fn: () => void, ms: number) => () => void) | undefined;
}

/**
 * Đăng ký handler của `service-audit` (`audit.cancel`, `audit.verify`, `audit.export`, `data.cleanupPreview`,
 * `data.cleanup`) và dựng bộ chạy job nền đẩy topic
 * `audit`. Trả bộ chạy để engine-host gọi `close()` khi tắt (job dở bị bỏ).
 */
export function registerAuditHandlers(router: KernelRouter, ports: AuditPorts = {}): AuditJobs {
  const jobs = createAuditJobs((e) => router.publish('audit', [e]), ports);
  router.handle('audit.cancel', ({ jobId }) => ({ cancelled: jobs.cancel(jobId) }));
  router.handle('audit.verify', () => {
    const job = prepareVerify(router.services, ports.anchors);
    return jobs.start('verify', (ctx) => runVerify(router.services.db, job, ctx));
  });
  router.handle('audit.export', (input) => {
    const job = prepareExport(router.services, input, ports);
    return jobs.start('export', (ctx) => runExport(router.services, job, ctx, ports));
  });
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
  return {
    ...jobs,
    close() {
      closed = true;
      stop?.();
      jobs.close();
    },
  };
}
