// T-12-25: lõi dùng `budget` đã lưu trong Settings (F12 R9, 02 §14.2) trên engine thật (provider-fake, DB file, gọi qua
// router): đổi trần rồi `session.create` / `session.resume` — trần đọc lại mỗi lần gọi, khớp `workflow.preview`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_DECISION_BUDGET, type AgentEvent, type AgentRunInput, type AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE = [{ provider: 'fake', model: 'fake-large' }];
const flow = (id: string, budget: string) => `schema: aidev/workflow@1
id: ${id}
title: ${id}
input:
  request: required
${budget}steps:
  - id: code
    uses: agent
    with:
      role: implementer
      profile: read-only
      prompt: "{{ session.request }}"
`;

type Budget = { tokens: number; turns: number; minutes: number | null; decisions?: { calls: number; memoryCalls: number } };
type Res = { ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string; fieldErrors?: Record<string, string> } };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** Mỗi lượt dùng 2000 token. */
const turn = (input: AgentRunInput): FakeStep[] => {
  const usage = { input: 2000, output: 0, cacheRead: 0, cacheWrite: 0 };
  const events: AgentEvent[] = [
    { type: 'text', text: 'xong' },
    { type: 'usage', scope: 'call', ...usage },
    { type: 'usage', scope: 'session_total', ...usage },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: 'xong' },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

async function boot() {
  const errors: unknown[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: turn }));
  const wfDir = tempHome('aidev wf ');
  fs.copyFileSync(path.join(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) ?? '', 'chat.yaml'), path.join(wfDir, 'chat.yaml'));
  fs.writeFileSync(path.join(wfDir, 'plain.yaml'), flow('plain', ''));
  fs.writeFileSync(path.join(wfDir, 'big.yaml'), flow('big', 'budget: { tokens: 1500000, minutes: 60 }\n'));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, providers, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const setBudget = async (budget: object) => expect(await call('command', 'settings.update', { budget })).toMatchObject({ ok: true });
  const create = (workflowId: string, budget?: object) => call('command', 'session.create', { workflowId, request: 'x', ...(budget ? { budget } : {}) });
  const created = (r: Res) => (r.output as { session: { id: string; budget: Budget } }).session;
  const preview = async (id: string) => (await call('query', 'workflow.preview', { id, params: {} })).output as { budget: Budget; budgetCap: Budget };
  const get = async (sessionId: string) => (await call('query', 'session.get', { sessionId })).output as { state: string; budget: Budget };
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await get(sessionId)).toMatchObject(state), { timeout: 8_000, interval: 20 });
  const sessions = () => engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n;
  expect(await call('command', 'settings.update', { agents: { roles: { assistant: { chain: FAKE }, implementer: { chain: FAKE } } } })).toMatchObject({ ok: true });
  return { call, setBudget, create, created, preview, get, waitState, sessions, errors, db: () => engine.services.db };
}

const OVER = (...fields: string[]) => ({
  ok: false,
  error: { code: 'validation_failed', reason: 'budget_over_cap', fieldErrors: Object.fromEntries(fields.map((f) => [`budget.${f}`, 'over_cap'])) },
});

