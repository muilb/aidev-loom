// T-17-16: bảng việc nối vào engine thật (F17 R2b, R31): DB thật, cài đặt thật, khoá do main cất.
import { TEST_KEYRING } from '@aidev/kernel/testing';
import type { StationKeyRequest } from '@aidev/contracts';
import { createServer } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { type Engine, startEngine, stationKeyChannel } from '../src/index.ts';
import { sessionPort, workflowPort } from '../src/board.ts';
import { joinedHome } from './helpers.ts';

const KEY = `aidst_${'ab'.repeat(32)}`;
let engine: Engine | undefined;
afterEach(() => engine?.close());

it('ngắt trạm trên DB thật: xoá khoá ở main và danh tính, giữ chứng chỉ; settings.update không ghi được chứng chỉ', async () => {
  const cert = { pem: 'x', fingerprint: 'a'.repeat(64) };
  const sent: StationKeyRequest[] = [];
  const key = stationKeyChannel(KEY, (m) => {
    sent.push(m);
    queueMicrotask(() => key.onResult({ type: 'station_key', requestId: m.requestId, ok: true }));
  });
  engine = startEngine({ aidevHome: joinedHome({ cert, level: 0 }), keyring: TEST_KEYRING, stationKey: key, workflowsDir: null });
  const call = (kind: string, name: string, input: unknown = {}) => engine?.dispatch({ apiVersion: 1, id: 'x', kind, name, input } as never);
  expect(await call('query', 'board.status')).toMatchObject({ ok: true, output: { connection: 'connecting', unsent: 0 } });
  expect(await call('command', 'settings.update', { board: { cert } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
  expect(await call('command', 'settings.update', { board: { maxSessions: 2 } })).toMatchObject({ ok: true });
  expect(await call('command', 'board.leave', { confirmed: true })).toMatchObject({ ok: true });
  expect(sent.map((m) => m.key)).toEqual([null]);
  expect(await call('query', 'settings.get')).toMatchObject({ output: { board: { joined: null, cert, level: 0, maxSessions: 2 } } });
  expect(await call('query', 'board.status')).toMatchObject({ output: { connection: 'not_joined' } });
});

it('đổi địa chỉ trạm ở settings.update → engine nối tới địa chỉ mới ngay', async () => {
  let calls = 0;
  const server = createServer((socket) => (calls++, socket.destroy()));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const home = joinedHome({ address: 'https://127.0.0.1:1', cert: { pem: 'x', fingerprint: 'a'.repeat(64) } });
  engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined), workflowsDir: null });
  const address = `https://127.0.0.1:${(server.address() as { port: number }).port}`;
  await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name: 'settings.update', input: { board: { address } } } as never);
  await vi.waitFor(() => expect(calls).toBe(1));
  server.close();
});

it.each([
  ['trusted', 'agent', 'trusted', null], ['trusted', 'agent', 'untrusted', 'workflow_untrusted'], ['needs_retrust', 'agent', 'not_required', 'project_untrusted'],
  ['untrusted', 'check', 'not_required', 'project_untrusted'], ['untrusted', 'agent', 'not_required', null],
])('AC-17-06: project %s, bước %s, workflow %s → %s', async (project, uses, trust, blocked) => {
  const workflow = { source: 'project', hash: 'a'.repeat(64) };
  const port = workflowPort((raw) => {
    const { id, name } = raw as { id: string; name: string };
    const output = name === 'projects.list' ? { items: [{ project: { id: 'p', trust: { state: project } } }] } : { workflow: { ...workflow, configSha: null }, trust, steps: [{ uses }] };
    return Promise.resolve({ apiVersion: 1, id, ok: true, output } as never);
  });
  expect(await port('p', 'fix', null)).toEqual({ version: workflow, blocked });
});

