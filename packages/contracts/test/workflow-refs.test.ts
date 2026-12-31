// T-07-02: vai trò và file chữ mà workflow trỏ tới, kể cả ở bước `review` (02 §3.8 quy tắc 8, F12 R2d).
import { describe, expect, it } from 'vitest';
import { stepRoleUses, stepTextFiles, type Workflow, workflowPromptGaps, WorkflowSchema } from '../src/index.ts';

const review = (w?: Record<string, unknown>) => ({ id: 'review', uses: 'review', ...(w ? { with: w } : {}) });
const code = { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt_file: 'prompts/code.md' } };
const wf = (...steps: unknown[]): Workflow => WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'thu', title: 'X', steps });
const uses = (w: Workflow) => stepRoleUses(w).map((r) => [r.step.id, r.role, r.at]);

describe('contracts/workflow-refs (T-07-02)', () => {
  it('vai trò của bước agent và của từng reviewer, kèm chỗ khai', () => {
    expect(uses(wf(code, { id: 'test', uses: 'check', with: { checks: ['test'] } }, review({ reviewers: [{ agent: 'codex' }, { role: 'security-reviewer' }] })))).toEqual([
      ['code', 'implementer', 'steps.0.with.role'],
      ['review', 'reviewer', 'steps.2.with.reviewers.0.role'],
      ['review', 'security-reviewer', 'steps.2.with.reviewers.1.role'],
    ]);
  });

  it.each([['không có with', undefined], ['with không khai reviewers', { threshold: {} }]])('review %s → một reviewer mặc định', (_name, w) => {
    expect(uses(wf(review(w)))).toEqual([['review', 'reviewer', 'steps.0.with.reviewers.0.role']]);
  });

  it('with sai kiểu không ném; vẫn thấy các vai trò và file đọc được', () => {
    const w = wf(review({ reviewers: [null, { role: 5 }, { role: 'tester' }], parallel: 'x', criteria_file: 'c.md' }), { ...review({ criteria_file: 7 }), id: 'r2' });
    expect(uses(w).map((r) => r[1])).toEqual(['reviewer', 'tester', 'reviewer']);
    expect(stepTextFiles(w)).toEqual([{ stepId: 'review', field: 'criteria_file', path: 'c.md' }]);
  });

  it('file chữ: prompt_file của agent, criteria_file của review; khoá cùng tên ở loại bước khác thì không', () => {
    const w = wf(code, review({ criteria_file: 'prompts/tieu-chi.md' }), { id: 'q', uses: 'input', with: { prompt_file: 'a.md', criteria_file: 'b.md' } });
    expect(stepTextFiles(w).map((f) => f.path)).toEqual(['prompts/code.md', 'prompts/tieu-chi.md']);
    // Lưu bản soạn phải kèm cả file tiêu chí (F05 R2b).
    expect(workflowPromptGaps(w, [{ path: 'prompts/code.md' }])).toEqual({ missing: ['prompts/tieu-chi.md'], extra: [] });
  });
});
