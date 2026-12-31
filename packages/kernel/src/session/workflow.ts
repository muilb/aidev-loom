// Chọn workflow của session mới ở đúng commit base (02 §3.9; plan F05 §11.2; T-05-12): chốt base và tra workflow, để bản được
// kiểm, bản dev đã tin cậy và bản vào snapshot là một, đọc ở cùng commit (INV-04, INV-21).
import { ApiFailure, WORKFLOW_CHANGED, WorkspacePinSchema, apiError, pinConfigSha, type ApiParsedInput, type WorkspacePin } from '@aidev/contracts';
import { usesWorktree } from '../scheduler/index.ts';
import type { KernelRuntime, ProjectGatePinRequest, SessionBasePin, WorkflowEntry } from './runtime.ts';

export interface SessionWorkflow {
  entry: WorkflowEntry;
  /** Commit base đã chốt; có cả khi workflow không dùng worktree mà người dùng chọn base (khi đó chỉ để đọc cấu hình). */
  base: SessionBasePin | null;
  /** Base đã qua kiểm riêng của worktree; null = session không có worktree. */
  pin: WorkspacePin | null;
  /** Commit cấu hình của session; vắng = các nguồn tự đọc commit cấu hình mặc định (không project, chat, chỉ có built-in). */
  configAt?: string;
}

const changed = () => new ApiFailure(apiError('conflict', 'Workflow đã đổi so với bản đã xem trước', { reason: WORKFLOW_CHANGED }));

/**
 * Fork, bắt đầu từ PR, hoặc người dùng chọn base mà workflow có thể khác theo commit: chốt base rồi tra một lần. Còn lại: tra tạm (không fetch) để
 * biết có cần worktree không; có thì chốt base (fetch) rồi tra lại ở đó, không thì bỏ qua base. Namespace, `git lfs` chỉ kiểm khi
 * có worktree. Chưa kiểm nội dung: bên gọi kiểm trên bản trả về.
 */
export async function resolveWorkflow(
  rt: KernelRuntime, input: Pick<ApiParsedInput<'session.create'>, 'workflowId' | 'base' | 'expectedWorkflow'>, projectId: string | null, { forkSha, fromPr }: Pick<ProjectGatePinRequest, 'forkSha' | 'fromPr'> = {},
): Promise<SessionWorkflow> {
  const { workflowId: id, expectedWorkflow: seen } = input;
  const gate = projectId === null ? undefined : rt.projectGate;
  const find = (sha?: string) => rt.workflows.get(id, { projectId, ...(sha === undefined ? {} : { sha }) });
  const pinBase = async (): Promise<SessionBasePin | null> => {
    if (projectId === null || !gate?.pin) return null;
    const r = await gate.pin({ projectId, base: input.base, forkSha, fromPr });
    if (r.blocked) throw r.blocked;
    return r.pin;
  };
  const chosen = forkSha !== undefined || fromPr !== undefined || (input.base !== undefined && rt.workflows.byCommit(id));
  let base = chosen ? await pinBase() : null;
  let at = base ? pinConfigSha(base) : undefined;
  let entry = await find(at);
  if (!entry) throw seen ? changed() : new ApiFailure(apiError('not_found', `Không có workflow ${id}`));
  if (!chosen && usesWorktree(entry.workflow)) {
    base = await pinBase();
    at = base ? pinConfigSha(base) : undefined;
    if (at !== undefined && at !== entry.configAt) {
      entry = await find(at);
      if (!entry || !usesWorktree(entry.workflow)) throw changed();
    }
  }
  if (seen && (seen.source !== entry.source || seen.hash !== entry.hash)) throw changed();
  const configAt = at ?? entry.configAt;
  // Workflow của repo chỉ chạy khi có cổng kiểm tin cậy và biết chắc nó được đọc ở commit cấu hình của session.
  if (entry.source === 'project' && (!gate || configAt === undefined || entry.configAt !== configAt)) {
    throw new Error(`kernel: workflow ${id} của project đọc ở ${entry.configAt ?? '-'}, không phải commit cấu hình ${configAt ?? '-'} của session`);
  }
  let pin: WorkspacePin | null = null;
  if (projectId !== null && base && usesWorktree(entry.workflow)) {
    const r = gate?.workspace ? await gate.workspace({ projectId, pin: base }) : { blocked: null, pin: base };
    if (r.blocked) throw r.blocked;
    pin = WorkspacePinSchema.parse(r.pin);
  }
  return { entry, base, pin, ...(configAt === undefined ? {} : { configAt }) };
}
