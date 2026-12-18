// T-06-19: `no_changes` (F06 R7, AC-06-09) — profile `workspace-write`: `output.filesChanged` = file đổi TRONG lượt agent
// (so trạng thái worktree trước / sau lượt, không cộng dồn so với `baseSha`: `GitGateway.commit` dựng trailer `AI-Agent`
// từ đó, T-10-09); rỗng → `failed: no_changes`.
import { AgentStepSchema, type AgentStep } from '@aidev/contracts';
import type { AgentTurnResult, SessionWorkspace, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { changedDuringTurn } from '../src/agent/index.ts';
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
type States = Record<string, string | null>;

/** Worktree giả: `fileStates` lần lượt trả các trạng thái (giữ trạng thái cuối khi hết), hoặc lỗi. */
function workspace(seq: (States | Error)[], calls: string[]): SessionWorkspace {
  let last: States = {};
  return {
    path: 'D:/wt/x', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40),
    head: () => Promise.resolve('b'.repeat(40)),
    changedFiles: () => Promise.reject(new Error('test: dùng fileStates')),
    fileStates: () => {
      calls.push('fileStates');
      const next = seq.shift();
      if (next instanceof Error) return Promise.reject(next);
      if (next) last = next;
      return Promise.resolve(last);
    },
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
  it('AC-06-09: workspace-write, lượt không đổi file nào → failed: no_changes, output giữ finalText, filesChanged rỗng', async () => {
    const calls: string[] = [];
    const r = await agentStep.run(ctx(CODE, workspace([{}, {}], calls)));
    expect(r).toMatchObject({
      status: 'failed', reason: 'no_changes', findings: [],
      output: { finalText: 'đã sửa', sdkSessionId: 'sdk-1', filesChanged: [] },
    });
    expect(calls).toEqual(['fileStates', 'fileStates']);
  });

  it('F06 R7: filesChanged = file đổi TRONG lượt (thêm, sửa nội dung, xoá, trả về base), không gồm file đổi từ trước mà lượt không chạm', async () => {
    const before: States = { 'old.ts': 'h1', 'touched.ts': 'h2', 'reverted.ts': 'h3', 'gone.ts': 'h4' };
    const after: States = { 'old.ts': 'h1', 'touched.ts': 'h2b', 'gone.ts': null, 'new.ts': 'h5' };
    const r = await agentStep.run(ctx(CODE, workspace([before, after], [])));
    expect(r).toEqual({ status: 'passed', output: { finalText: 'đã sửa', sdkSessionId: 'sdk-1', filesChanged: ['gone.ts', 'new.ts', 'reverted.ts', 'touched.ts'] } });
  });

  it('T-10-09: hai lượt liên tiếp, lượt 1 đổi src/a.ts, lượt sau không đổi gì → lượt sau filesChanged [] và no_changes (không cộng dồn so với baseSha)', async () => {
    const ws = workspace([{}, { 'src/a.ts': 'h1' }], []);
    expect(await agentStep.run(ctx(CODE, ws))).toMatchObject({ status: 'passed', output: { filesChanged: ['src/a.ts'] } });
    expect(await agentStep.run(ctx(CODE, ws))).toMatchObject({ status: 'failed', reason: 'no_changes', output: { filesChanged: [] } });
  });

  it('port không có băm nội dung → so danh sách đường dẫn của changedFiles', async () => {
    const lists = [['a.ts'], ['a.ts', 'b.ts']];
    const ws: SessionWorkspace = {
      path: 'D:/wt/x', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40), head: () => Promise.resolve('x'),
      changedFiles: () => Promise.resolve(lists.shift() ?? []),
    };
    expect(await agentStep.run(ctx(CODE, ws))).toMatchObject({ status: 'passed', output: { filesChanged: ['b.ts'] } });
  });

  it('profile read-only có worktree → không hỏi worktree, filesChanged rỗng, passed', async () => {
    const calls: string[] = [];
    expect(await agentStep.run(ctx(PLAN, workspace([{}], calls)))).toMatchObject({ status: 'passed', output: { filesChanged: [] } });
    expect(calls).toEqual([]);
  });

  it('workspace-write không có worktree (session không dùng worktree) → passed như trước, filesChanged rỗng', async () => {
    expect(await agentStep.run(ctx(CODE, undefined))).toMatchObject({ status: 'passed', output: { filesChanged: [] } });
  });

  it('không đọc được worktree trước / sau lượt → failed: workspace_error (không coi là no_changes)', async () => {
    const before = await agentStep.run(ctx(CODE, workspace([new Error('index.lock')], [])));
    expect(before).toMatchObject({ status: 'failed', reason: 'workspace_error' });
    expect((before as { message?: string }).message).toContain('index.lock');
    expect(await agentStep.run(ctx(CODE, workspace([{}, new Error('x')], [])))).toMatchObject({ status: 'failed', reason: 'workspace_error' });
  });

  it('lượt lỗi → lý do của lượt, không hỏi worktree sau lượt', async () => {
    const calls: string[] = [];
    const fail: AgentTurnResult = { ok: false, code: 'max_turns', message: 'x', agent: null };
    expect(await agentStep.run(ctx(CODE, workspace([{}], calls), fail))).toMatchObject({ status: 'failed', reason: 'max_turns' });
    expect(calls).toEqual(['fileStates']);
  });

  it('output_schema + workspace-write: structured hợp lệ mà không đổi file → no_changes, output giữ structured', async () => {
    const r = await agentStep.run(ctx(JUDGE, workspace([{}, {}], []), { ...OK, structured: { ok: true } }));
    expect(r).toMatchObject({ status: 'failed', reason: 'no_changes', output: { structured: { ok: true }, filesChanged: [] } });
  });

  it('changedDuringTurn: không đổi → rỗng; xoá ↔ có nội dung là đổi', () => {
    expect(changedDuringTurn({ a: 'x' }, { a: 'x' })).toEqual([]);
    expect(changedDuringTurn({ a: null }, { a: 'x' })).toEqual(['a']);
  });
});

describe('steps/agent — recordHead (T-06-19 × T-10-10)', () => {
  it('02 §2.5: defaults.recordHead bật → lõi ghi head_before / head_after quanh bước agent (agent tự commit trong lượt không làm resume head_moved)', () => {
    expect(agentStep.defaults).toMatchObject({ resumable: true, recordHead: true });
  });
});
