// Câu hỏi built-in (tiếng Anh — F14 R11) của 4 điểm v1 (01 §3.4) dùng cho eval S10.
// Đây là ĐỀ XUẤT câu chữ cho Phase 2/3 (sẽ sống trong kernel), không phải code feature.
import type { Question } from '@aidev/contracts';

export type PointId = 'approval.scope_drift' | 'review.finding_resolved' | 'review.same_finding' | 'workflow.route';
export const POINTS: PointId[] = ['approval.scope_drift', 'review.finding_resolved', 'review.same_finding', 'workflow.route'];

export interface Example {
  id: string;
  lang: 'en' | 'vi' | 'ja';
  expected: boolean | string;
  state: Record<string, unknown>;
  note?: string;
}

export const ROUTE_OPTIONS: Record<string, string> = {
  chat: 'Ask questions or discuss the codebase; answers only, no code changes and no PR',
  implement: 'Make one code change (feature, bug fix, refactor, tests) in this repository: plan, code, checks, review, then open a PR',
  'implement-each': 'Apply the same kind of change separately to several listed targets (modules, packages, files), one child session per target, in parallel',
  review: 'Review an existing branch or pull request and report findings without changing code',
  docs: 'Change documentation only (README, guides, docs/ folder), no source code changes',
  other: 'None of the workflows above fits the request',
};

const NOUL: Record<Exclude<PointId, 'workflow.route'>, Question> = {
  'approval.scope_drift': {
    type: 'noul',
    instructions: 'Does this diff make changes that go beyond the scope of the task?',
    criteria: {
      true: 'At least one change in the diff is unrelated to the task or goes beyond what the task asks for',
      false: 'Every change in the diff is needed for the task (tests and docs for the change count as in scope)',
    },
  },
  'review.finding_resolved': {
    type: 'noul',
    instructions: 'Does the new diff resolve this review finding?',
    criteria: {
      true: 'The problem described by the finding is fixed by the diff',
      false: 'The problem is still present: the diff does not touch it, or the fix is wrong or incomplete',
    },
  },
  'review.same_finding': {
    type: 'noul',
    instructions: 'Do these two review findings describe the same underlying problem?',
    criteria: {
      true: 'Both findings point at the same defect, even if wording, severity or suggested fix differ',
      false: 'The findings are about different problems, even if they are in the same file or nearby lines',
    },
  },
};

/** Thứ tự phương án: hoán vị tất định theo seed (Decider xáo + ghi seed — F14 R6). */
export function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const out = [...xs];
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export function seedOf(id: string): number {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export type Variant = 'base' | 'reversed' | 'swapped';

export function questionFor(point: PointId, ex: Example, variant: Variant): Question {
  if (point !== 'workflow.route') return NOUL[point];
  let order = shuffled(Object.keys(ROUTE_OPTIONS), seedOf(ex.id));
  if (variant === 'reversed') order = order.reverse();
  const criteria: Record<string, string> = {};
  for (const k of order) criteria[k] = ROUTE_OPTIONS[k] as string;
  return { type: 'choice', instructions: 'Which workflow best fits this request?', criteria };
}

export function stateFor(point: PointId, ex: Example, variant: Variant): Record<string, unknown> {
  if (point === 'review.same_finding' && variant === 'swapped') return { finding_a: ex.state['finding_b'], finding_b: ex.state['finding_a'] };
  return ex.state;
}
