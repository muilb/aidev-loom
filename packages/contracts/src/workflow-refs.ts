// Vai trò và file chữ mà workflow trỏ tới, gom ở một chỗ cho mọi loại bước (02 §3.8 quy tắc 8, F12 R2d). Thêm loại bước có vai trò hay
// có file riêng thì thêm ở đây; nơi kiểm, nơi tin cậy và nơi dựng snapshot đều đọc từ hai hàm này.
import type { AgentRole } from './agent.ts';
import { isAgentStep, type Workflow, type WorkflowStep } from './workflow.ts';

type Steps = Pick<Workflow, 'steps'>;

export interface StepRoleUse {
  step: WorkflowStep;
  role: string;
  /** Đường dẫn của chỗ khai, ví dụ `steps.2.with.reviewers.0.role`. */
  at: string;
}

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const DEFAULT_REVIEWER = 'reviewer' satisfies AgentRole;

/**
 * Mọi vai trò các bước dùng, theo thứ tự bước rồi thứ tự reviewer. Bước `review` đọc thẳng `with` chưa kiểm: giá trị sai kiểu thì bỏ qua,
 * lỗi kiểu do schema của bước báo. Reviewer không ghi `role` = vai trò gốc `reviewer`.
 */
export function stepRoleUses(w: Steps): StepRoleUse[] {
  return w.steps.flatMap((step, i): StepRoleUse[] => {
    if (isAgentStep(step)) return [{ step, role: step.with.role, at: `steps.${i}.with.role` }];
    if (step.uses !== 'review') return [];
    const list = step.with?.['reviewers'];
    return (Array.isArray(list) ? list : [{}]).flatMap((r, j) => {
      const role = record(r)['role'] ?? DEFAULT_REVIEWER;
      return typeof role === 'string' ? [{ step, role, at: `steps.${i}.with.reviewers.${j}.role` }] : [];
    });
  });
}

export interface StepTextFile {
  stepId: string;
  field: 'prompt_file' | 'criteria_file';
  /** Nguyên văn trong workflow, tương đối với thư mục workflow. */
  path: string;
}

/** Đường dẫn khai trong bước phải tương đối và không ra ngoài thư mục gốc của nó (thư mục workflow, hoặc repo với `context.files`). */
export const isInsidePath = (p: string): boolean => !/^([\\/~]|[A-Za-z]:)/.test(p) && !p.includes('\0') && !p.split(/[\\/]/).includes('..');

/** File chữ mà các bước đưa vào prompt, mỗi bước tối đa một, theo thứ tự bước; hai bước dùng chung một file là hai mục. */
export function stepTextFiles(w: Steps): StepTextFile[] {
  return w.steps.flatMap((s): StepTextFile[] => {
    const field = isAgentStep(s) ? 'prompt_file' : s.uses === 'review' ? 'criteria_file' : null;
    const path = field === null ? undefined : record(s.with)[field];
    return field !== null && typeof path === 'string' ? [{ stepId: s.id, field, path }] : [];
  });
}
