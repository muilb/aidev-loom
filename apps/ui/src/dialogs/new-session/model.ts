// Logic thuần của hộp thoại Session mới: chọn workflow mặc định (F02 R3, AC-02-09), lọc, lý do chặn nút Bắt đầu.
import type { AgentResolution, ApiError, ProjectHealth, TrustState, WorkflowSummary, WorkflowTrustState } from '@aidev/contracts';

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

/** Thứ tự nhóm trong danh sách workflow (F02 R3). */
const SOURCE_ORDER = ['built-in', 'user', 'project'] as const satisfies readonly WorkflowSummary['source'][];

/** Nhóm theo nguồn, bỏ nhóm trống, giữ thứ tự của engine trong nhóm. */
export function groupBySource(workflows: readonly WorkflowSummary[]): { source: WorkflowSummary['source']; items: WorkflowSummary[] }[] {
  return SOURCE_ORDER.map((source) => ({ source, items: workflows.filter((w) => w.source === source) })).filter((g) => g.items.length > 0);
}

/** Lọc theo tên / mô tả / id (F02 R3), không phân biệt hoa thường. */
export function filterWorkflows(workflows: readonly WorkflowSummary[], filter: string): readonly WorkflowSummary[] {
  const q = filter.trim().toLowerCase();
  return q === '' ? workflows : workflows.filter((w) => `${w.title} ${w.description ?? ''} ${w.id}`.toLowerCase().includes(q));
}

/** Bắt đầu từ PR (F10 R17–R20): chưa chọn PR, đang đọc, không đọc được PR hay thẻ, chữ của thẻ vượt trần, chưa đồng ý chạy `check`. */
export type PrBlock = 'prMissing' | 'prReading' | 'prUnreadable' | 'card' | 'cardGone' | 'prTooLong' | 'prFiles' | 'prChecks';

/** Đính kèm đang đọc; có ô không nhận được hay vượt trần; model được chọn không nhận ảnh (F18 R4, R7, R11). */
export type AttachmentBlock = 'attachmentsReading' | 'attachments' | 'imageUnsupported';

/** Lý do nút Bắt đầu bị vô hiệu (khoá `f02:blocked.<lý do>`; lý do ở thẻ: `f10:reason.<lý do>`); `loading`, `creating`, `prReading` không hiện chữ. */
export type BlockReason =
  | 'loading' | 'noWorkflow' | 'base' | 'trustRequired' | 'untrusted' | 'workflowUntrusted' | 'workflowUnconfirmed' | 'requiresUnmet' | 'needsProject' | 'identityMissing' | 'invalid' | 'budget' | 'agentUnresolved' | 'creating' | AttachmentBlock | PrBlock;

export interface BlockInput {
  loading: boolean;
  workflow: WorkflowSummary | undefined;
  /** Sức khoẻ và tin cậy của project đang chọn; null = không có project. */
  project: { health: ProjectHealth; trust: { state: TrustState } } | null;
  /** Tin cậy của đúng bản workflow Xem trước đã đọc (F12 R2d); vắng = engine chưa điền. */
  workflowTrust?: WorkflowTrustState | undefined;
  projectId: string | null;
  /** `uses` của mọi bước trong Xem trước (kể cả bước bị bỏ qua: engine cũng xét cả workflow). */
  uses: readonly string[];
  /** Ô branch local hợp lệ (R7). */
  baseOk: boolean;
  valid: boolean;
  /** Budget trong Xem trước hợp lệ, không vượt trần (R6b). */
  budgetOk: boolean;
  attachments: AttachmentBlock | null;
  /** Vắng = không bắt đầu từ PR. */
  pr?: PrBlock | null;
  previewPending: boolean;
  unresolved: readonly AgentResolution[];
  creating: boolean;
}

const PR_BLOCKS: readonly PrBlock[] = ['prMissing', 'prReading', 'prUnreadable', 'card', 'cardGone', 'prTooLong', 'prFiles', 'prChecks'];

