// Hai gói nối với nhau như engine-host, để test dọn dữ liệu chạy job thật qua topic `audit` (ADR-042).
import type { KernelRouter } from '@aidev/kernel';
import { type AuditJobs, type AuditPorts as JobPorts, registerAuditHandlers as registerJobs } from '@aidev/service-audit';
import { type DataCleanupPorts, registerDataCleanupHandlers } from '../../src/index.ts';

export { type AuditJobs, prepareExport, runExport } from '@aidev/service-audit';
export * from '../../src/index.ts';
export type AuditPorts = JobPorts & DataCleanupPorts;

export function registerAuditHandlers(router: KernelRouter, ports: AuditPorts = {}): AuditJobs {
  const jobs = registerJobs(router, ports);
  const stop = registerDataCleanupHandlers(router, jobs, ports);
  return {
    ...jobs,
    close() {
      stop();
      jobs.close();
    },
  };
}
