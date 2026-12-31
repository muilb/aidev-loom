// Kiểu sai của một lỗi khuôn mẫu, đi từ schema thật qua `validateWorkflow` (F05 R4).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validateWorkflow, workflowFault, WorkflowDraftIssueSchema, WorkflowFaultSchema } from '../src/index.ts';

const STEP = z.strictObject({ profile: z.enum(['read-only', 'chat']), n: z.array(z.string()).min(1).optional() }).refine((v) => v.n?.[0] !== 'cam', { message: 'ten_luat', path: ['n'] });
const base = { schema: 'aidev/workflow@1', id: 'thu', title: 'Thử' };
const issues = (raw: unknown) => {
  const r = validateWorkflow(raw, { stepConfig: () => STEP });
  return r.ok ? [] : r.issues.map((i) => [i.code, i.path.join('.'), i.fault]);
};
const withStep = (w: unknown) => ({ ...base, steps: [{ id: 'xem', uses: 'check', with: w }] });

describe('workflowFault', () => {
  it('thiếu trường, ở gốc và trong `with`', () => {
    expect(issues(base)).toEqual([['schema', 'steps', { kind: 'missing' }]]);
    expect(issues({ ...base, steps: [{ uses: 'agent' }] })).toContainEqual(['schema', 'steps.0.id', { kind: 'missing' }]);
  });

  it('ngoài danh sách → đủ giá trị được phép; luật có tên; sai kiểu mà có giá trị thì không gọi là thiếu', () => {
    expect(issues(withStep({ profile: 'ghi' }))).toEqual([['invalid_with', 'steps.0.with.profile', { kind: 'not_allowed', allowed: ['read-only', 'chat'] }]]);
    expect(issues(withStep({ profile: 'chat', n: ['cam'] }))).toEqual([['invalid_with', 'steps.0.with.n', { kind: 'rule', rule: 'ten_luat' }]]);
    expect(issues(withStep({ profile: 'chat', n: 5 }))).toEqual([['invalid_with', 'steps.0.with.n', undefined]]);
    expect(issues(withStep({ profile: 'chat', n: [] }))).toEqual([['invalid_with', 'steps.0.with.n', undefined]]);
  });

  it('bước agent: schema của workflow tự kiểm `with` rồi báo lại, kiểu sai không mất', () => {
    const agent = (w: object) => issues({ ...base, steps: [{ id: 'xem', uses: 'agent', with: w }] });
    expect(agent({ role: 'reviewer', profile: 'doc', prompt: 'x' })).toEqual([['schema', 'steps.0.with.profile', { kind: 'not_allowed', allowed: expect.arrayContaining(['read-only', 'chat']) as string[] }]]);
    expect(agent({ profile: 'chat', prompt: 'x' })).toEqual([['schema', 'steps.0.with.role', { kind: 'missing' }]]);
  });

  it('danh sách dài thì cắt cho vừa khuôn của API', () => {
    const many = z.enum(Array.from({ length: 80 }, (_, i) => `${'g'.repeat(300)}${i}`) as [string, ...string[]]);
    const issue = many.safeParse('khac').error?.issues[0];
    const fault = issue && workflowFault(issue, 'khac');
    expect(WorkflowFaultSchema.safeParse(fault).success).toBe(true);
    expect(WorkflowDraftIssueSchema.safeParse({ severity: 'error', code: 'schema', path: [], line: 1, column: 1, message: 'x', fault }).success).toBe(true);
  });
});
