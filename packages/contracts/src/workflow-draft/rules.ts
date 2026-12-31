// Luật riêng cho bản do AI viết, và khung "Workflow này được phép" (F05 R12, AC-05-21, AC-05-22). Hàm thuần trên workflow đã đọc; engine gọi
// trong `workflow.validate` với `author: 'ai'` rồi gắn số dòng. Bản sửa của workflow đang lưu chỉ bị chặn ở chỗ AI thêm hay làm rộng hơn.
// Sau khi mở trong editor thì không áp nữa.
import type { WorkflowGrants } from '../api/workflow-edit.ts';
import { workflowSlashCalls } from '../api/workflow-trust.ts';
import { parseWhen } from '../workflow-expr.ts';
import { stepTextFiles } from '../workflow-refs.ts';
import { isAgentStep, type Workflow, type WorkflowStep } from '../workflow.ts';

type Steps = Pick<Workflow, 'steps'>;
const BUDGET_KEYS = ['tokens', 'turns', 'minutes'] as const;
/** Trần một session trong Settings (`budget.session`); `minutes: null` = không giới hạn. */
export type BudgetCap = Readonly<Record<(typeof BUDGET_KEYS)[number], number | null>>;

export const AI_DRAFT_PROBLEMS = ['ai_model', 'ai_policy', 'ai_budget', 'ai_pr_without_check', 'ai_pr_without_approval'] as const;
export interface AiDraftProblem {
  code: (typeof AI_DRAFT_PROBLEMS)[number];
  /** Chỗ sai trong YAML, cùng dạng với `WorkflowDraftIssue.path`. */
  path: (string | number)[];
  /** Bản đang lưu đã có sẵn đúng chỗ này. */
  existing?: true;
}

/**
 * `step` chắc đã đạt mỗi khi `pr` chạy: luôn chạy, hoặc cùng `when` theo `params` với `pr` (cố định cả session), hoặc `pr` tự đòi nó `passed`.
 * `on_fail: continue` thì bước trượt vẫn đi tiếp nên không chắc.
 */
export function surelyPassed(step: WorkflowStep, pr: WorkflowStep): boolean {
  const when = (s: string | undefined) => JSON.stringify(parseWhen(s ?? ''));
  if (when(pr.when) === when(`steps.${step.id}.status == passed`)) return true;
  if (step.on_fail === 'continue') return false;
  return step.when === undefined || (parseWhen(step.when)?.path.startsWith('params.') === true && when(step.when) === when(pr.when));
}

/** Một chỗ trái luật riêng, đủ để so với bản đang lưu. */
interface Found extends AiDraftProblem {
  /** Chỗ nào, theo `id` của bước chứ không theo thứ tự, kèm giá trị nếu đổi giá trị cũng là thêm mới. */
  at: string;
  amount?: number;
  /** Điều kiện đang đứng chắn; bớt một điều kiện là rộng hơn. */
  guards?: readonly string[];
}

/** `now` không rộng hơn `was`: cùng chỗ, số không lớn hơn, không bớt điều kiện nào. */
const within = (now: Found, was: Found): boolean =>
  now.code === was.code && now.at === was.at && (now.amount ?? 0) <= (was.amount ?? 0) && (was.guards ?? []).every((g) => now.guards?.includes(g));

/** Chỗ ghi model cụ thể: `agent` của bước agent và của từng reviewer. */
function models(w: Steps): Found[] {
  return w.steps.flatMap((s, i): Found[] => {
    const at = ['steps', i, 'with'];
    const found = (path: Found['path'], ...value: unknown[]): Found => ({ code: 'ai_model', path: [...at, ...path], at: JSON.stringify([s.id, ...value]) });
    if (s.with?.['agent'] !== undefined) return [found(['agent'], s.with['agent'])];
    const reviewers = s.with?.['reviewers'];
    if (!Array.isArray(reviewers)) return [];
    return reviewers.flatMap((r: unknown, j) => (r !== null && typeof r === 'object' && 'agent' in r ? [found(['reviewers', j, 'agent'], 'role' in r ? r.role : null, r.agent)] : []));
  });
}

const CHECKING: ReadonlySet<string> = new Set(['check', 'review']);
const whenOf = (s: WorkflowStep): string[] => (s.when === undefined ? [] : [JSON.stringify([s.id, parseWhen(s.when) ?? s.when])]);
/** Bước chắn không có `when` thì luôn chạy. Thêm `when` là mất điều này, nên là rộng hơn dù bước trượt có dừng hay không. */
const runsOf = (s: WorkflowStep): string[] => (s.when === undefined ? [`${s.id}: luôn chạy`] : whenOf(s));
/** Điều kiện trước khi tạo PR: `when` của chính nó, và từng bước chắn đứng trước với lúc nó chạy và cách xử lý khi trượt. */
const guardsOf = (pr: WorkflowStep, before: readonly WorkflowStep[]): string[] => [...whenOf(pr), ...before.flatMap((s) => [s.id, ...runsOf(s), ...(s.on_fail === 'continue' ? [] : [`${s.id}!`])])];

