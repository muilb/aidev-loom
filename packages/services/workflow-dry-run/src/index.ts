// Chạy thử workflow đang soạn (F05 R7, ADR-028; T-05-26). Tách từ `service-workflow-library`; gói đó không import ngược lại.
import type { KernelRouter } from '@aidev/kernel';
import type { DraftPorts } from '@aidev/service-workflow-library';
import { dryRunDraft, type DryRunPort } from './scenario.ts';

export type { DryRunJob, DryRunPort, DryRunTrace } from './scenario.ts';

export function registerWorkflowDryRunHandlers(router: KernelRouter, ports: DraftPorts & { dryRun: DryRunPort }): void {
  router.handle('workflow.dryRun', ({ yaml, prompts, scenario }) => dryRunDraft({ yaml, prompts }, scenario, ports));
}
