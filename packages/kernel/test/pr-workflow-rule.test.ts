// F10 R20 (T-10-57): workflow nào dùng được với session bắt đầu từ PR, đọc từ khai báo bước.
import { type PrWorkflowBlock, WorkflowSchema } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { prWorkflowRule } from '../src/session/index.ts';

const agent = (profile: string, extra: object = {}) => ({ id: 'xem', uses: 'agent', with: { role: 'planner', profile, prompt: 'x' }, ...extra });
const rule = (steps: object[], extra: object = {}) => prWorkflowRule(WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'xem-pr', title: 'W', workspace: 'worktree', input: { request: 'optional' }, steps, ...extra }));
const READ = agent('read-only');

it('AC-10-52: chỉ workflow chỉ đọc, có worktree và nhận yêu cầu là dùng được; workflow khác nêu đúng lý do', () => {
  expect(rule([READ])).toEqual({ block: null, checks: false });
  expect(rule([READ, { id: 'test', uses: 'check', with: { checks: ['unit'] } }])).toEqual({ block: null, checks: true });
  const blocked: [PrWorkflowBlock, object[], object?][] = [
    ['no_worktree', [READ], { workspace: 'none' }],
    // Không khai `workspace` và không có bước ghi file thì không có worktree.
    ['no_worktree', [READ], { workspace: undefined }],
    ['no_request', [READ], { input: { request: 'none' } }],
  ];
  for (const [block, steps, extra] of blocked) expect(rule(steps, extra).block, block).toBe(block);
  const steps = (list: object[]) => prWorkflowRule({ workspace: 'worktree', steps: list as never }).block;
  expect([steps([READ, agent('workspace-write')]), steps([{ id: 'commit', uses: 'git.commit' }])]).toEqual(['writes_files', 'git_commit']);
  expect([steps([{ id: 'p', uses: 'git.pr' }]), steps([{ id: 'f', uses: 'fanout' }]), steps([{ ...READ, loop: 'input' }])]).toEqual(['git_pr', 'fanout', 'loop_input']);
});
