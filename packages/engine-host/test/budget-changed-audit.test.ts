// T-13-14: AC-13-13 phần `budget_changed` trên engine thật (provider-fake, DB file better-sqlite3, gọi qua router).
// (1) Chat chạm trần token (F04 R9) → "Tăng budget và tiếp tục" = `session.resume({budget})` → `budget_changed`
// `{reason: 'ask'}`. (2) Session workflow failed resumable vì lý do khác, resume với budget mới → `budget_changed`
// `{reason: 'resume'}`. Mỗi lần đúng một event, `actor=user`, `from` / `to` khớp budget trước / sau. Xuất kèm transcript
// → bản xuất có đủ hai event + transcript chat, và `audit_exported` `includeTranscripts: true`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AgentEvent, type AgentRunInput, type AuditJobEvent, type AuditKeyring, createEngineClient, DEFAULT_DECISION_BUDGET } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, type Engine, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE = [{ provider: 'fake', model: 'fake-large' }];
const FLOW = `schema: aidev/workflow@1
id: flow
title: Flow
input:
  request: required
steps:
  - id: code
    uses: agent
    with:
      role: implementer
      profile: read-only
      prompt: "LÀM: {{ session.request }}"
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const turn = (input: AgentRunInput, text: string, tokens: number): FakeStep[] => {
  const events: AgentEvent[] = [
    { type: 'text', text },
    { type: 'usage', scope: 'call', input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

/** Chat: một lượt 2000 token (vượt trần 1000). Workflow: lượt đầu lỗi `internal` (failed resumable), lượt sau xong. */
function script() {
  let flowTurns = 0;
  return (input: AgentRunInput): FakeStep[] => {
    if (!input.prompt.includes('LÀM:')) return turn(input, 'trả lời dài', 2000);
    flowTurns++;
    return flowTurns === 1 ? [{ kind: 'fail', message: 'lỗi giả', code: 'internal' }] : turn(input, 'xong', 10);
  };
}

type Res = { ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string } };
type Budget = { tokens: number; turns: number; minutes: number | null; decisions?: unknown };

function boot() {
  const errors: unknown[] = [];
  const home = tempHome();
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: script() }));
  const wfDir = tempHome('aidev wf ');
  fs.copyFileSync(path.join(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) ?? '', 'chat.yaml'), path.join(wfDir, 'chat.yaml'));
  fs.writeFileSync(path.join(wfDir, 'flow.yaml'), FLOW);
  const engine = startEngine({ aidevHome: home, keyring: RING, providers, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const get = async (sessionId: string) => (await call('query', 'session.get', { sessionId })).output as { state: string; stateReason?: string | null; budget: Budget };
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await get(sessionId)).toMatchObject(state), { timeout: 8_000, interval: 20 });
  const budgetChanged = (sessionId: string) =>
    engine.services.db
      .prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'budget_changed' AND session_id = ? ORDER BY id")
      .all<{ actor: string; p: string }>(sessionId)
      .map((r) => ({ actor: r.actor, payload: JSON.parse(r.p) as unknown }));
  return { engine, home, call, get, waitState, budgetChanged, errors };
}

async function exportVia(engine: Engine, input: object): Promise<AuditJobEvent> {
  const pair = transportPair();
  engine.connect(pair.server);
  const client = createEngineClient(pair.client);
  const got: AuditJobEvent[] = [];
  client.subscribe('audit', (evs) => got.push(...evs));
  const { jobId } = await client.call('audit.export', input as never);
  for (let i = 0; i < 200; i++) {
    const last = got.filter((e) => e.jobId === jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('export chưa xong');
}

describe('engine-host — budget_changed (T-13-14, AC-13-13)', () => {
  it('AC-13-13: tăng budget khi chat chạm trần (ask) và khi resume với budget mới (resume) → mỗi lần một budget_changed actor=user đúng from/to; xuất kèm transcript → audit_exported includeTranscripts true', async () => {
    const { engine, call, get, waitState, budgetChanged, errors } = boot();
    expect(await call('command', 'settings.update', { agents: { roles: { assistant: { chain: FAKE }, implementer: { chain: FAKE } } } })).toMatchObject({ ok: true });

    // (1) F04 R9: chat chạm trần token → failed: budget_exceeded; "Tăng budget và tiếp tục".
    const c = await call('command', 'session.create', { workflowId: 'chat', request: 'xin chào', budget: { tokens: 1000 } });
    expect(c).toMatchObject({ ok: true });
    const chat = (c.output as { session: { id: string } }).session.id;
    await waitState(chat, { state: 'failed', stateReason: 'budget_exceeded' });
    // `decisions` chốt lúc tạo (T-14-16) đi kèm `from` / `to`: resume chỉ tăng token / lượt / phút, không làm mất nó.
    const chatFrom = (await get(chat)).budget;
    expect(chatFrom.decisions).toEqual(DEFAULT_DECISION_BUDGET);
    expect(chatFrom.tokens).toBe(1000);
    expect(budgetChanged(chat)).toEqual([]);
    expect(await call('command', 'session.resume', { sessionId: chat, budget: { tokens: 5000 } })).toMatchObject({ ok: true });
    await waitState(chat, { state: 'waiting', waitingFor: 'input' });
    expect((await get(chat)).budget).toEqual({ ...chatFrom, tokens: 5000 });
    expect(budgetChanged(chat)).toEqual([{ actor: 'user', payload: { from: chatFrom, to: { ...chatFrom, tokens: 5000 }, reason: 'ask' } }]);

    // (2) Resume với budget mới: session workflow failed resumable vì lỗi khác → reason 'resume'.
    const w = await call('command', 'session.create', { workflowId: 'flow', request: 'sửa lỗi', budget: { turns: 10 } });
    expect(w).toMatchObject({ ok: true });
    const flow = (w.output as { session: { id: string } }).session.id;
    await waitState(flow, { state: 'failed' });
    const flowRow = await get(flow);
    expect(flowRow.stateReason).not.toBe('budget_exceeded');
    const flowFrom = flowRow.budget;
    expect(flowFrom.turns).toBe(10);
    const to = { ...flowFrom, turns: flowFrom.turns + 5 };
    expect(await call('command', 'session.resume', { sessionId: flow, budget: { turns: to.turns } })).toMatchObject({ ok: true });
    await waitState(flow, { state: 'succeeded' });
    expect((await get(flow)).budget).toEqual(to);
    expect(budgetChanged(flow)).toEqual([{ actor: 'user', payload: { from: flowFrom, to, reason: 'resume' } }]);

    // Xuất kèm transcript: đủ hai budget_changed + transcript lượt chat; audit_exported includeTranscripts true.
    const file = path.join(tempHome('aidev out '), 'audit.jsonl');
    const filter = { types: ['budget_changed'] };
    const last = await exportVia(engine, { path: file, filter, includeTranscripts: true });
    expect(last).toMatchObject({ state: 'done', result: { path: file, count: 2, auditRecorded: true } });
    const rows = fs.readFileSync(file, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    const evRows = rows.filter((r) => r['kind'] === 'event');
    expect(evRows.map((r) => [r['type'], r['sessionId'], r['actor'], (r['payload'] as { reason: string }).reason])).toEqual([
      ['budget_changed', chat, 'user', 'ask'],
      ['budget_changed', flow, 'user', 'resume'],
    ]);
    expect(rows.some((r) => r['kind'] === 'transcript' && r['sessionId'] === chat)).toBe(true);
    const exported = engine.services.db
      .prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'audit_exported'")
      .all<{ actor: string; p: string }>();
    expect(exported).toHaveLength(1);
    expect(exported[0]?.actor).toBe('user');
    expect(JSON.parse(exported[0]?.p ?? '{}')).toEqual({ filter, count: 2, includeTranscripts: true });
    expect(errors).toEqual([]);
  }, 20_000);
});
