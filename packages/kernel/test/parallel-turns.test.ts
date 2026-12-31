// T-07-21 (F07 R5, 02 §14.2): nhiều lượt agent cùng lúc trong một step run: số thứ tự cấp lúc mở lượt, budget tính cả lượt đang chạy,
// dừng riêng được từng lượt, cấu hình git chụp và so một lần cho cả nhóm.
import fs from 'node:fs';
import path from 'node:path';
import { WorkflowSchema, WorkspaceInfoSchema, type AgentEvent, type GitConfigEnforceResult, type GitConfigSnapshot, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitConfigGuard } from '../src/runner/git-config-guard.ts';
import type { AgentGateway, AgentTurnRequest, AgentTurnResult, StepContext, StepType } from '../src/runner/index.ts';
import type { SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { hang, reply, TEST_AGENT_STEP, type Turn } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const MIN = 60_000;
const req = (prompt: string, o: Partial<AgentTurnRequest> = {}): AgentTurnRequest =>
  ({ role: 'implementer', profile: 'read-only', prompt, maxTurns: 5, timeoutMin: 60, continueSession: false, ...o });
const code = (r: AgentTurnResult | undefined) => (r?.ok ? 'ok' : r?.code);
const call = (input: number): AgentEvent => ({ type: 'usage', scope: 'call', input, output: 0, cacheRead: 0, cacheWrite: 0 });

/** Cửa test tự mở. */
function gate() {
  let open = (): void => {};
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open: () => open() };
}

/** Lượt chọn theo prompt, để thứ tự mở lượt không đổi kịch bản. */
function byPrompt(turns: Record<string, Turn>): Turn {
  return (input) => (turns[input.prompt] ?? (() => reply(input.prompt)))(input);
}

/** Chạy `run` làm thân bước agent duy nhất của session; trả kết quả các lượt. */
async function step(run: (ctx: StepContext) => Promise<AgentTurnResult[]>, turns: Record<string, Turn>, o: { budget?: object; maxConcurrent?: number } = {}) {
  const results: AgentTurnResult[] = [];
  const agentStep: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      results.push(...(await run(ctx)));
      const bad = results.find((r) => !r.ok);
      return bad && !bad.ok ? { status: 'failed', reason: bad.code === 'budget_exceeded' ? 'budget_exceeded' : 'step_failed', findings: [] } : { status: 'passed', output: {} };
    },
  };
  const wf = WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, ...(o.budget ? { budget: o.budget } : {}),
    steps: [{ id: 'soat', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'x' } }],
  });
  const c = (h = chatHarness({ workflows: [wf], agentStep, maxConcurrent: o.maxConcurrent ?? 4 }));
  c.fake.push(...Array.from({ length: 10 }, () => byPrompt(turns)));
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
  await c.settle();
  return { c, results, row: c.row(session.id) };
}

const recorded = (c: ChatHarness) => c.committed.filter((e) => e.type === 'agent_turn').map((e) => (e.payload as { turn: number }).turn);
const files = (c: ChatHarness) => c.db.prepare('SELECT transcript_path AS p FROM agent_turns ORDER BY id').all<{ p: string }>().map((r) => r.p);