it('bản workflow lấy từ engine thật giống bản `workflow.preview` trả; workflow không có thì báo thiếu', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const port = workflowPort(engine.dispatch);
  const seen = await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'workflow.preview', input: { id: 'implement', projectId: P } });
  const { workflow } = (seen as unknown as { output: { workflow: { source: string; hash: string } } }).output;
  expect(await port(P, 'implement', null)).toMatchObject({ version: { source: 'built-in', hash: workflow.hash } });
  expect(await port(P, 'khong-co', null)).toEqual({ version: null, blocked: 'workflow_missing' });
});

it('AC-17-22: cổng tạo session đọc tham số duyệt plan từ `implement` thật; lỗi của `session.create` giữ nguyên mã', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const port = sessionPort(engine.dispatch, () => 1);
  expect([await port.hasPlanApproval(P, 'implement', null), await port.hasPlanApproval(P, 'chat', null)]).toEqual([true, false]);
  await expect(port.hasPlanApproval(P, 'khong-co', null)).rejects.toMatchObject({ error: { reason: 'workflow_not_found' } });
  const expectedWorkflow = { source: 'built-in' as const, hash: '0'.repeat(64) };
  await expect(port.create({ workflowId: 'chat', projectId: P, title: 'Việc', request: 'x', expectedWorkflow }, null)).rejects.toMatchObject({ error: { code: 'conflict', reason: 'workflow_changed' } });
});

it('R23: lần sửa → xem bản workflow ở commit của session trước và tạo bằng `session.fork`, `params` thay cả bộ', async () => {
  const seen: [string, unknown][] = [];
  const workflow = { steps: [{ uses: 'agent' }], params: { approvePlan: { type: 'boolean' } } };
  const replies: Record<string, unknown> = {
    'workflow.trustInfo': { workflow, file: { sha256: 'f'.repeat(64) }, state: 'untrusted' },
    'projects.list': { items: [] }, 'session.fork': { session: { id: 'S2' } },
  };
  const dispatch = (raw: unknown) => {
    const { id, name, input } = raw as { id: string; name: string; input: unknown };
    seen.push([name, input]);
    return Promise.resolve({ apiVersion: 1, id, ok: true, output: replies[name] } as never);
  };
  expect(await workflowPort(dispatch)('p', 'implement', 'S1')).toEqual({ version: { source: 'project', hash: 'f'.repeat(64) }, blocked: 'workflow_untrusted' });
  const port = sessionPort(dispatch, () => 1);
  expect(await port.hasPlanApproval('p', 'implement', 'S1')).toBe(true);
  const input = { workflowId: 'implement', title: 'Việc', request: 'x', params: {}, budget: { tokens: 5 }, expectedWorkflow: { source: 'project' as const, hash: 'f'.repeat(64) } };
  expect(await port.create({ projectId: 'p', ...input }, 'S1')).toBe('S2');
  expect(seen).toEqual([
    ['workflow.trustInfo', { projectId: 'p', id: 'implement', forkFrom: 'S1' }], ['workflow.trustInfo', { projectId: 'p', id: 'implement', forkFrom: 'S1' }],
    ['session.fork', { sessionId: 'S1', ...input }],
  ]);
});

it.each([['workflow_not_found', null], ['state', 'not_ready'], ['workflow_invalid', 'workflow_invalid'], ['fork_needs_worktree', 'fork_lost'], ['base_unavailable', 'fork_lost']])(
  'R23: đọc workflow ở commit của session trước báo %s → %s', async (reason, blocked) => {
    const port = workflowPort((raw) => {
      const { id, name } = raw as { id: string; name: string };
      if (name === 'workflow.trustInfo') return Promise.resolve({ apiVersion: 1, id, ok: false, error: { code: 'conflict', message: 'x', reason } } as never);
      const output = name === 'workflow.get' ? { workflow: { steps: [{ uses: 'agent' }] }, source: 'built-in', hash: 'b'.repeat(64) } : { items: [{ project: { id: 'p', trust: { state: 'trusted' } } }] };
      return Promise.resolve({ apiVersion: 1, id, ok: true, output } as never);
    });
    expect(await port('p', 'implement', 'S1')).toEqual(blocked === 'fork_lost' ? blocked : { version: blocked === null ? { source: 'built-in', hash: 'b'.repeat(64) } : null, blocked });
  });
