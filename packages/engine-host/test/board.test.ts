// T-17-16, T-17-54: bảng việc nối vào engine thật (F17 R2b, R3, R31): DB thật, cài đặt thật, khoá do main cất.
import { TEST_KEYRING } from '@aidev/kernel/testing';
import type { StationKeyRequest } from '@aidev/contracts';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine, stationKeyChannel } from '../src/index.ts';
import { HELLO, fakeStation, json } from '../../services/board/test/station.ts';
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

describe('T-17-54: ghép project trên engine và DB thật (R3, AC-17-24)', () => {
  const [P, Q, WEB, NEW] = ['P', 'Q', 'W', 'N'].map((c) => `01J0000000000000000000000${c}`) as [string, string, string, string];
  async function setup() {
    const seen: string[] = [];
    const hold = { until: Promise.resolve() };
    const station = await fakeStation((r, res) => {
      if (r.path === '/v1/hello') return json(res, HELLO);
      seen.push(r.path);
      void hold.until.then(() => json(res, r.path === '/v1/commands' ? { ok: true, seq: 1, createdId: NEW } : [{ id: WEB, key: 'WEB', name: 'web', repoUrl: 'https://git.example.test/a/web' }]));
    });
    const { pem, fingerprint } = station.cert;
    const home = joinedHome({ address: station.address, cert: { pem, fingerprint } });
    const start = () => (engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined), workflowsDir: null }));
    const { db } = start().services;
    for (const id of [P, Q]) {
      db.prepare('INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, ?, ?, 0, ?)')
        .run(id, id, `/${id}`, JSON.stringify({ remote: 'git@git.example.test:a/web.git', baseBranch: 'main', settings: { namespace: 'nhom' } }));
    }
    const send = (kind: string, name: string, input: object) => engine?.dispatch({ apiVersion: 1, id: 'x', kind, name, input } as never);
    const link = (target: object | null, projectId = P) => send('command', 'board.linkProject', { projectId, target });
    const projects = async (projectId = P) => (await send('query', 'board.projects', { projectId }) as unknown as { output: object }).output;
    const audit = () => engine?.services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'board_station_changed' ORDER BY id").all<{ p: string }>().map((e) => JSON.parse(e.p) as object);
    const restart = async () => (await engine?.close(), start());
    return { station, seen, hold, send, link, projects, audit, restart, close: station.close };
  }

  it('ghép với project có sẵn → còn sau khi mở lại app, không đụng cấu hình khác hay project khác; bỏ ghép thì hết', async () => {
    const t = await setup();
    expect(await t.projects()).toMatchObject({ linkedId: null, suggestedId: WEB });
    expect(await t.link({ stationProjectId: WEB })).toMatchObject({ ok: true });
    await t.restart();
    expect([await t.projects(), await t.projects(Q)]).toMatchObject([{ linkedId: WEB }, { linkedId: null, suggestedId: WEB }]);
    const list = await t.send('query', 'projects.list', {});
    expect(list).toMatchObject({ output: { items: [{ project: { id: P, settings: { board: { stationProjectId: WEB }, namespace: 'nhom' } } }, { project: { id: Q, settings: { board: null } } }] } });
    expect(await t.link(null)).toMatchObject({ ok: true });
    await t.restart();
    expect(await t.projects()).toMatchObject({ linkedId: null, suggestedId: WEB });
    expect(t.audit()).toEqual([{ change: 'project_linked', projectId: P, stationProjectId: WEB }, { change: 'project_unlinked', projectId: P }]);
    await t.close();
  });

  it('tạo mới trên trạm → ghép với mã trạm vừa cấp; sửa cấu hình project sau đó không làm mất phần ghép', async () => {
    const t = await setup();
    expect(await t.link({ newKey: 'NEW', name: 'mới' })).toMatchObject({ ok: true });
    expect(await t.send('command', 'project.update', { projectId: P, settings: { namespace: 'khac' } })).toMatchObject({ ok: true, output: { project: { settings: { namespace: 'khac', board: { stationProjectId: NEW } } } } });
    await t.close();
  });

  it('project vừa bị gỡ khỏi app trong lúc chờ trạm → không ghép, không ghi audit; project đã gỡ thì không hỏi trạm', async () => {
    const t = await setup();
    // Lần hỏi thăm lúc mở app cũng hỏi danh sách project: để nó xong trước.
    await vi.waitFor(async () => expect(await t.send('query', 'board.status', {})).toMatchObject({ output: { connection: 'online' } }));
    t.seen.length = 0;
    let release = (): void => undefined;
    t.hold.until = new Promise((done) => (release = done));
    const linking = t.link({ stationProjectId: WEB });
    await vi.waitFor(() => expect(t.seen).toEqual(['/v1/projects']));
    expect(await t.send('command', 'project.remove', { projectId: P })).toMatchObject({ ok: true });
    release();
    expect(await linking).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    expect(await t.link({ stationProjectId: WEB })).toMatchObject({ error: { reason: 'project_not_found' } });
    expect([t.seen, t.audit()]).toEqual([['/v1/projects'], []]);
    expect(engine?.services.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(P)?.s).not.toContain(WEB);
    await t.close();
  });
});
