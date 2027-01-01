// Session bắt đầu từ một PR (F10 R17–R20, ADR-036): luật của lõi, đọc từ `workspace_pin_json`.
import {
  ApiFailure, apiError, type FromPrInput, type Id, isAgentStep, prStepUse, type PrWorkflowBlock, type PrWorkflowRule, type ProviderManifest, requestMode, type Workflow, type WorkspacePin, WorkspacePinSchema,
} from '@aidev/contracts';
import { usesWorktree } from '../scheduler/index.ts';
import type { KernelRuntime, OpenedPr } from './runtime.ts';

/** Workspace chốt lúc tạo session; null = session không có worktree. */
export const pinOf = (row: { workspacePinJson: string | null }): WorkspacePin | null =>
  row.workspacePinJson === null ? null : WorkspacePinSchema.parse(JSON.parse(row.workspacePinJson));

/**
 * Luật duy nhất cho provider ở session bắt đầu từ PR (R20): chọn agent, Xem trước, dự phòng và lúc mở lượt đều hỏi hàm này. Provider tự khai
 * dùng được; chưa khai → không. Trả lý do; null = được chạy.
 */
export const prSourceRefusal = (m: Pick<ProviderManifest, 'id' | 'capabilities'>): string | null =>
  m.capabilities.prSource === true ? null : `${m.id} chưa dùng được với session bắt đầu từ một PR`;

function stepBlock(s: Workflow['steps'][number]): PrWorkflowBlock | null {
  if (isAgentStep(s) && s.with.profile === 'workspace-write') return 'writes_files';
  const use = prStepUse(s.uses);
  if (use !== true) return use;
  return s.loop === 'input' ? 'loop_input' : null;
}

function workflowBlock(w: Pick<Workflow, 'steps' | 'workspace' | 'input'>): Pick<PrWorkflowRule, 'block' | 'step'> {
  for (const s of w.steps) {
    const block = stepBlock(s);
    if (block) return { block, step: { id: s.id, uses: s.uses } };
  }
  if (!usesWorktree(w)) return { block: 'no_worktree' };
  return { block: requestMode(w) === 'none' ? 'no_request' : null };
}

/** Luật duy nhất cho workflow ở session bắt đầu từ PR (R20): danh sách workflow và lúc tạo session đều hỏi hàm này. Đọc từ khai báo bước (`prStepUse`: loại chưa khai thì không dùng được), không theo tên workflow. */
export const prWorkflowRule = (w: Pick<Workflow, 'steps' | 'workspace' | 'input'>): PrWorkflowRule => ({ ...workflowBlock(w), checks: w.steps.some((s) => s.uses === 'check') });

export async function openPr({ prSource }: Pick<KernelRuntime, 'prSource'>, projectId: string | null, fromPr: FromPrInput): Promise<OpenedPr> {
  if (!prSource || projectId === null) throw new ApiFailure(apiError('unsupported', 'Chưa bắt đầu được session từ một PR', { reason: 'not_implemented' }));
  return prSource.open({ projectId, fromPr });
}

/** Gọi `write` với đính kèm của người dùng, thêm file chữ của PR ở cuối. `write` hỏng → bỏ file đó; đính kèm của người dùng vẫn còn để gửi lại. */
export function withPrFile<T>(rt: Pick<KernelRuntime, 'attachments'>, pr: OpenedPr | undefined, ids: readonly Id[] | undefined, write: (ids: readonly Id[] | undefined) => T): T {
  if (!pr) return write(ids);
  const file = pr.keep();
  try {
    return write([...(ids ?? []), file]);
  } catch (err) {
    rt.attachments?.drop([file]);
    throw err;
  }
}
