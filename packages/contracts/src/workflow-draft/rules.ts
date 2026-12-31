// Luật riêng cho bản do AI viết, và khung "Workflow này được phép" (F05 R12, AC-05-21, AC-05-22). Hàm thuần trên workflow đã đọc; engine gọi
// trong `workflow.validate` với `author: 'ai'` rồi gắn số dòng. Sau khi mở trong editor thì không áp nữa.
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

/** Chỗ ghi model cụ thể: `agent` của bước agent và của từng reviewer. */
function modelPaths(w: Steps): AiDraftProblem['path'][] {
  return w.steps.flatMap((s, i) => {
    const at = ['steps', i, 'with'];
    if (s.with?.['agent'] !== undefined) return [[...at, 'agent']];
    const reviewers = s.with?.['reviewers'];
    return Array.isArray(reviewers) ? reviewers.flatMap((r: unknown, j) => (r !== null && typeof r === 'object' && 'agent' in r ? [[...at, 'reviewers', j, 'agent']] : [])) : [];
  });
}

const CHECKING: ReadonlySet<string> = new Set(['check', 'review']);

/** Vai trò chưa khai báo không có ở đây: `workflow.validate` theo project đã báo `role_undeclared`; bước `policy` khai tay: `policy_manual`. */
export function aiDraftProblems(w: Pick<Workflow, 'steps' | 'budget' | 'policy'>, cap: BudgetCap): AiDraftProblem[] {
  const out: AiDraftProblem[] = modelPaths(w).map((path) => ({ code: 'ai_model', path }));
  if (w.policy !== undefined) out.push({ code: 'ai_policy', path: ['policy'] });
  for (const k of BUDGET_KEYS) if ((w.budget?.[k] ?? 0) > (cap[k] ?? Infinity)) out.push({ code: 'ai_budget', path: ['budget', k] });
  w.steps.forEach((pr, i) => {
    if (pr.uses !== 'git.pr') return;
    const sure = w.steps.slice(0, i).filter((s) => surelyPassed(s, pr));
    if (!sure.some((s) => CHECKING.has(s.uses))) out.push({ code: 'ai_pr_without_check', path: ['steps', i, 'uses'] });
    if (!sure.some((s) => s.uses === 'approval')) out.push({ code: 'ai_pr_without_approval', path: ['steps', i, 'uses'] });
  });
  return out;
}

function grantedSkills(w: Steps): 'all' | string[] {
  const uses = w.steps.flatMap((s) => (isAgentStep(s) && s.with.skills !== undefined && s.with.skills !== 'off' ? [s.with.skills] : []));
  return uses.includes('all') ? 'all' : [...new Set(uses.flat())];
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