/** F02 R5, R6, R6b, R7: lý do đầu tiên theo thứ tự của `session.create` (`SESSION_CREATE_BLOCK_REASONS`); null = bắt đầu được. */
export function blockReason(s: BlockInput): BlockReason | null {
  const health = s.project?.health;
  const trust = s.project?.trust.state;
  const rules: ReadonlyArray<[BlockReason, boolean]> = [
    ['loading', s.loading],
    ...PR_BLOCKS.map((r): [BlockReason, boolean] => [r, s.pr === r]),
    ['noWorkflow', s.workflow === undefined],
    ['base', !s.baseOk],
    ['trustRequired', health?.trustRequired === true || trust === 'needs_retrust'],
    // Chưa tin cậy chỉ chặn workflow có bước `check` (AC-12-02).
    ['untrusted', trust === 'untrusted' && s.uses.includes('check')],
    // Cùng cổng với tin cậy lệnh (`gate.check`, plan F05 §11.2 bước 8).
    [s.workflow?.source === 'user' ? 'workflowUnconfirmed' : 'workflowUntrusted', s.workflowTrust === 'untrusted'],
    ['requiresUnmet', health?.requiresUpdate === true],
    ['needsProject', s.workflow?.workspace === 'worktree' && s.projectId === null],
    // Bước ghi file cần danh tính = `git.commit` (`defaults.writes` của step type, như cổng của engine).
    ['identityMissing', health?.identityMissing === true && s.uses.includes('git.commit')],
    ['invalid', !s.valid],
    ['budget', !s.budgetOk],
    ['attachmentsReading', s.attachments === 'attachmentsReading'],
    ['attachments', s.attachments === 'attachments'],
    ['loading', s.previewPending],
    ['agentUnresolved', s.unresolved.length > 0],
    ['imageUnsupported', s.attachments === 'imageUnsupported'],
    ['creating', s.creating],
  ];
  return rules.find(([, on]) => on)?.[0] ?? null;
}

/** Khoá reviewer `<bước>#<thứ tự>` (F07 R5) → bước và số thứ tự; null = khoá là vai trò. */
export function reviewerOf(key: string): { step: string; n: string } | null {
  const [step = '', n] = key.split('#');
  return n === undefined ? null : { step, n };
}

/** Lý do chặn tương ứng với lỗi `session.create` (cùng câu chữ); undefined = lỗi khác. */
export function serverBlock(e: Pick<ApiError, 'code' | 'reason' | 'trust'>): BlockReason | undefined {
  // Cổng chặn chỉ vì workflow (diff lệnh rỗng) → màn tin cậy workflow, không phải màn tin cậy lệnh của project.
  if (e.code === 'trust_required') return e.trust?.workflow && e.trust.added.length + e.trust.changed.length + e.trust.removed.length === 0 ? (e.trust.workflow.source === 'user' ? 'workflowUnconfirmed' : 'workflowUntrusted') : 'trustRequired';
  if (e.reason === 'requires_unmet') return 'requiresUnmet';
  if (e.reason === 'project_required') return 'needsProject';
  return e.reason === 'identity_missing' ? 'identityMissing' : undefined;
}

/** Engine báo workflow chưa tin cậy (kể cả khi lệnh cũng cần tin cậy lại): có nút mở màn tin cậy workflow. */
export const needsWorkflowTrust = (e: Pick<ApiError, 'code' | 'trust'> | null): boolean => e?.code === 'trust_required' && e.trust?.workflow !== undefined;

/** Workflow có bước `check` mà repo chưa có `.aidev/checks.yaml` (F08 R6): có nút mở tab Checks (F02 R7). */
export const isChecksMissing = (e: Pick<ApiError, 'fieldErrors'> | null): boolean => Object.values(e?.fieldErrors ?? {}).includes('checks_missing');

/** Lý do xử lý được ở màn tin cậy của project (R7: có link mở). */
export const isTrustBlock = (r: BlockReason | null | undefined): boolean => r === 'trustRequired' || r === 'untrusted';

/** Lý do có câu giải thích cho người dùng. */
export function isExplained(r: BlockReason | null): r is Exclude<BlockReason, 'loading' | 'creating' | 'prReading'> {
  return r !== null && r !== 'loading' && r !== 'creating' && r !== 'prReading';
}