describe('kernel — nhiều lượt cùng lúc trong một step run (T-07-21)', () => {
  it('số thứ tự cấp lúc mở lượt: lượt mở sau xong trước, lượt mở thêm lúc lượt đầu còn chạy → ba số, ba tệp transcript riêng', async () => {
    const first = gate();
    const { c, results } = await step(async (ctx) => {
      const a = ctx.agents.run(req('a'));
      const b = await ctx.agents.run(req('b'));
      const third = await ctx.agents.run(req('c'));
      first.open();
      return [await a, b, third];
    }, { a: async function* () { await first.wait; yield* reply('lời a'); }, b: () => reply('lời b'), c: () => reply('lời c') });
    expect(results.map(code)).toEqual(['ok', 'ok', 'ok']);
    expect(recorded(c)).toEqual([2, 3, 1]);
    const text = files(c).map((f) => fs.readFileSync(path.join(c.rt.home, f), 'utf8'));
    expect(text.map((t) => /lời [abc]/g[Symbol.match](t))).toEqual([['lời b', 'lời b'], ['lời c', 'lời c'], ['lời a', 'lời a']]);
    expect(text.every((t) => t.match(/"type":"turn"/g)?.length === 1)).toBe(true);
  });

  it('INV-09: trần lượt tính cả lượt đang chạy → lượt thứ ba bị từ chối trước khi gọi provider', async () => {
    const { c, results, row } = await step((ctx) => Promise.all(['a', 'b', 'c'].map((p) => ctx.agents.run(req(p)))), {}, { budget: { turns: 2 } });
    expect(results.map(code)).toEqual(['ok', 'ok', 'budget_exceeded']);
    expect(c.fake.inputs.map((i) => i.prompt)).toEqual(['a', 'b']);
    expect(row).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', usage: { turns: 2 } });
  });

  it('INV-09: token của các lượt đang chạy cộng lại chạm trần → lượt báo usage đó dừng; không lượt nào mở thêm được', async () => {
    const a = gate();
    const b = gate();
    const { c, results, row } = await step(async (ctx) => {
      const one = ctx.agents.run(req('a'));
      const two = ctx.agents.run(req('b'));
      const stopped = await two;
      const refused = await ctx.agents.run(req('c'));
      b.open();
      return [await one, stopped, refused];
    }, {
      a: async function* () { yield call(600); a.open(); await b.wait; yield* reply('a', { calls: [], total: { input: 600, output: 0 } }); },
      b: async function* (input) { await a.wait; yield call(600); if (input.signal.aborted) yield { type: 'error', code: 'aborted', message: 'x', retryable: false }; else yield* reply('b'); },
    }, { budget: { tokens: 1000 } });
    expect(results.map(code)).toEqual(['ok', 'budget_exceeded', 'budget_exceeded']);
    expect(c.fake.inputs.map((i) => i.prompt)).toEqual(['a', 'b']);
    expect(row.usage).toMatchObject({ tokens: 1200, turns: 2 });
  });

  it('INV-09: chạm trần lúc ba lượt đang chạy → mỗi lượt vượt đúng một lần gọi model rồi dừng, không lượt nào mở thêm; số lượt vượt = số lượt đang chạy', async () => {
    const names = ['a', 'b', 'c'];
    const all = gate();
    const over: Record<string, number> = { a: 0, b: 0, c: 0 };
    let ready = 0;
    const { c, results, row } = await step(async (ctx) => {
      const running = await Promise.all(names.map((p) => ctx.agents.run(req(p))));
      return [...running, await ctx.agents.run(req('d'))];
    }, Object.fromEntries(names.map((p) => [p, async function* (input) {
      yield call(300);
      if (++ready === names.length) all.open();
      await all.wait;
      while (!input.signal.aborted) {
        over[p] = (over[p] ?? 0) + 1;
        yield call(400);
      }
      yield { type: 'error', code: 'aborted', message: 'x', retryable: false };
    } satisfies Turn])), { budget: { tokens: 1000 } });
    expect(results.map(code)).toEqual(['budget_exceeded', 'budget_exceeded', 'budget_exceeded', 'budget_exceeded']);
    expect(over).toEqual({ a: 1, b: 1, c: 1 });
    expect(c.fake.inputs.map((i) => i.prompt)).toEqual(names);
    expect(row.usage).toMatchObject({ tokens: 3 * 700, turns: 3 });
  });

  it('INV-09: lượt cùng lúc xong giữa chừng vẫn được tính cho lượt còn chạy, không tính hai lần', async () => {
    const done = gate();
    const run = (last: number) => step(async (ctx) => {
      const long = ctx.agents.run(req('a'));
      const short = await ctx.agents.run(req('b'));
      done.open();
      return [await long, short];
    }, {
      a: async function* (input) { yield call(100); await done.wait; yield call(last); if (input.signal.aborted) yield { type: 'error', code: 'aborted', message: 'x', retryable: false }; else yield* reply('a', { calls: [], total: { input: 100 + last, output: 0 } }); },
      b: () => reply('b', { total: { input: 500, output: 0 } }),
    }, { budget: { tokens: 1000 } });
    expect((await run(400)).results.map(code)).toEqual(['ok', 'ok']);
    h?.dispose();
    expect((await run(401)).results.map(code)).toEqual(['budget_exceeded', 'ok']);
  });

  it('INV-09: phút của các lượt đang chạy cộng lại', async () => {
    const ac = new AbortController();
    const { results } = await step(async (ctx) => {
      const long = ctx.agents.run(req('a', { signal: ac.signal }));
      const second = await ctx.agents.run(req('b'));
      ac.abort();
      return [second, await long];
    }, {
      // Không báo usage nào: chỉ lượt kia thấy được tổng số phút.
      a: async function* (input) {
        yield { type: 'text', text: 'a' };
        await new Promise<void>((r) => input.signal.addEventListener('abort', () => r(), { once: true }));
        yield { type: 'error', code: 'aborted', message: 'x', retryable: false };
      },
      b: async function* (input) {
        await expect.poll(() => h?.fake.inputs.length).toBe(2);
        if (h) h.clock.t += 6 * MIN;
        yield call(1);
        if (input.signal.aborted) yield { type: 'error', code: 'aborted', message: 'x', retryable: false };
        else yield* reply('b');
      },
    }, { budget: { minutes: 10 } });
    expect(results.map(code)).toEqual(['budget_exceeded', 'aborted']);
  });

  it('dừng riêng một lượt bằng `signal` của nó: lượt đang chạy và lượt đang chờ hàng provider đều dừng, lượt khác chạy tiếp', async () => {
    const ac = new AbortController();
    const others = gate();
    const { c, results, row } = await step(async (ctx) => {
      const keep = ctx.agents.run(req('a'));
      const running = ctx.agents.run(req('b', { signal: ac.signal }));
      const queued = ctx.agents.run(req('c', { signal: ac.signal }));
      await expect.poll(() => h?.fake.inputs.length).toBe(2);
      ac.abort('reviewer khác lỗi');
      const stopped = [await running, await queued];
      others.open();
      return [await keep, ...stopped];
    }, { a: async function* () { await others.wait; yield* reply('a'); }, b: hang() }, { maxConcurrent: 2 });
    expect(results.map(code)).toEqual(['ok', 'aborted', 'aborted']);
    expect(c.fake.inputs.map((i) => i.prompt)).toEqual(['a', 'b']);
    expect(row.usage.turns).toBe(2);
  });
});

