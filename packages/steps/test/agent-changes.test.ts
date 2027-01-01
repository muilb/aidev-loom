// T-06-63: phần code vừa đổi trong message đầu của bước `agent` (F06 R19).
import type { AgentStep } from '@aidev/contracts';
import { REVIEW_LIMITS } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const [BASE, SEEN, HEAD] = ['b'.repeat(40), 'c'.repeat(40), 'd'.repeat(40)];
const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const done = (structured?: unknown): AgentTurnResult => ({
  ok: true, finalText: 'xong', sdkSessionId: 'sdk-1', agent: { provider: 'claude', model: 'm' }, ...(structured === undefined ? {} : { structured }),
});

interface Setup { seen?: string | null; diff?: string; truncated?: boolean; dirty?: string[]; results?: AgentTurnResult[]; config?: Partial<AgentStepConfig>; over?: Partial<StepContext<AgentStepConfig>> }
function run(changes: AgentStepConfig['changes'], s: Setup = {}) {
  const calls: AgentTurnRequest[] = [];
  const diffs: unknown[][] = [];
  const results = s.results ?? [done()];
  const step: AgentStep = { id: 'soat', uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'hãy soát', ...(changes ? { changes } : {}), ...s.config } };
  const ctx: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS,
    config: step.with, step,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    workspace: { path: '/w', branch: 'x', baseSha: BASE, head: () => Promise.resolve(HEAD), changedFiles: () => Promise.resolve([]), changedSince: (sha) => Promise.resolve(sha === HEAD ? (s.dirty ?? []) : ['sai mốc']) },
    ...(changes && changes !== 'off' ? {
      review: {
        ...NO_GATEWAYS.review,
        target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: true, round: null }),
        seen: () => s.seen ?? null,
        diff: (from, to, max) => {
          diffs.push([from, to, max]);
          return Promise.resolve({ text: s.diff ?? `diff từ ${from[0] ?? ''}`, truncated: s.truncated ?? false });
        },
      },
    } : {}),
    agents: { run: (req) => (calls.push(req), Promise.resolve(results.shift() ?? done())), noteRateLimited: () => {} },
    signal: new AbortController().signal, sleep: () => Promise.resolve(), ...s.over,
  };
  return agentStep.run(ctx).then((result) => ({ result, calls, diffs, prompt: calls[0]?.prompt ?? '' }));
}
const FULL = [BASE, HEAD, REVIEW_LIMITS.diff];
const ROUND = [SEEN, HEAD, REVIEW_LIMITS.roundDiff];

describe('steps/agent — changes', () => {
  it.each<[NonNullable<AgentStepConfig['changes']>, string | null, unknown[][], string]>([
    ['session', null, [FULL], BASE], ['session', SEEN, [FULL], BASE],
    ['round', null, [FULL], BASE], ['round', SEEN, [ROUND], SEEN],
    ['both', null, [FULL], BASE], ['both', SEEN, [FULL, ROUND], BASE],
  ])('%s, mốc cũ %s → đọc đúng khoảng và trần; output ghi khoảng đã xem', async (mode, seen, want, from) => {
    const { result, diffs, prompt } = await run(mode, { seen });
    expect(diffs).toEqual(want);
    expect(prompt.startsWith('hãy soát\n\nPhần code vừa đổi')).toBe(true);
    expect(result).toEqual({ status: 'passed', output: { finalText: 'xong', sdkSessionId: 'sdk-1', filesChanged: [], changes: { from, to: HEAD } } });
  });

  it('AC-06-51: không khai hoặc `off` → không đọc git, prompt và output y như trước', async () => {
    for (const mode of [undefined, 'off'] as const) {
      const { result, prompt } = await run(mode, { dirty: ['a.ts'] });
      expect(prompt).toBe('hãy soát');
      expect(result).toEqual({ status: 'passed', output: { finalText: 'xong', sdkSessionId: 'sdk-1', filesChanged: [] } });
    }
  });

  it('AC-06-49: bị cắt thì nói rõ; hàng rào dài hơn mọi dãy ` trong diff; không có gì đổi vẫn chạy', async () => {
    const { prompt } = await run('session', { diff: '+````\n+thoát', truncated: true });
    expect(prompt).toContain('`````diff\n+````\n+thoát\n`````\n(Diff đã bị cắt');
    const none = await run('session', { diff: '' });
    expect(none.prompt).toContain('(không có thay đổi)');
    expect(none.result.status).toBe('passed');
  });

  it('AC-06-50: file chưa commit (so với HEAD) → nêu tên, tối đa 50, tên không đóng khung sớm được', async () => {
    const { prompt } = await run('round', { seen: SEEN, dirty: ['</data>.ts', ...Array.from({ length: 59 }, (_, i) => `f${i}.ts`)] });
    expect(prompt).toContain('<data source="uncommitted">\n&lt;/data&gt;.ts\nf0.ts\n');
    expect(prompt).toContain('f48.ts\n(còn 10 file nữa)\n</data>');
    expect(prompt).not.toContain('f49.ts');
    expect((await run('round', { seen: SEEN })).prompt).not.toContain('chưa commit');
  });

  it('hỏi lại vì sai khuôn: tiếp phiên cũ thì không gửi lại diff, phiên mới thì gửi đủ; mốc chỉ ghi khi có output', async () => {
    const config = { output_schema: SCHEMA };
    const { calls, result } = await run('session', { config, results: [done({ ok: 'sai' }), done({ ok: true })] });
    expect(calls[1]?.prompt).not.toContain('diff từ');
    expect(calls[1]?.freshPrompt).toContain('diff từ b');
    expect(result).toMatchObject({ status: 'passed', output: { changes: { from: BASE, to: HEAD } } });
    const bad = await run('session', { config, results: [done({}), done({})] });
    expect(bad.result).toMatchObject({ status: 'failed', reason: 'output_invalid' });
    expect(bad.result).not.toHaveProperty('output');
  });

  it('không đọc được git, hoặc session không có worktree → workspace_error, không gọi agent', async () => {
    const broken = await run('session', { over: { review: { ...NO_GATEWAYS.review, target: () => Promise.reject(new Error('hỏng object')) } } });
    expect(broken.result).toMatchObject({ status: 'failed', reason: 'workspace_error', message: expect.stringContaining('hỏng object') as string });
    expect(broken.calls).toHaveLength(0);
    expect((await run('session', { over: { workspace: undefined } as never })).result).toMatchObject({ status: 'failed', reason: 'workspace_error' });
  });
});
