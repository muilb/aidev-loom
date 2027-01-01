// T-06-22 (phần lõi, F06 R15): `ctx.agents.previous` — phiên của lần chạy trước cùng bước, mức context chỉ khi chắc, mốc usage của
// phiên qua các step run. Quyết định tiếp phiên và gói bàn giao: steps/test/agent-handoff, engine-host/test/continue-session.
import { type AgentEvent, WorkflowSchema, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { PreviousRun, StepType } from '../src/runner/index.ts';
import { sessionBaseline } from '../src/runner/turn-usage.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { fail, reply, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const flow = (when?: string) => WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [{ id: 'code', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x', continue_session: true }, ...(when ? { when } : {}) }, { id: 'dung', uses: 'test.fail' }],
});
/** Bước dừng session, output `{n}` = lần chạy thứ mấy. */
const stop = (n = { v: 0 }): StepType => ({
  id: 'test.fail', parseConfig: () => ({}), defaults: { timeoutMin: 1, resumable: true, writes: false },
  run: () => Promise.resolve({ status: 'failed', reason: 'step_failed', findings: [], output: { n: ++n.v } }),
});

/** Chạy bước `code` rồi dừng ở bước sau; `again` chạy lại từ `code`. Bước luôn tiếp phiên nếu cùng provider. */
async function setup(when?: string) {
  const seen: (PreviousRun | null | undefined)[] = [];
  const step: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      const prev = await ctx.agents.previous?.('planner');
      seen.push(prev);
      const r = await ctx.agents.run({
        role: 'planner', profile: 'read-only', prompt: 'x', maxTurns: 5, timeoutMin: 1, continueSession: false, persistSession: true, ...(prev ? { resumeSessionId: prev.sdkSessionId, freshPrompt: 'đủ' } : {}),
      });
      if (!r.ok) return { status: 'failed', reason: 'step_failed', findings: [] };
      return { status: 'passed', output: { finalText: r.finalText, sdkSessionId: r.sdkSessionId, filesChanged: ['a.ts'], ...(r.contextTokens === undefined ? {} : { contextTokens: r.contextTokens }) } };
    },
  };
  const c = chatHarness({ workflows: [flow(when)], agentStep: step, extraSteps: [stop()] });
  h = c;
  const start = async () => {
    const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
    await c.settle();
    return session.id;
  };
  const again = async (id: string) => {
    await c.call('session.resume', { sessionId: id, fromStepId: 'code' });
    await c.settle();
  };
  return { c, seen, start, again };
}
/** Lượt xong kèm mức context. */
const turn = (sdk: string, input: number, contextTokens?: number, costUsd?: number) => () =>
  reply('kết quả', { sdk, total: { input, output: 0, ...(costUsd === undefined ? {} : { costUsd }) } }).map((e) => (e.type === 'done' && contextTokens !== undefined ? { ...e, contextTokens } : e));

const lost: AgentEvent[] = [{ type: 'usage', scope: 'call', input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }, { type: 'error', code: 'internal', message: 'đứt', retryable: false }];

