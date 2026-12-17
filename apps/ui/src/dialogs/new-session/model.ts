// Logic thuần của hộp thoại Session mới: chọn workflow mặc định (F02 R3, AC-02-09), lọc, lý do chặn nút Bắt đầu.
import type { AgentResolution, Project, WorkflowSummary } from '@aidev/contracts';

/** Id workflow built-in chat: `Enter` gửi, `Shift+Enter` xuống dòng (F02 R8); mặc định lần đầu (R3). */
export const CHAT_WORKFLOW_ID = 'chat';

/** Thứ tự ưu tiên: người dùng chọn → workflow dùng lần trước trong project → `chat` → workflow đầu danh sách. */
export function pickWorkflow(workflows: readonly WorkflowSummary[], chosen: string | undefined, lastUsed: string | undefined): WorkflowSummary | undefined {
  for (const id of [chosen, lastUsed, CHAT_WORKFLOW_ID]) {
    const wf = id === undefined ? undefined : workflows.find((w) => w.id === id);
    if (wf) return wf;
  }
  return workflows[0];
}

/** Lọc theo tên / mô tả / id (F02 R3), không phân biệt hoa thường. */
export function filterWorkflows(workflows: readonly WorkflowSummary[], filter: string): readonly WorkflowSummary[] {
  const q = filter.trim().toLowerCase();
  return q === '' ? workflows : workflows.filter((w) => `${w.title} ${w.description ?? ''} ${w.id}`.toLowerCase().includes(q));
}

/** Lý do nút Bắt đầu bị vô hiệu (khoá `f02:blocked.<lý do>`); `loading`, `creating` không hiện chữ. */
export type BlockReason = 'loading' | 'noWorkflow' | 'trustRequired' | 'needsProject' | 'invalid' | 'budget' | 'agentUnresolved' | 'creating';

export interface BlockInput {
  loading: boolean;
  workflow: WorkflowSummary | undefined;
  project: Project | null;
  projectId: string | null;
  valid: boolean;
  /** Budget trong Xem trước hợp lệ, không vượt trần (R6b). */
  budgetOk: boolean;
  previewPending: boolean;
  unresolved: readonly AgentResolution[];
  creating: boolean;
}

/** F02 R5, R6, R6b, R7: lý do đầu tiên theo thứ tự hiển thị; null = bắt đầu được. */
export function blockReason(s: BlockInput): BlockReason | null {
  if (s.loading) return 'loading';
  if (!s.workflow) return 'noWorkflow';
  if (s.project?.health.trustRequired) return 'trustRequired';
  if (s.workflow.workspace === 'worktree' && s.projectId === null) return 'needsProject';
  if (!s.valid) return 'invalid';
  if (!s.budgetOk) return 'budget';
  if (s.previewPending) return 'loading';
  if (s.unresolved.length > 0) return 'agentUnresolved';
  if (s.creating) return 'creating';
  return null;
}

/** Lý do có câu giải thích cho người dùng. */
export function isExplained(r: BlockReason | null): r is Exclude<BlockReason, 'loading' | 'creating'> {
  return r !== null && r !== 'loading' && r !== 'creating';
}