describe('engine-host — budget theo Settings (T-12-25, F12 R9)', () => {
  it('AC-12-07 (engine): hạ trần trong Settings → workflow đặt budget vượt trần bị validation_failed, không tạo session; người đặt ≤ trần thì tạo được; nâng lại → tạo được ngay', async () => {
    const e = await boot();
    await e.setBudget({ session: { tokens: 1_000_000, turns: 100, minutes: 30 } });
    const rejected = await e.create('big');
    expect(rejected).toMatchObject(OVER('tokens', 'minutes'));
    // F02 R6b: Xem trước giữ giá trị workflow khai để UI báo vượt trần ngay, không cắt xuống trần.
    expect(await e.preview('big')).toMatchObject({ budget: { tokens: 1_500_000, turns: 100, minutes: 60 }, budgetCap: { tokens: 1_000_000, turns: 100, minutes: 30 } });
    expect(e.sessions()).toBe(0);
    // Người đặt thay từng trường; trường còn lại của workflow vẫn phải trong trần.
    expect(await e.create('big', { tokens: 900_000 })).toMatchObject(OVER('minutes'));
    expect(e.created(await e.create('big', { tokens: 900_000, minutes: 20 })).budget).toEqual({ tokens: 900_000, turns: 100, minutes: 20, decisions: DEFAULT_DECISION_BUDGET });
    expect(await e.create('plain', { tokens: 1_000_001 })).toMatchObject(OVER('tokens'));

    await e.setBudget({ session: { tokens: 3_000_000, turns: 100, minutes: 120 } });
    expect(e.created(await e.create('big')).budget).toEqual({ tokens: 1_500_000, turns: 100, minutes: 60, decisions: DEFAULT_DECISION_BUDGET });
    expect(e.errors).toEqual([]);
  }, 20_000);

  it('F12 R9: session mới lấy mặc định chat và trần session đang đặt, khớp budget / budgetCap của workflow.preview', async () => {
    const e = await boot();
    const chat = { tokens: 500_000, turns: 60, minutes: 45 };
    const session = { tokens: 5_000_000, turns: 150, minutes: 200 };
    await e.setBudget({ chat, session });
    for (const [id, want] of [['chat', chat], ['plain', session], ['big', { tokens: 1_500_000, turns: 150, minutes: 60 }]] as const) {
      const p = await e.preview(id);
      expect(p.budgetCap).toEqual(session);
      expect(p.budget).toEqual(want);
      expect(e.created(await e.create(id)).budget).toEqual({ ...want, decisions: DEFAULT_DECISION_BUDGET });
      // Trần của Xem trước cũng là trần của lệnh tạo: đúng bằng → được, hơn 1 → lỗi.
      expect(e.created(await e.create(id, { tokens: p.budgetCap.tokens })).budget.tokens).toBe(p.budgetCap.tokens);
      expect(await e.create(id, { tokens: p.budgetCap.tokens + 1 })).toMatchObject(OVER('tokens'));
    }
    expect(e.errors).toEqual([]);
  }, 20_000);

  it('INV-09 / F12 R9: resume sau budget_exceeded so với trần đang đặt lúc resume, không phải trần lúc tạo', async () => {
    const e = await boot();
    const { id } = e.created(await e.create('chat', { tokens: 1000 }));
    await e.waitState(id, { state: 'failed', stateReason: 'budget_exceeded' });
    const resume = (tokens: number) => e.call('command', 'session.resume', { sessionId: id, budget: { tokens } });

    const low = { chat: { tokens: 3000, turns: 40, minutes: null }, session: { tokens: 4000, turns: 200, minutes: 240 } };
    await e.setBudget(low);
    expect(await resume(5000)).toMatchObject(OVER('tokens'));
    expect(await e.get(id)).toMatchObject({ state: 'failed', budget: { tokens: 1000 } });
    // Nâng trần trên mặc định 2 000 000 → resume nhận ngay.
    await e.setBudget({ session: { tokens: 3_000_000, turns: 200, minutes: 240 } });
    expect(await resume(2_500_000)).toMatchObject({ ok: true });
    await e.waitState(id, { state: 'waiting', waitingFor: 'input' });
    expect((await e.get(id)).budget.tokens).toBe(2_500_000);
    expect(e.errors).toEqual([]);
  }, 20_000);

  it('AC-14-16, F12 R18 (T-14-16): decisions.callsPerSession chốt vào budget lúc tạo; đổi Settings chỉ áp cho session mới; resume tăng token giữ nguyên; session cũ không có trường này → 50', async () => {
    const e = await boot();
    const setCalls = async (callsPerSession: number) =>
      expect(await e.call('command', 'settings.update', { decisions: { callsPerSession } })).toMatchObject({ ok: true });
    await setCalls(5);
    const chat = e.created(await e.create('chat', { tokens: 1000, minutes: 60 }));
    expect(chat.budget.decisions).toEqual({ calls: 5, memoryCalls: 5 }); // `memoryCalls` không vượt `calls`
    expect(e.created(await e.create('plain')).budget.decisions).toEqual({ calls: 5, memoryCalls: 5 });
    await setCalls(1000);
    expect(e.created(await e.create('plain')).budget.decisions).toEqual({ calls: 1000, memoryCalls: 10 });

    // Session tạo trước khi có trường này: `budget_json` không có `decisions`, resume không tự chép cài đặt hiện tại vào.
    const old = e.created(await e.create('chat', { tokens: 1000, minutes: 60 }));
    for (const id of [chat.id, old.id]) await e.waitState(id, { state: 'failed', stateReason: 'budget_exceeded' });
    e.db().prepare(`UPDATE sessions SET budget_json = json_remove(budget_json, '$.decisions') WHERE id = ?`).run(old.id);
    for (const [id, decisions] of [[chat.id, { calls: 5, memoryCalls: 5 }], [old.id, DEFAULT_DECISION_BUDGET]] as const) {
      expect(await e.call('command', 'session.resume', { sessionId: id, budget: { tokens: 50_000, turns: 60, minutes: 90 } })).toMatchObject({ ok: true });
      expect((await e.get(id)).budget).toEqual({ tokens: 50_000, turns: 60, minutes: 90, decisions });
    }
    expect(e.errors).toEqual([]);
  }, 20_000);

  it('F12 R9: settings.update budget sai trần → invalid_input kèm budget_over_cap / tree_below_session, không lưu', async () => {
    const e = await boot();
    const before = (await e.call('query', 'settings.get', {})).output?.['budget'];
    const over = await e.call('command', 'settings.update', { budget: { session: { tokens: 10_000_001, turns: 200, minutes: 240 } } });
    expect(over).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'budget_over_cap' } });
    const tree = await e.call('command', 'settings.update', { budget: { tree: { tokens: 1000, turns: 10 } } });
    expect(tree).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'tree_below_session' } });
    expect((await e.call('query', 'settings.get', {})).output?.['budget']).toEqual(before);
  });
});
