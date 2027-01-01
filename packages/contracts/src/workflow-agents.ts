// Vai trò nào được phép thiếu agent lúc tạo session (02 §7.2): chỉ đọc khai báo sẵn có của bước, không thêm khoá yml. `session.create`,
// Xem trước và điều kiện tự chạy của thẻ dùng chung, để ba chỗ trả lời giống nhau.
import { ReviewStepWithSchema, reviewerKey } from './review.ts';
import { evalWhen, parseWhen } from './workflow-expr.ts';
import { isAgentStep, type Workflow, type WorkflowStep } from './workflow.ts';

/** `required`: bước có thể phải chạy. `off`: `when` chỉ đọc tham số và đã sai. `ignored`: `on_fail: ignore`. */
export type StepAgentNeed = 'required' | 'off' | 'ignored';

/** `when` đã biết chắc là sai trước khi chạy: chỉ biết được khi nó tra tham số (`params`: đã điền mặc định). */
export function surelySkipped(s: Pick<WorkflowStep, 'when'>, params: Readonly<Record<string, unknown>>): boolean {
  const expr = s.when === undefined ? null : parseWhen(s.when);
  return expr?.path.split('.')[0] === 'params' && !evalWhen(expr, { params });
}

export function stepAgentNeed(step: WorkflowStep, params: Readonly<Record<string, unknown>>): StepAgentNeed {
  if (surelySkipped(step, params)) return 'off';
  return isAgentStep(step) && step.on_fail === 'ignore' ? 'ignored' : 'required';
}

/** Các khoá agent (vai trò của bước `agent`, `<bước>#<thứ tự>` của reviewer) được phép thiếu: **mọi** bước dùng khoá đó đều không bắt buộc. */
export function optionalAgents(w: Pick<Workflow, 'steps'>, params: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const [all, required] = [new Set<string>(), new Set<string>()];
  for (const step of w.steps) {
    // Bước `review` không khai `reviewers` thì vẫn có một reviewer mặc định.
    const reviewers = step.uses === 'review' ? (ReviewStepWithSchema.shape.reviewers.safeParse(step.with?.['reviewers']).data ?? []) : [];
    const keys = isAgentStep(step) ? [step.with.role] : reviewers.map((_, i) => reviewerKey(step.id, i));
    const need = stepAgentNeed(step, params);
    for (const key of keys) (need === 'required' ? required : all).add(key);
  }
  return new Set([...all].filter((key) => !required.has(key)));
}
