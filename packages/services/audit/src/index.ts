// @aidev/service-audit — audit (F13 R4, R6, R9): xác minh chuỗi, xuất JSONL đã che secret, giữ và dọn dữ liệu.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 000 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung. T-13-01: bộ chạy job nền dùng chung + `audit.cancel`; `audit.verify` (T-13-03), `audit.export`
// (T-13-06), `data.cleanup` (T-13-11) đăng ký job của mình qua `AuditJobs.start`.
import type { KernelRouter } from '@aidev/kernel';
import { type AuditJobs, type AuditJobsOptions, createAuditJobs } from './jobs.ts';

export {
  type AuditJobKind, type AuditJobResult, type AuditJobs, type AuditJobsOptions, createAuditJobs, type JobContext, jobError,
  type JobTimers, PROGRESS_INTERVAL_MS,
} from './jobs.ts';

/** Cổng engine-host nối vào service-audit. */
export type AuditPorts = AuditJobsOptions;

/**
 * Đăng ký handler của `service-audit` (`audit.cancel`) và dựng bộ chạy job nền đẩy topic `audit`. Trả bộ chạy để
 * engine-host gọi `close()` khi tắt (job dở bị bỏ).
 */
export function registerAuditHandlers(router: KernelRouter, ports: AuditPorts = {}): AuditJobs {
  const jobs = createAuditJobs((e) => router.publish('audit', [e]), ports);
  router.handle('audit.cancel', ({ jobId }) => ({ cancelled: jobs.cancel(jobId) }));
  return jobs;
}
