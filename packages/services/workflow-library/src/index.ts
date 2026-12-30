// Thư viện workflow của người dùng và Xem trước (F05; T-05-19, T-05-20, T-05-34). Chỉ biết chữ và kết quả: đọc, ghi file ở engine-host.
import { workflowJsonSchemas } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { type DraftPorts, validateDraft } from './validate.ts';

export { acceptedFiles, acceptedTrust, acceptWorkflow } from './accepted.ts';
export { parseWorkflowText } from './parse.ts';
export { type PreviewPorts, type PreviewProjectInfo, previewParams, previewSteps, registerWorkflowPreviewHandler, type WorkflowPreviewDeps } from './preview.ts';
export { type UserWorkflowDir, type UserWorkflowText, userWorkflowSource } from './user-source.ts';
export { type Draft, type DraftPorts, validateDraft } from './validate.ts';

export function registerWorkflowLibraryHandlers(router: KernelRouter, ports: DraftPorts): void {
  router.handle('workflow.schema', () => workflowJsonSchemas());
  // `projectId` (F05 R11) chưa có hiệu lực tới T-05-21: tham chiếu theo project không được kiểm, cũng không báo hợp lệ.
  router.handle('workflow.validate', ({ yaml, prompts }) => validateDraft({ yaml, prompts }, ports));
}
