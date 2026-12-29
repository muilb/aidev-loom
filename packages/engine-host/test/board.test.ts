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
  let login = true;
  const port = workflowPort((raw) => {
    const { id, name } = raw as { id: string; name: string };
    const output = name === 'projects.list' ? { items: [{ project: { id: 'p', trust: { state: project } } }] } : { workflow: { ...workflow, configSha: null }, trust, steps: [{ uses }], agents: [{ selected: login ? {} : null }] };
    return Promise.resolve({ apiVersion: 1, id, ok: true, output } as never);
  });
  expect(await port('p', 'fix')).toEqual({ version: workflow, blocked, agentReady: true });
  login = false;
  expect(await port('p', 'fix')).toEqual({ version: workflow, blocked, agentReady: false });
});

it('bản workflow lấy từ engine thật giống bản `workflow.preview` trả; workflow không có thì báo thiếu', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const port = workflowPort(engine.dispatch);
  const seen = await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'workflow.preview', input: { id: 'implement', projectId: P } });
  const { workflow } = (seen as unknown as { output: { workflow: { source: string; hash: string } } }).output;
  expect(await port(P, 'implement')).toMatchObject({ version: { source: 'built-in', hash: workflow.hash } });
  expect(await port(P, 'khong-co')).toEqual({ version: null, blocked: 'workflow_missing', agentReady: false });
});

it('AC-17-22: cổng tạo session đọc tham số duyệt plan từ `implement` thật; lỗi của `session.create` giữ nguyên mã', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const port = sessionPort(engine.dispatch, () => 1);
  expect([await port.hasPlanApproval(P, 'implement'), await port.hasPlanApproval(P, 'chat')]).toEqual([true, false]);
  await expect(port.hasPlanApproval(P, 'khong-co')).rejects.toMatchObject({ error: { reason: 'workflow_not_found' } });
  const expectedWorkflow = { source: 'built-in' as const, hash: '0'.repeat(64) };
  await expect(port.create({ workflowId: 'chat', projectId: P, title: 'Việc', request: 'x', expectedWorkflow })).rejects.toMatchObject({ error: { code: 'conflict', reason: 'workflow_changed' } });
});

it('AC-17-09: "Dừng hết" trên engine thật huỷ session từ thẻ đang chạy và đang xếp hàng, giữ session chờ duyệt và session khác', async () => {
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined) });
  const P = '01J0000000000000000000000P';
  const hash = 'a'.repeat(64);
  const { db } = engine.services;
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const call = (name: string, input: object) => engine?.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name, input } as never);
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 0)").run(hash, JSON.stringify({ workflow: { version: 1, id: 'thu', title: 'Thử', steps: [{ id: 'a', title: 'A', uses: 'check', with: { commands: [] } }] }, source: 'built-in' }));
  const ids = ['running', 'queued', 'waiting', 'running'].map((state, i) => {
    const id = `01J000000000000000000000S${i}`;
    db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'Việc', '{}', ?, 1, 1)").run(id, i + 1, hash, state);
    if (i < 3) db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES (?, ?, ?, ?, 1, 0)').run(id, id, P, id);
    return id;
  });
  expect(await call('board.stopAll', { confirmed: true })).toMatchObject({ ok: true, output: { cancelled: 2 } });
  expect(ids.map((id) => db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state)).toEqual(['cancelled', 'cancelled', 'waiting', 'running']);
});

it('AC-17-08: tạm dừng còn sau khi mở lại app; "Nhận tiếp" thì hết', async () => {
  const home = joinedHome();
  const run = async (name?: string) => {
    engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined) });
    if (name) await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name, input: {} } as never);
    const got = await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'settings.get', input: {} } as never);
    const { board } = (got as unknown as { output: { board: object } }).output;
    await engine.close();
    engine = undefined;
    return board;
  };
  expect(await run('board.pause')).toMatchObject({ paused: true, resumedAt: null });
  expect(await run()).toMatchObject({ paused: true });
  expect(await run('board.resume')).toMatchObject({ paused: false, resumedAt: expect.any(Number) as number });
});
