// Danh mục và Xem trước nối như engine-host (T-05-34): các test có từ trước khi tách gói giữ nguyên nội dung, chỉ đổi nơi import.
import type { KernelRouter } from '@aidev/kernel';
import {
  createLayeredCatalog, createWorkflowCatalog, registerWorkflowCatalogHandlers as registerCatalog, type WorkflowCatalogDeps as CatalogDeps,
} from '@aidev/service-workflow-catalog';
import { type PreviewPorts, registerWorkflowPreviewHandler, type WorkflowPreviewDeps } from '../src/index.ts';

export {
  canonicalJson, createLayeredCatalog, createWorkflowCatalog, loadCatalog, type ProjectWorkflowSource, resolveWorkflowAgents, stepChain, workflowAgentIssues, workflowBudget,
  workflowCommandIssues, type WorkflowFile, workflowHash, workflowNeedsPlugin, workflowRoleIssues,
} from '@aidev/service-workflow-catalog';
export { type PreviewPorts, type PreviewProjectInfo, previewParams } from '../src/index.ts';

export type WorkflowCatalogDeps = CatalogDeps & Pick<WorkflowPreviewDeps, 'preview' | 'agents'>;

export function registerWorkflowCatalogHandlers(router: KernelRouter, deps: WorkflowCatalogDeps = {}): void {
  const catalog = deps.catalog ?? createLayeredCatalog(createWorkflowCatalog(deps), deps);
  const preview: PreviewPorts = deps.preview ?? {};
  registerCatalog(router, { catalog, baseSha: preview.baseSha?.bind(preview) });
  registerWorkflowPreviewHandler(router, { ...deps, catalog });
}
