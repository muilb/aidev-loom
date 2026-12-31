// T-10-72 (F10 R20, AC-10-52): loại bước tự khai có dùng được với session bắt đầu từ PR hay không.
import { expect, it } from 'vitest';
import { PrWorkflowRuleSchema, prStepUse, WORKFLOW_STEP_TYPES } from '../src/index.ts';

it('loại bước nào cũng phải khai rõ; loại chưa khai (kể cả tên có sẵn của object) thì không dùng được', () => {
  expect(WORKFLOW_STEP_TYPES.filter((t) => prStepUse(t) === 'step_type')).toEqual([]);
  expect(['agent', 'review', 'check', 'git.commit', 'git.pr'].map(prStepUse)).toEqual([true, true, true, 'git_commit', 'git_pr']);
  expect(['fanout', 'cua.toi', 'constructor', ''].map(prStepUse)).toEqual(['step_type', 'step_type', 'step_type', 'step_type']);
});

it('luật nói được bước nào chặn; bản không nêu bước vẫn đọc được', () => {
  const ok = (v: object) => PrWorkflowRuleSchema.safeParse(v).success;
  expect([ok({ block: 'step_type', checks: false, step: { id: 'len-ban', uses: 'cua.toi' } }), ok({ block: 'no_worktree', checks: false }), ok({ block: 'step_type', checks: false, step: { id: 'a' } })]).toEqual([true, true, false]);
});
