// Thư viện workflow của người dùng và Xem trước (F05; T-05-19, T-05-20, T-05-34). Chỉ biết chữ và kết quả: đọc, ghi file ở engine-host.
import { workflowJsonSchemas } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import type { AgentServices } from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';
import { type ProjectCheckPorts, projectReferences } from './project-check.ts';
import { workflowStore, type WorkflowStoreDeps } from './store.ts';
import { type DraftPorts, validateDraft } from './validate.ts';

export { acceptedFiles, acceptedTrust, acceptWorkflow } from './accepted.ts';
export { parseWorkflowText, placeOf } from './parse.ts';
export { type PreviewPorts, type PreviewProjectInfo, previewParams, previewSteps, registerWorkflowPreviewHandler, type WorkflowPreviewDeps } from './preview.ts';
export { type ProjectCheckPorts, type ProjectConfigCheck, projectReferences, type ReferenceProblem } from './project-check.ts';
export { checkedDraft, parsedWorkflow, promptsOf, type WorkflowStoreDeps, type WorkflowTextPort, type WorkflowWrite, type WriteClash } from './store.ts';
export { checkParts, type Draft, type DraftPorts, fileKey, inOrder, labelsByStep, validateDraft, validWorkflow } from './validate.ts';

export function registerWorkflowLibraryHandlers(router: KernelRouter, ports: DraftPorts, project: ProjectCheckPorts = {}): void {
  router.handle('workflow.schema', () => workflowJsonSchemas());
  router.handle('workflow.validate', ({ projectId, author, ...draft }) =>
    validateDraft(draft, {
      ...ports,
      references: (w) => projectReferences(router.services as AgentServices, project, w, projectId),
      ...(author === 'ai' ? { aiCap: createSettingsStore(router.services).get().budget.session } : {}),
    }));
}

/** Mở, lưu, xoá (T-05-22), xuất (T-05-24). */
export function registerWorkflowStoreHandlers(router: KernelRouter, deps: Omit<WorkflowStoreDeps, 'services'>): void {
  const store = workflowStore({ ...deps, services: router.services });
  router.handle('workflow.source', store.source);
  router.handle('workflow.save', store.save);
  router.handle('workflow.delete', store.remove);
  router.handle('workflow.export', store.exportTo);
}
