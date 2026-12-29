// T-04-26, AC-04-06 (engine), F04 R2b, F09 R1: chat rảnh (`waiting(input)` sau một lượt) không phải việc "Cần bạn".
// Engine đủ registrar (service-review thật, read model, topic qua router): 3 chat chờ lượt sau + 1 session có bước
// `approval` đang chờ → `approvals.pending` đúng 1 mục, topic `approvals` `pending = 1`, `session.tree({filter: 'needs_me'})`
// không có chat, nguồn thông báo OS (event `approval_requested` có `notify: true`) chỉ có approval.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring, PushMessage } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, echoScript, type Engine, type SnapshotServices, startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE_CHAIN = { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } };
const GATE_FLOW = `schema: aidev/workflow@1
id: gate-flow
title: Duyệt
steps:
  - id: gate
    uses: approval
    with:
      title: "Duyệt thay đổi"
      show: [diff]
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot() {
  const errors: unknown[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  // Workflow `chat` dựng sẵn (thư mục `workflows/` ở gốc repo) + một workflow có bước approval.
  fs.copyFileSync(path.join(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) ?? '', 'chat.yaml'), path.join(dir, 'chat.yaml'));
  fs.writeFileSync(path.join(dir, 'gate-flow.yaml'), GATE_FLOW);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, workflowsDir: dir, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string };
    };
  expect(await call('command', 'settings.update', FAKE_CHAIN)).toMatchObject({ ok: true });
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId })).toMatchObject({ ok: true, output: state }), { timeout: 10_000, interval: 20 });
  const create = async (workflowId: string, request: string) => {
    const r = await call('command', 'session.create', { workflowId, request });
    expect(r).toMatchObject({ ok: true });
    return (r.output as { session: { id: string } }).session.id;
  };
  return { engine, call, waitState, create, errors };
}

describe('AC-04-06 (engine): chat chờ lượt sau không tính Cần bạn (T-04-26)', () => {
  it('AC-04-06, F04 R2b, F09 R1: 3 chat waiting(input) + 1 approval → approvals.pending 1 mục, topic approvals pending = 1, needs_me không có chat, chỉ approval gửi thông báo OS', async () => {
    const { engine, call, waitState, create, errors } = await boot();
    // UI kết nối từ đầu: nhận push ban đầu rồi mọi lần số đang chờ đổi.
    const pair = transportPair();
    engine.connect(pair.server);
    const approvalsPushed = () => (pair.sentToClient as PushMessage[]).filter((p) => p.topic === 'approvals')
      .flatMap((p) => p.events as { pending: number }[]).map((e) => e.pending);

    const chats: string[] = [];
    for (const text of ['xin chào 1', 'xin chào 2', 'xin chào 3']) chats.push(await create('chat', text));
    for (const id of chats) await waitState(id, { state: 'waiting', waitingFor: 'input' });
    const gate = await create('gate-flow', 'duyệt giúp');
    await waitState(gate, { state: 'waiting', waitingFor: 'approval' });

    // `approvals.pending`: đúng một mục, của session có bước approval.
    const pending = await call('query', 'approvals.pending', {});
    expect(pending).toMatchObject({ ok: true, output: { items: [{ sessionId: gate, kind: 'changes', title: 'Duyệt thay đổi' }], nextCursor: null } });
    expect((pending.output?.['items'] as unknown[]).length).toBe(1);
    // Topic `approvals`: nguồn snapshot (push ban đầu của kết nối mới) và push khi đổi đều là 1; chat không bao giờ làm tăng số.
    expect(runtimeOf(engine.services)?.review?.pending()).toBe(1);
    expect((engine.services as typeof engine.services & SnapshotServices).approvals?.snapshot()).toEqual({ type: 'approvals', pending: 1 });
    await vi.waitFor(() => expect(approvalsPushed().at(-1)).toBe(1), { timeout: 5_000, interval: 20 });
    expect(approvalsPushed()).toEqual([0, 1]);

    // `session.tree({filter: 'needs_me'})`: chỉ session duyệt, không có chat (kể cả số đếm mục Chats).
    const needsMe = await call('query', 'session.tree', { filter: 'needs_me' });
    expect(needsMe).toMatchObject({ ok: true, output: { chats: 0, loose: { roots: [{ id: gate, waitingFor: 'approval' }], nextCursor: null }, projects: [] } });
    expect((needsMe.output?.['loose'] as { roots: unknown[] }).roots).toHaveLength(1);
    // Đối chứng: không lọc thì 3 chat vẫn được đếm ở mục Chats.
    expect(await call('query', 'session.tree', {})).toMatchObject({ ok: true, output: { chats: 3 } });

    // Nguồn thông báo OS (F09 R1): event `approval_requested` có `notify: true` — chỉ một, của approval; chat không tạo thẻ.
    const db = engine.services.db;
    const requested = db.prepare(`SELECT session_id AS sessionId, payload_json AS p FROM events WHERE type = 'approval_requested' ORDER BY id`)
      .all<{ sessionId: string; p: string }>()
      .map((e) => ({ sessionId: e.sessionId, ...(JSON.parse(e.p) as { kind: string; notify: boolean }) }));
    expect(requested.filter((e) => e.notify)).toEqual([expect.objectContaining({ sessionId: gate, kind: 'changes', notify: true })]);
    expect(requested.filter((e) => chats.includes(e.sessionId))).toEqual([]);
    const marks = chats.map(() => '?').join(', ');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM approvals WHERE session_id IN (${marks})`).get<{ n: number }>(...chats)?.n).toBe(0);
    expect(errors).toEqual([]);
  });
});
