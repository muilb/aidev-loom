// T-06-19: `no_changes` (F06 R7, AC-06-09) — profile `workspace-write`, lượt xong mà `ctx.workspace` báo không file nào
// đổi → `failed: no_changes`; `output.filesChanged` lấy từ worktree.
import { AgentStepSchema, type AgentStep } from '@aidev/contracts';
import type { AgentTurnResult, SessionWorkspace, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const CODE: AgentStep = AgentStepSchema.parse({
  id: 'code', uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: 'sửa lỗi' },
});
const PLAN: AgentStep = AgentStepSchema.parse({ id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x' } });
const JUDGE: AgentStep = AgentStepSchema.parse({
  id: 'code', uses: 'agent',
  with: {
    role: 'builder', profile: 'workspace-write', prompt: 'sửa',
    output_schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
  },
});

const OK: AgentTurnResult = { ok: true, finalText: 'đã sửa', sdkSessionId: 'sdk-1', agent: { provider: 'fake', model: 'm' } };

function workspace(files: readonly string[] | Error, calls: string[]): SessionWorkspace {
  return {
    path: 'D:/wt/x', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40),
    head: () => Promise.resolve('b'.repeat(40)),
    changedFiles: () => (calls.push('changedFiles'), files instanceof Error ? Promise.reject(files) : Promise.resolve(files)),
  };
}

function ctx(step: AgentStep, ws: SessionWorkspace | undefined, result: AgentTurnResult = OK): StepContext<AgentStepConfig> {
  return {
    ...NO_GATEWAYS,
    ...(ws ? { workspace: ws } : {}),
    config: step.with,
    step,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: 'P' },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: { run: () => Promise.resolve(result), noteRateLimited: () => {} },
    signal: new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
}

describe('steps/agent — no_changes (T-06-19, F06 R7)', () => {
  it('AC-06-09: workspace-write, worktree không có file đổi → failed: no_changes, output giữ finalText, filesChanged rỗng', async () => {
    const calls: string[] = [];
    const r = await agentStep.run(ctx(CODE, workspace([], calls)));
    expect(r).toMatchObject({
      status: 'failed', reason: 'no_changes', findings: [],
      output: { finalText: 'đã sửa', sdkSessionId: 'sdk-1', filesChanged: [] },
    });
    expect(calls).toEqual(['changedFiles']);
  });

  it('F06 R7: workspace-write có file đổi → passed, output.filesChanged = file đổi trong worktree (so với base đã chốt)', async () => {
    const calls: string[] = [];
    const r = await agentStep.run(ctx(CODE, workspace(['src/a.ts', 'docs/b.md'], calls)));
    expect(r).toEqual({ status: 'passed', output: { finalText: 'đã sửa', sdkSessionId: 'sdk-1', filesChanged: ['src/a.ts', 'docs/b.md'] } });
  });

  it('profile read-only có worktree → không hỏi worktree, filesChanged rỗng, passed', async () => {
    const calls: string[] = [];
    expect(await agentStep.run(ctx(PLAN, workspace([], calls)))).toMatchObject({ status: 'passed', output: { filesChanged: [] } });
    expect(calls).toEqual([]);
  });

  it('workspace-write không có worktree (session không dùng worktree) → passed như trước, filesChanged rỗng', async () => {
    expect(await agentStep.run(ctx(CODE, undefined))).toMatchObject({ status: 'passed', output: { filesChanged: [] } });
  });

  it('không đọc được file đổi → failed: workspace_error (không coi là no_changes)', async () => {
    const r = await agentStep.run(ctx(CODE, workspace(new Error('index.lock'), [])));
    expect(r).toMatchObject({ status: 'failed', reason: 'workspace_error' });
    expect((r as { message?: string }).message).toContain('index.lock');
  });

  it('lượt lỗi → lý do của lượt, không hỏi worktree', async () => {
    const calls: string[] = [];
    const fail: AgentTurnResult = { ok: false, code: 'max_turns', message: 'x', agent: null };
    expect(await agentStep.run(ctx(CODE, workspace([], calls), fail))).toMatchObject({ status: 'failed', reason: 'max_turns' });
    expect(calls).toEqual([]);
  });

  it('output_schema + workspace-write: structured hợp lệ mà không đổi file → no_changes, output giữ structured', async () => {
    const r = await agentStep.run(ctx(JUDGE, workspace([], []), { ...OK, structured: { ok: true } }));
    expect(r).toMatchObject({ status: 'failed', reason: 'no_changes', output: { structured: { ok: true }, filesChanged: [] } });
  });
});
