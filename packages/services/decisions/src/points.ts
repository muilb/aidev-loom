// Bảng điểm quyết định built-in (F14 §4.4, R15, R22; ADR-010): ngưỡng + chế độ là hằng số trong code, đổi bằng ADR
// kèm báo cáo eval (R20). Nơi gọi: `approval.scope_drift` ở bước `approval` (T-14-10), `review.finding_resolved` ở bước
// `review` (T-07-17); các điểm khác chưa có nơi gọi.
import type { BuiltinDecisionPoint, Question, QuestionType } from '@aidev/contracts';

export type PointMode = 'active' | 'shadow';

export interface BuiltinPointSpec {
  phase: 2 | 3;
  type: QuestionType;
  /** null = chưa đặt (điểm `memory.*`, chưa có dataset): không bao giờ tự quyết, luôn theo hướng an toàn. */
  threshold: number | null;
  mode: PointMode;
  /** Hướng an toàn khi không chắc (R15): nhãn dùng làm kết quả, null = không có kết quả (không hiện / không gợi ý). */
  safeLabel: string | null;
  /** Thuộc ngân sách con `memoryCalls` (R19). */
  memory: boolean;
  /** Câu hỏi so hai đối tượng cùng vai trò → thứ tự chuẩn (E7). */
  pair: boolean;
  /** Chờ provider tối đa bấy nhiêu ms rồi coi như `timeout`: nơi gọi không được chờ lâu (F09 R10). Vắng → theo provider. */
  maxWaitMs?: number;
  /** Trần số lần hỏi theo phạm vi (F15 R28, R42). */
  maxCalls?: { per: 'step' | 'session'; n: number };
}

const memory = (type: QuestionType, safeLabel: string | null, maxCalls?: BuiltinPointSpec['maxCalls']): BuiltinPointSpec => ({
  phase: 3, type, threshold: null, mode: 'shadow', safeLabel, memory: true, pair: false, ...(maxCalls ? { maxCalls } : {}),
});

export const BUILTIN_POINTS: Readonly<Record<BuiltinDecisionPoint, BuiltinPointSpec>> = {
  'approval.scope_drift': { phase: 2, type: 'noul', threshold: 0.7, mode: 'active', safeLabel: null, memory: false, pair: false, maxWaitMs: 5000 },
  'review.finding_resolved': { phase: 3, type: 'noul', threshold: 0.9, mode: 'shadow', safeLabel: 'no', memory: false, pair: false },
  'review.same_finding': { phase: 3, type: 'noul', threshold: 0.85, mode: 'shadow', safeLabel: 'no', memory: false, pair: true },
  'workflow.route': { phase: 3, type: 'choice', threshold: 0.8, mode: 'active', safeLabel: null, memory: false, pair: false },
  'memory.relevant': memory('noul', null, { per: 'step', n: 3 }),
  'memory.worth_keeping': memory('noul', 'no'),
  'memory.same': memory('choice', 'new'),
  'memory.conflicts': memory('noul', 'no'),
  'memory.still_valid': memory('noul', 'no', { per: 'session', n: 3 }),
};

/** Dải hiển thị của `approval.scope_drift` (R13): p ≥ 0.7 → `drift`, p ≤ 0.3 → `in_scope`, ở giữa → không có gì. */
export const SCOPE_DRIFT_BANDS = { drift: 0.7, inScope: 0.3 } as const;

export function builtinPoint(point: string): BuiltinPointSpec | undefined {
  return Object.hasOwn(BUILTIN_POINTS, point) ? BUILTIN_POINTS[point as BuiltinDecisionPoint] : undefined;
}

/** Câu hỏi và cách dựng state để chạy eval một điểm built-in (R20). */
export interface EvalPointSpec {
  question: Question;
  /** Khoá trong `state` của dataset → một phần của state, đúng thứ tự gửi. `trusted` = chữ của người dùng app. */
  parts: readonly { key: string; title: string; trusted?: true }[];
}

const noul = (instructions: string, yes: string, no: string): Question => ({ type: 'noul', instructions, criteria: { true: yes, false: no } });

/**
 * Đúng câu đã đo ở spike S10: ngưỡng của ADR-010 chỉ có nghĩa với câu này. Câu của điểm đã có nơi gọi phải trùng câu
 * bước đó gửi (test ở `engine-host` giữ). Điểm `memory.*` chưa có câu hỏi lẫn dataset.
 */
export const EVAL_POINTS: Readonly<Partial<Record<BuiltinDecisionPoint, EvalPointSpec>>> = {
  'approval.scope_drift': {
    question: noul(
      'Does this diff make changes that go beyond the scope of the task?',
      'At least one change in the diff is unrelated to the task or goes beyond what the task asks for',
      'Every change in the diff is needed for the task (tests and docs for the change count as in scope)',
    ),
    parts: [{ key: 'task', title: 'Task', trusted: true }, { key: 'diff', title: 'Diff' }],
  },
  'review.finding_resolved': {
    question: noul(
      'Does the new diff resolve this review finding?',
      'The problem described by the finding is fixed by the diff',
      'The problem is still present: the diff does not touch it, or the fix is wrong or incomplete',
    ),
    parts: [{ key: 'task', title: 'Task', trusted: true }, { key: 'finding', title: 'Finding' }, { key: 'diff', title: 'Diff' }],
  },
  'review.same_finding': {
    question: noul(
      'Do these two review findings describe the same underlying problem?',
      'Both findings point at the same defect, even if wording, severity or suggested fix differ',
      'The findings are about different problems, even if they are in the same file or nearby lines',
    ),
    parts: [{ key: 'finding_a', title: 'Finding A' }, { key: 'finding_b', title: 'Finding B' }],
  },
  'workflow.route': {
    question: {
      type: 'choice',
      instructions: 'Which workflow best fits this request?',
      criteria: {
        chat: 'Ask questions or discuss the codebase; answers only, no code changes and no PR',
        implement: 'Make one code change (feature, bug fix, refactor, tests) in this repository: plan, code, checks, review, then open a PR',
        'implement-each': 'Apply the same kind of change separately to several listed targets (modules, packages, files), one child session per target, in parallel',
        review: 'Review an existing branch or pull request and report findings without changing code',
        docs: 'Change documentation only (README, guides, docs/ folder), no source code changes',
        other: 'None of the workflows above fits the request',
      },
    },
    parts: [{ key: 'request', title: 'Request', trusted: true }],
  },
};