describe('kernel — cấu hình git khi nhiều lượt cùng lúc (T-07-21, T-10-08)', () => {
  const SNAP: GitConfigSnapshot = { worktree: 'D:/wt/x', salt: '0'.repeat(32), files: [], modulesDirs: [] };
  const HOOKS: GitConfigEnforceResult = { changes: [{ file: 'C:/r/.git/config', scope: 'repo', kind: 'added', key: 'core.hookspath', values: ['/tmp/h'], restored: true }] };
  const OK: AgentTurnResult = { ok: true, finalText: '', sdkSessionId: 's', agent: { provider: 'fake', model: 'm' } };

  async function guarded(enforce: () => Promise<GitConfigEnforceResult>) {
    const c = (h = chatHarness());
    const { id } = await c.create('a');
    await c.settle();
    const ws = WorkspaceInfoSchema.parse({
      path: 'D:/wt/x', branch: 'aidev/a/1-x', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'main', gitDir: 'C:/r/.git/worktrees/x', lfs: false, submodules: false,
    });
    c.db.prepare('UPDATE sessions SET workspace_json = ? WHERE id = ?').run(JSON.stringify(ws), id);
    const log: string[] = [];
    const port = {
      captureConfig: () => (log.push('chụp'), Promise.resolve(SNAP)),
      enforceConfig: () => (log.push('so'), enforce()),
    } as unknown as SessionWorktreePort;
    const guard = createGitConfigGuard({ services: c.services, port, sessionId: id, ws });
    const gates: Record<string, ReturnType<typeof gate>> = { a: gate(), b: gate(), c: gate() };
    const agents = guard.wrap({ noteRateLimited: () => {}, async run(r) { log.push(`mở ${r.prompt}`); await gates[r.prompt]?.wait; log.push(`xong ${r.prompt}`); return OK; } } satisfies AgentGateway);
    const stored = () => (JSON.parse(c.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(id)?.w ?? '{}') as { gitConfig?: unknown }).gitConfig;
    return { guard, agents, gates, log, stored };
  }

  it('chụp một lần trước lượt đầu, so một lần sau lượt cuối; ảnh chụp còn đó suốt lúc có lượt chạy', async () => {
    const t = await guarded(() => Promise.resolve({ changes: [] }));
    const a = t.agents.run(req('a'));
    const b = t.agents.run(req('b'));
    await expect.poll(() => t.log.length).toBe(3);
    t.gates['b']?.open();
    expect(await b).toBe(OK);
    expect([t.log, t.stored()]).toEqual([['chụp', 'mở a', 'mở b', 'xong b'], SNAP]);
    t.gates['a']?.open();
    expect(await a).toBe(OK);
    expect([t.log.slice(4), t.stored(), t.guard.failure()]).toEqual([['xong a', 'so'], undefined, null]);
  });

  it.each([0, 1, 2, 3, 4])('lượt mới chờ lượt đang đóng xong: gọi sau khi lượt cuối được thả %i nhịp → vào chung nhóm hoặc mở nhóm mới', async (beats) => {
    const checking = gate();
    const t = await guarded(async () => (await checking.wait, { changes: [] }));
    const a = t.agents.run(req('a'));
    await expect.poll(() => t.log.at(-1)).toBe('mở a');
    t.gates['a']?.open();
    for (let i = 0; i < beats; i++) await Promise.resolve();
    const b = t.agents.run(req('b'));
    t.gates['b']?.open();
    checking.open();
    expect([await a, await b]).toEqual([OK, OK]);
    // Hai thứ tự đúng duy nhất: chung nhóm với lượt cuối, hoặc nhóm mới bắt đầu sau khi nhóm cũ đóng xong.
    expect([['chụp', 'mở a', 'xong a', 'mở b', 'xong b', 'so'], ['chụp', 'mở a', 'xong a', 'so', 'chụp', 'mở b', 'xong b', 'so']]).toContainEqual(t.log);
    expect([t.stored(), t.guard.failure()]).toEqual([undefined, null]);
  });

  it('agent đổi cấu hình → bước vẫn lỗi dù lượt khác đã xong; lượt mở lúc đang so phải chờ và không chạy', async () => {
    const checking = gate();
    const t = await guarded(async () => (await checking.wait, HOOKS));
    const a = t.agents.run(req('a'));
    t.gates['a']?.open();
    await expect.poll(() => t.log.at(-1)).toBe('so');
    const late = t.agents.run(req('c'));
    checking.open();
    expect([await a, await late]).toMatchObject([{ ok: false, code: 'internal' }, { ok: false, code: 'internal' }]);
    expect(t.log).toEqual(['chụp', 'mở a', 'xong a', 'so']);
    expect(t.guard.failure()).toMatchObject({ cause: 'git_config_changed' });
  });
});
