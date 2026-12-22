// Chọn workflow của session mới ở đúng commit base (02 §3.9; plan F05 §11.2; T-05-12): chốt base và tra workflow, để bản được
// kiểm, bản dev đã tin cậy và bản vào snapshot là một, đọc ở cùng commit (INV-04, INV-21).
import { ApiFailure, CHAT_WORKFLOW_ID, WORKFLOW_CHANGED, WorkspacePinSchema, apiError, type ApiParsedInput, type WorkspacePin } from '@aidev/contracts';
import { usesWorktree } from '../scheduler/index.ts';
import type { KernelRuntime, WorkflowEntry } from './runtime.ts';

export interface SessionWorkflow {
  entry: WorkflowEntry;
  /** Base đã chốt; có cả khi workflow không dùng worktree mà người dùng chọn base (khi đó chỉ dùng commit của nó). */
  pin: WorkspacePin | null;
  /** Commit cấu hình của session; vắng = các nguồn tự đọc commit cấu hình mặc định (không project, chat, chỉ có built-in). */
  configAt?: string;
}

const changed = () => new ApiFailure(apiError('conflict', 'Workflow đã đổi so với bản đã xem trước', { reason: WORKFLOW_CHANGED }));

/**
 * Fork hoặc người dùng chọn base: chốt base rồi tra một lần. Còn lại: tra tạm ở commit cấu hình mặc định (không fetch) để biết có
 * cần worktree không; có thì chốt base (fetch) rồi tra lại ở đó. Chưa kiểm nội dung: bên gọi kiểm trên bản trả về.
 */
export async function resolveWorkflow(
  rt: KernelRuntime, input: Pick<ApiParsedInput<'session.create'>, 'workflowId' | 'base' | 'expectedWorkflow'>, projectId: string | null, forkSha?: string,
): Promise<SessionWorkflow> {
  const { workflowId: id, base, expectedWorkflow: seen } = input;
  const gate = projectId === null ? undefined : rt.projectGate;
  const find = (sha?: string) => rt.workflows.get(id, { projectId, ...(sha === undefined ? {} : { sha }) });
  const pinBase = async (): Promise<WorkspacePin | null> => {
    if (projectId === null || !gate?.pin) return null;
    const r = await gate.pin({ projectId, base, forkSha });
    if (r.blocked) throw r.blocked;
    return r.pin === null ? null : WorkspacePinSchema.parse(r.pin);
  };
  // Chat luôn là built-in và không có worktree: không chốt base dù có chọn.
  const chosen = forkSha !== undefined || (base !== undefined && id !== CHAT_WORKFLOW_ID);
  let pin = chosen ? await pinBase() : null;
  let entry = await find(pin?.baseSha);
  if (!entry) throw seen ? changed() : new ApiFailure(apiError('not_found', `Không có workflow ${id}`));
  if (!chosen && usesWorktree(entry.workflow)) {
    pin = await pinBase();
    if (pin && pin.baseSha !== entry.configAt) {
      entry = await find(pin.baseSha);
      if (!entry || !usesWorktree(entry.workflow)) throw changed();
    }
  }
  if (seen && (seen.source !== entry.source || seen.hash !== entry.hash)) throw changed();
  const configAt = pin?.baseSha ?? entry.configAt;
  // Workflow của repo chỉ chạy khi có cổng kiểm tin cậy và biết chắc nó được đọc ở commit cấu hình của session.
  if (entry.source === 'project' && (!gate || configAt === undefined || entry.configAt !== configAt)) {
    throw new Error(`kernel: workflow ${id} của project đọc ở ${entry.configAt ?? '-'}, không phải commit cấu hình ${configAt ?? '-'} của session`);
  }
  return { entry, pin, ...(configAt === undefined ? {} : { configAt }) };
}
