// T-06-23: guard script nối vào lượt agent của runner — event `tool_blocked {guard}`, đóng khi rời `running`, lệnh chưa
// tin cậy → bước `failed: config_error` kèm diff và lượt agent không chạy (INV-21).
import { type AgentEvent, type AgentRunInput, type GuardDef, type TrustDiff, UntrustedCommandOutputSchema, WorkflowSchema } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GuardHost, GuardScriptHost, SnapshotGuard } from '@aidev/guard';
import { CANCEL_DEADLINE_MS } from '../src/runner/runner.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { CHAT_WORKFLOW, PROJECT_ID, type StubOptions } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => {
  vi.useRealTimers();
  ch?.dispose();
});

const guardHost: GuardHost = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath: (p) => p.replace(/\//g, '\\') };
const guard = (name: string, extra: Partial<SnapshotGuard> = {}): SnapshotGuard => ({ name, run: ['node', 'g.js'], mode: 'persistent', timeout: 1, ...extra });

function host(answer: () => unknown = () => ({ decision: 'allow' })) {
  const log: string[] = [];
  const h: GuardScriptHost = {
    open: (s, gs) => (log.push(`open ${s} ${gs.map((g) => g.name).join(',')}`), Promise.resolve()),
    ask: (_s, g, i) => (log.push(`ask ${g} ${String(i['tool'])} ${String(i['provider'])}`), Promise.resolve(answer() as never)),
    close: (s) => (log.push(`close ${s}`), Promise.resolve()),
  };
  return { h, log };
}

const reasons: string[] = [];
/** Lượt đọc một file trong project như provider thật: chuyển `guard` của quyết định vào `tool_blocked`. */
async function* readTurn(input: AgentRunInput): AsyncIterable<AgentEvent> {
  const c = { tool: 'Read', input: { file_path: 'src\\app.ts' } };
  yield { type: 'tool_call', id: 't1', name: c.tool, input: c.input };
  const d = await (input.toolGuard?.(c) ?? Promise.resolve({ decision: 'pass' as const }));
  if (d.decision === 'deny') {
    reasons.push(d.reason);
    yield { type: 'tool_blocked', id: 't1', name: c.tool, rule: d.rule, reason: d.reason, ...(d.guard ? { guard: d.guard } : {}) };
  } else yield { type: 'tool_result', id: 't1', ok: true, summary: 'ok' };
  yield* reply('xong');
}

const setup = (guards: readonly SnapshotGuard[] | null, o: StubOptions = {}) => {
  ch = chatHarness({ guardHost, ...(guards ? { snapshotSources: { guards: () => Promise.resolve(guards) } } : {}), ...o });
  ch.fake.push(readTurn, readTurn);
  return ch;
};
const blocked = () => ch.committed.filter((e) => e.type === 'tool_blocked').map((e) => e.payload);

describe('kernel/runner — guard script của session (T-06-23)', () => {
  it('AC-06-15: guard trong snapshot deny → agent nhận lý do, event tool_blocked có tên guard; mở / đóng theo từng lần chạy', async () => {
    const { h, log } = host(() => ({ decision: 'deny', reason: 'dữ liệu khách hàng' }));
    setup([guard('no-data', { source: 'app' })], { guardScripts: h });
    reasons.length = 0;
    const s = await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(reasons).toEqual(['dữ liệu khách hàng']);
    expect(blocked()).toEqual([expect.objectContaining({ tool: 'Read', rule: 'guard', guard: 'no-data', reason: 'dữ liệu khách hàng' })]);
    expect(log).toEqual([`open ${s.id} no-data#1`, 'ask no-data#1 Read fake', `close ${s.id}`]);
    await ch.submit(s.id, 'nữa');
    await ch.settle();
    expect(log.slice(3)).toEqual([`open ${s.id} no-data#1`, 'ask no-data#1 Read fake', `close ${s.id}`]);
  });

  it('02 §7.1: hạn của hook = tổng timeout mọi guard + biên; không có guard → để provider dùng mặc định', async () => {
    const seen: (number | undefined)[] = [];
    const turn = (input: AgentRunInput) => (seen.push(input.toolGuardTimeoutSec), readTurn(input));
    setup([guard('slow', { source: 'app', timeout: 10 }), guard('fast', { source: 'app', timeout: 1, match: { tools: ['Bash'] } })], { guardScripts: host().h });
    ch.fake.push(turn);
    const s = await ch.create('một', { projectId: PROJECT_ID });
    await ch.settle();
    for (const text of ['hai', 'ba']) {
      await ch.submit(s.id, text);
      await ch.settle();
    }
    ch.dispose();
    setup([]);
    ch.fake.push(turn);
    const t = await ch.create('một', { projectId: PROJECT_ID });
    await ch.settle();
    for (const text of ['hai', 'ba']) {
      await ch.submit(t.id, text);
      await ch.settle();
    }
    // (10 + 2) + (1 + 2) + 15: mỗi guard kèm biên lõi chờ host, cộng biên của hook.
    expect(seen).toEqual([30, undefined]);
  });

  it('AC-06-16, INV-14: guard trả sai định dạng → tool bị chặn; guard allow → tool chạy, không có tool_blocked', async () => {
    setup([guard('g', { source: 'app' })], { guardScripts: host(() => 'không phải verdict').h });
    await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(blocked()).toEqual([expect.objectContaining({ rule: 'guard', guard: 'g' })]);
    ch.dispose();
    setup([guard('g', { source: 'app' })], { guardScripts: host().h });
    await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(blocked()).toEqual([]);
  });

  it('INV-14: snapshot không ghi guard → áp guard cấp app hiện hành; không nối được → chặn', async () => {
    const appGuards: GuardDef[] = [guard('app')];
    const { h, log } = host();
    setup(null, { guardScripts: h, appGuards });
    await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(log[1]).toBe('ask app#1 Read fake');
    ch.dispose();
    setup(null, { guardScripts: h, appGuards: null });
    await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(blocked()).toEqual([expect.objectContaining({ rule: 'guard' })]);
  });

  it('NFR-05: huỷ khi bước treo → guard đóng đúng hạn 10 s, không chờ bước trả về', async () => {
    const { h, log } = host();
    let hung = () => {};
    const atHang = new Promise<void>((r) => (hung = r));
    let release = () => {};
    setup([guard('g', { source: 'app' })], {
      guardScripts: h,
      agentStep: { ...TEST_AGENT_STEP, async run(ctx) {
        const res = await TEST_AGENT_STEP.run(ctx);
        await new Promise<void>((r) => { release = r; hung(); });
        return res;
      } },
    });
    const s = await ch.create('đọc', { projectId: PROJECT_ID });
    await atHang;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await ch.call('session.cancel', { sessionId: s.id });
    vi.advanceTimersByTime(CANCEL_DEADLINE_MS - 1);
    expect(log).not.toContain(`close ${s.id}`);
    vi.advanceTimersByTime(1);
    expect(log).toContain(`close ${s.id}`);
    vi.useRealTimers();
    release();
    await ch.settle();
  });

  const DIFF: TrustDiff = { projectId: PROJECT_ID, added: [{ kind: 'guard.run', name: 'g', run: 'node g.js', file: '.aidev/guards.yaml' }], changed: [], removed: [] };
  const output = (id: string) =>
    JSON.parse(ch.db.prepare('SELECT output_json AS o FROM step_runs WHERE session_id = ?').get<{ o: string }>(id)?.o ?? 'null') as Record<string, unknown>;

  it.each(['continue', 'ignore'])('INV-21: guard .aidev/ chưa tin cậy, bước khai on_fail: %s → lượt agent không chạy, host không mở, bước failed: config_error, diff trong output', async (on_fail) => {
    const ONE = WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id: 'one', title: 'One', input: { request: 'required' },
      steps: [{ id: 'plan', uses: 'agent', on_fail, with: { role: 'planner', profile: 'read-only', prompt: 'x' } }],
    });
    const { h, log } = host();
    setup([guard('g')], { guardScripts: h, guardTrust: () => DIFF, workflows: [CHAT_WORKFLOW, ONE] });
    const { session } = await ch.call<{ session: { id: string } }>('session.create', { workflowId: 'one', request: 'r', projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.fake.inputs).toEqual([]);
    expect(log.filter((l) => !l.startsWith('close'))).toEqual([]);
    expect(ch.row(session.id)).toMatchObject({ state: 'failed', stateReason: 'config_error' });
    expect(ch.committed.find((e) => e.type === 'step_finished')?.payload).toMatchObject({ state: 'failed', reason: 'config_error' });
    expect(UntrustedCommandOutputSchema.parse(output(session.id))).toEqual({ untrustedCommand: DIFF });
  });

  it('INV-21: chat gặp guard chưa tin cậy → session failed config_error, diff ghi cạnh trạng thái chat', async () => {
    setup([guard('g')], { guardScripts: host().h, guardTrust: () => DIFF });
    const s = await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.fake.inputs).toEqual([]);
    expect(ch.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'config_error' });
    expect(output(s.id)).toMatchObject({ untrustedCommand: DIFF });
  });

  it('INV-21: dấu nguồn lạ trong nguồn guard bị bỏ → vẫn phải tin cậy (chỉ `app` đúng chữ được miễn)', async () => {
    let asked = 0;
    setup([guard('g', { source: 'App' as never })], { guardScripts: host().h, guardTrust: () => (asked++, DIFF) });
    const s = await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    expect(asked).toBe(1);
    expect(ch.row(s.id).state).toBe('failed');
  });
});