describe('kernel/runner — ctx.agents.previous (T-06-22)', () => {
  it('AC-06-25 (lõi): lần đầu → null; lần sau → phiên, mức context, kết quả của lần trước; mốc usage và chi phí trừ qua nhiều step run', async () => {
    const { c, seen, start, again } = await setup();
    c.fake.push(turn('A', 100, 40, 0.1), turn('A', 250, 60, 0.25), turn('A', 300, 70, 0.4));
    const id = await start();
    await again(id);
    await again(id);
    expect(seen[0]).toBeNull();
    expect(seen[1]).toMatchObject({ sdkSessionId: 'A', sameProvider: true, contextTokens: 40, finalText: 'kết quả', filesChanged: ['a.ts'], findings: [] });
    expect(seen[2]).toMatchObject({ contextTokens: 60 });
    // Provider giả của lõi không khai cửa sổ của model → vắng, bước coi như không biết (Q6-F06-6).
    expect(seen[1]).not.toHaveProperty('contextWindow');
    expect(c.fake.inputs.map((i) => [i.resumeSessionId, i.persistSession])).toEqual([[undefined, true], ['A', true], ['A', true]]);
    // Tổng = `session_total` cuối của phiên, không cộng chồng.
    expect(c.row(id).usage).toMatchObject({ inputTokens: 300, turns: 3 });
    expect(c.row(id).usage.costUsd).toBeCloseTo(0.4);
    expect(sessionBaseline(c.db, { sessionId: id, stepId: 'khac' }, 'fake', 'A')).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('F06 R15: lần chạy trước lỗi hoặc bị ngắt sau khi phiên đã chạy thêm → không báo mức context, vẫn có kết quả cũ; lượt lỗi không vào mốc', async () => {
    const { c, seen, start, again } = await setup();
    c.fake.push(turn('A', 100, 40), fail('timeout'), turn('A', 200, 50));
    const id = await start();
    await again(id);
    await again(id);
    expect(seen[2]).toMatchObject({ sdkSessionId: 'A', finalText: 'kết quả' });
    expect(seen[2]).not.toHaveProperty('contextTokens');
    // Lượt lỗi tính 10 theo `call`; mốc vẫn 100 nên lượt sau = 200 − 100.
    expect(c.row(id).usage.inputTokens).toBe(210);
    // Bị ngắt trước khi ghi lượt nào (engine tắt giữa chừng): step run mới nhất không có output.
    c.db.prepare("UPDATE step_runs SET state = 'interrupted', output_json = NULL WHERE id = (SELECT MAX(id) FROM step_runs WHERE step_id = 'code')").run();
    await again(id);
    expect(seen[3]).not.toHaveProperty('contextTokens');
  });

  it('F06 R15: lần chạy ở giữa bị bỏ qua (when sai) không làm mất mức context đã biết', async () => {
    const { c, seen, start, again } = await setup('steps.dung.output.n != 1');
    c.fake.push(turn('A', 100, 40), turn('A', 200, 50));
    const id = await start();
    await again(id);
    await again(id);
    expect(c.db.prepare("SELECT state FROM step_runs WHERE step_id = 'code' ORDER BY id").all<{ state: string }>().map((r) => r.state)).toEqual(['passed', 'skipped', 'passed']);
    expect(seen.map((p) => p?.contextTokens)).toEqual([undefined, 40]);
  });

  it('F06 R15, R17: lần chạy trước mở phiên mới rồi lỗi → vẫn tiếp tục phiên của lượt đã xong, không nối vào phiên hỏng', async () => {
    const { c, seen, start, again } = await setup();
    c.fake.push(turn('A', 100, 40), () => [{ type: 'provider_session', sdkSessionId: 'hỏng' }, ...lost], turn('A', 200, 50));
    const id = await start();
    await again(id);
    await again(id);
    expect(c.db.prepare('SELECT sdk_session_id AS s, error_code AS e FROM agent_turns ORDER BY id').all()).toEqual([{ s: 'A', e: null }, { s: 'hỏng', e: 'internal' }, { s: 'A', e: null }]);
    expect(seen[2]).toMatchObject({ sdkSessionId: 'A' });
    expect(c.fake.inputs[2]).toMatchObject({ resumeSessionId: 'A' });
  });

  it('F06 R15: phiên của provider khác → sameProvider false, lõi không resume; finding đang mở, nặng trước, bỏ finding đã đóng', async () => {
    const { c, seen, start, again } = await setup();
    c.fake.push(turn('A', 100, 40), turn('B', 100));
    const id = await start();
    c.db.prepare("UPDATE agent_turns SET provider = 'khac'").run();
    const run = c.db.prepare("SELECT MAX(id) AS id FROM step_runs").get<{ id: string }>()?.id ?? '';
    const add = c.db.prepare(`INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
      VALUES (?, ?, ?, 'a.ts', 1, ?, ?, 'check:lint', ?, ?, ?, 0, 0)`);
    for (const [i, sev, state] of [[1, 'minor', 'open'], [2, 'critical', 'reopened'], [3, 'critical', 'dismissed'], [4, 'critical', 'resolved']] as const) add.run(`F${i}`, id, `fp${i}`, sev, `m${i}`, state, run, run);
    await again(id);
    expect(seen[1]).toMatchObject({ sameProvider: false, findings: [{ message: 'm2', severity: 'critical' }, { message: 'm1' }] });
    expect(seen[1]?.findings).toHaveLength(2);
    expect(c.fake.inputs[1]).not.toHaveProperty('resumeSessionId');
    expect(c.fake.inputs[1]?.prompt).toBe('đủ');
    expect(c.committed.filter((e) => e.type === 'agent_handoff')).toEqual([]);
  });

  it('AC-06-37 (lõi): resume báo session_not_found → một phiên mới với freshPrompt + agent_handoff; mất lần nữa → internal, không có lượt thứ ba', async () => {
    const { c, start, again } = await setup();
    c.fake.push(turn('A', 100, 40), fail('session_not_found'), fail('session_not_found'), turn('C', 1));
    const id = await start();
    await again(id);
    expect(c.fake.inputs.map((i) => [i.resumeSessionId, i.prompt])).toEqual([[undefined, 'x'], ['A', 'x'], [undefined, 'đủ']]);
    expect(c.committed.filter((e) => e.type === 'agent_handoff').map((e) => e.payload)).toEqual([expect.objectContaining({ fromSdkSession: 'A', reason: 'session_not_found' })]);
  });
});

describe('kernel/runner — ctx.agents.model (T-15-23, F15 R46)', () => {
  it('model theo snapshot, không theo cài đặt lúc hỏi; provider không liệt kê model đó → chỉ có id, không có cửa sổ; vai trò không có trong snapshot → null', async () => {
    const seen: unknown[] = [];
    const step: StepType = {
      ...TEST_AGENT_STEP,
      async run(ctx) {
        for (const role of ['planner', 'khac']) seen.push(await ctx.agents.model?.(role));
        return { status: 'passed', output: { finalText: 'x' } };
      },
    };
    let model = 'fake-large';
    const c = chatHarness({ workflows: [flow()], agentStep: step, extraSteps: [stop()], resolve: () => ({ ok: true, ref: { provider: 'fake', model }, skipped: [], rest: [] }) });
    h = c;
    const create = async () => {
      const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
      await c.settle();
      return session.id;
    };
    const id = await create();
    model = 'nhap-tay';
    await c.call('session.resume', { sessionId: id, fromStepId: 'code' });
    await c.settle();
    await create();
    expect(seen).toEqual([
      expect.objectContaining({ id: 'fake-large' }), null, expect.objectContaining({ id: 'fake-large' }), null,
      { id: 'nhap-tay', family: 'nhap-tay', capabilities: { structuredOutput: false, effort: [] }, costTier: 'mid' }, null,
    ]);
  });
});