function find(w: Checked, cap: BudgetCap): Found[] {
  const out = models(w);
  if (w.policy !== undefined) out.push({ code: 'ai_policy', path: ['policy'], at: w.policy });
  for (const k of BUDGET_KEYS) {
    const amount = w.budget?.[k] ?? 0;
    if (amount > (cap[k] ?? Infinity)) out.push({ code: 'ai_budget', path: ['budget', k], at: k, amount });
  }
  w.steps.forEach((pr, i) => {
    if (pr.uses !== 'git.pr') return;
    const need = (code: Found['code'], has: (s: WorkflowStep) => boolean) => {
      const before = w.steps.slice(0, i).filter(has);
      if (!before.some((s) => surelyPassed(s, pr))) out.push({ code, path: ['steps', i, 'uses'], at: pr.id, guards: guardsOf(pr, before) });
    };
    need('ai_pr_without_check', (s) => CHECKING.has(s.uses));
    need('ai_pr_without_approval', (s) => s.uses === 'approval');
  });
  return out;
}

type Checked = Pick<Workflow, 'steps' | 'budget' | 'policy'>;

/**
 * Vai trò chưa khai báo không có ở đây: `workflow.validate` theo project đã báo `role_undeclared`; bước `policy` khai tay: `policy_manual`.
 * `saved`: bản đang lưu mà bản này sửa. Chỗ bản đó đã có và AI không làm rộng hơn thì `existing`, chỉ để nhắc.
 */
export function aiDraftProblems(w: Checked, cap: BudgetCap, saved?: Checked | null): AiDraftProblem[] {
  const old = saved ? find(saved, cap) : [];
  return find(w, cap).map((now) => {
    const i = old.findIndex((was) => within(now, was));
    // Mỗi chỗ cũ chỉ tính cho một chỗ mới: thêm một reviewer giống hệt vẫn là thêm.
    if (i >= 0) old.splice(i, 1);
    return { code: now.code, path: now.path, ...(i >= 0 && { existing: true }) };
  });
}

function grantedSkills(w: Steps): 'all' | string[] {
  const uses = w.steps.flatMap((s) => (isAgentStep(s) && s.with.skills !== undefined && s.with.skills !== 'off' ? [s.with.skills] : []));
  return uses.includes('all') ? 'all' : [...new Set(uses.flat())];
}

/** Bước chắn mà bản sửa bỏ đi, làm cho có lúc không chạy, dời ra sau lúc tạo PR, hay cho đi tiếp khi không đạt. Chỉ nhắc: màn so sánh nêu tên từng bước. */
export const LOST_GUARDS = ['guard_removed', 'guard_sometimes', 'guard_after_pr', 'guard_continues'] as const;
export interface LostGuard {
  code: (typeof LOST_GUARDS)[number];
  stepId: string;
  /** Chỗ trong YAML mới; bước đã bỏ thì là danh sách bước. */
  path: (string | number)[];
}
const guardKind = (s: WorkflowStep) => (CHECKING.has(s.uses) ? 'check' : s.uses === 'approval' ? 'approval' : null);

/** `id` của các bước tạo PR đứng trước bước thứ `i`. */
const prsBefore = (w: Steps, i: number) => w.steps.slice(0, i).flatMap((s) => (s.uses === 'git.pr' ? [s.id] : []));

/** Bước kiểm tra, bước duyệt trong `saved` mà bản này chắn kém hơn. So theo `id`; đổi sang loại bước khác cũng là bỏ. Bỏ hay thêm `when` chỉ tính với bước vốn luôn chạy. */
export function lostGuards(w: Steps, saved: Steps): LostGuard[] {
  return saved.steps.flatMap((was, j): LostGuard[] => {
    if (guardKind(was) === null) return [];
    const always = was.when === undefined;
    const i = w.steps.findIndex((s) => s.id === was.id && guardKind(s) === guardKind(was));
    const now = w.steps[i];
    if (now === undefined) return always ? [{ code: 'guard_removed', stepId: was.id, path: ['steps'] }] : [];
    const lost = (code: LostGuard['code'], ...field: string[]): LostGuard => ({ code, stepId: was.id, path: ['steps', i, ...field] });
    const early = prsBefore(saved, j);
    return [
      ...(always && now.when !== undefined ? [lost('guard_sometimes', 'when')] : []),
      ...(prsBefore(w, i).some((id) => !early.includes(id)) ? [lost('guard_after_pr', 'uses')] : []),
      ...(now.on_fail === 'continue' && was.on_fail !== 'continue' ? [lost('guard_continues', 'on_fail')] : []),
    ];
  });
}

/** `promptText`: nội dung file prompt theo đường dẫn nguyên văn trong YAML; `undefined` = chưa đọc được. */
export function workflowGrants(w: Steps, promptText: (path: string) => string | undefined = () => undefined): WorkflowGrants {
  const ids = (has: (s: WorkflowStep) => boolean) => w.steps.filter(has).map((s) => s.id);
  return {
    edits: ids((s) => isAgentStep(s) && s.with.profile === 'workspace-write'),
    prs: ids((s) => s.uses === 'git.pr'),
    approvals: ids((s) => s.uses === 'approval'),
    promptFiles: [...new Set(stepTextFiles(w).map((f) => f.path))],
    checks: ids((s) => CHECKING.has(s.uses)),
    ...(stepTextFiles(w).every((f) => f.field !== 'prompt_file' || promptText(f.path) !== undefined) ? { commands: workflowSlashCalls(w, promptText).map((c) => c.token) } : {}),
    skills: grantedSkills(w),
  };
}
