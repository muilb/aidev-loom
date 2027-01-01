// T-17-16, T-17-54: bảng việc nối vào engine thật (F17 R2b, R3, R31): DB thật, cài đặt thật, khoá do main cất.
import { TEST_KEYRING } from '@aidev/kernel/testing';
import { commitOf, createGitClient, type GitClient } from '@aidev/adapter-git';
import type { StationKeyRequest } from '@aidev/contracts';
import { createServer } from 'node:net';
import { createLayeredCatalog, createWorkflowCatalog } from '@aidev/service-workflow-catalog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine, stationKeyChannel } from '../src/index.ts';
import { HELLO, fakeStation, json } from '../../services/station-link/test/station.ts';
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
  await vi.waitFor(() => expect(calls).toBe(1), { timeout: 10_000 });
  server.close();
});

it.each([
  ['trusted', 'agent', 'trusted', null], ['trusted', 'agent', 'untrusted', 'workflow_untrusted'], ['needs_retrust', 'agent', 'not_required', 'project_untrusted'],
  ['untrusted', 'check', 'not_required', 'project_untrusted'], ['untrusted', 'agent', 'not_required', null],
])('AC-17-06: project %s, bước %s, workflow %s → %s', async (project, uses, trust, blocked) => {
  const workflow = { source: 'project', hash: 'a'.repeat(64) };
  let agent: object = { selected: {} };
  const port = workflowPort((raw) => {
    const { id, name } = raw as { id: string; name: string };
    const output = name === 'projects.list' ? { items: [{ project: { id: 'p', trust: { state: project } } }] } : { workflow: { ...workflow, configSha: null }, trust, steps: [{ uses }], agents: [{ selected: {} }, agent] };
    return Promise.resolve({ apiVersion: 1, id, ok: true, output } as never);
  });
  expect(await port('p', 'fix', null, 'S')).toEqual({ version: workflow, blocked, params: {}, agentReady: true });
  agent = { selected: null };
  expect(await port('p', 'fix', null, 'S')).toEqual({ version: workflow, blocked, params: {}, agentReady: false });
  // T-06-70: vai trò chỉ dùng ở bước bỏ qua được thì thẻ vẫn tự chạy, như `session.create`.
  agent = { selected: null, optional: true };
  expect(await port('p', 'fix', null, 'S')).toEqual({ version: workflow, blocked, params: {}, agentReady: true });
});

it('R11: nhiều chỗ hỏi cùng lúc → dùng chung lần tra, mỗi ref đọc một lần; workflow đổi giữa chừng thì ai hỏi sau đó cũng thấy bản mới', async () => {
  let hash = 'a'.repeat(64);
  let reads = 0;
  const looks: (() => void)[] = [];
  const git = { run: () => (reads++, Promise.resolve({ exitCode: 0, stdout: 'c'.repeat(40) })) } as unknown as GitClient;
  const port = workflowPort(async (raw) => {
    const { id, name } = raw as { id: string; name: string };
    await commitOf(git, 'r', 'HEAD');
    const output = name === 'projects.list' ? { items: [] } : { workflow: { source: 'project', hash, configSha: null }, trust: 'trusted', steps: [], agents: [] };
    if (name === 'workflow.preview') await new Promise<void>((go) => looks.push(go));
    return { apiVersion: 1, id, ok: true, output } as never;
  });
  const first = port('p', 'fix', null, 'S');
  await vi.waitFor(() => expect(looks).toHaveLength(1));
  hash = 'b'.repeat(64);
  const later = [port('p', 'fix', null, 'S'), port('p', 'fix', null, 'S'), port('p', 'fix', null, 'S')];
  looks[0]?.();
  expect(await first).toMatchObject({ version: { hash: 'a'.repeat(64) } });
  await vi.waitFor(() => expect(looks).toHaveLength(2));
  looks[1]?.();
  for (const answer of await Promise.all(later)) expect(answer).toMatchObject({ version: { hash: 'b'.repeat(64) } });
  expect([looks.length, reads]).toEqual([2, 2]);

  hash = 'c'.repeat(64);
  const last = port('p', 'fix', null, 'S');
  await vi.waitFor(() => expect(looks).toHaveLength(3));
  looks[2]?.();
  expect(await last).toMatchObject({ version: { hash: 'c'.repeat(64) } });
});

/** Tra workflow qua danh mục thật và git giả: mỗi lần đọc chạy `commands` lệnh nối nhau, mỗi lệnh lâu `takes.ms`. */
function slowGitPort(takes: { ms: number }, commands: number) {
  const ran = { reads: 0 };
  const git = createGitClient({
    gitPath: 'git', emptyHooksDir: 'hooks',
    runner: {
      // Như runner thật: lệnh đứng thì bị dừng khi hết hạn của chính nó.
      run: async (req) => {
        const late = takes.ms > req.timeoutMs;
        if (takes.ms > 0) await new Promise((ok) => setTimeout(ok, Math.min(takes.ms, req.timeoutMs)));
        return { outcome: late ? 'timeout' : 'exited', exitCode: late ? null : 0, stdout: '', stderr: '' } as never;
      },
      runShell: () => Promise.reject(new Error('không dùng')),
    },
  });
  const read = async () => {
    ran.reads++;
    for (let i = 0; i < commands; i++) await git.run('r', ['cat-file', '--batch']);
    return { files: [], skipped: [] };
  };
  const catalog = createLayeredCatalog(createWorkflowCatalog({ source: { builtIns: () => [] } }), {
    projectInSessions: true, project: { configSha: () => Promise.resolve('c'.repeat(40)), read },
  });
  const port = workflowPort(async (raw) => {
    const { id, name } = raw as { id: string; name: string };
    if (name === 'workflow.preview') await catalog.view('p');
    const output = name === 'projects.list' ? { items: [] } : { workflow: { source: 'built-in', hash: 'a'.repeat(64), configSha: null }, trust: 'not_required', steps: [], agents: [] };
    return { apiVersion: 1, id, ok: true, output } as never;
  });
  return { port, ran };
}

describe('T-17-70: một lần tra workflow quá 30 giây', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const unreadable = { version: null, blocked: 'workflow_invalid', params: {}, agentReady: false };

  it('một lệnh git đứng → báo không đọc được; hỏi lại thì tra lại từ đầu, không chờ lệnh cũ', async () => {
    const takes = { ms: 3_600_000 };
    const { port, ran } = slowGitPort(takes, 1);
    let first: unknown;
    void port('p', 'fix', null, 'S').then((v) => (first = v));
    await vi.advanceTimersByTimeAsync(29_000);
    expect([first, ran.reads]).toEqual([undefined, 1]);
    await vi.advanceTimersByTimeAsync(1100);
    expect(first).toEqual(unreadable);
    takes.ms = 0;
    expect(await port('p', 'fix', null, 'S')).toMatchObject({ version: { source: 'built-in' } });
    expect([ran.reads, vi.getTimerCount()]).toEqual([2, 0]);
  });

  it('hai lệnh git, mỗi lệnh 20 giây, không lệnh nào quá hạn → vẫn báo không đọc được ở giây 30, không chờ tới giây 40', async () => {
    const { port } = slowGitPort({ ms: 20_000 }, 2);
    let first: unknown;
    void port('p', 'fix', null, 'S').then((v) => (first = v));
    await vi.advanceTimersByTimeAsync(29_900);
    expect(first).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(first).toEqual(unreadable);
  });
});

it('bản workflow lấy từ engine thật giống bản `workflow.preview` trả; workflow không có thì báo thiếu', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const port = workflowPort(engine.dispatch);
  const seen = await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'workflow.preview', input: { id: 'implement', projectId: P } });
  const { workflow } = (seen as unknown as { output: { workflow: { source: string; hash: string } } }).output;
  expect(await port(P, 'implement', null, 'S')).toMatchObject({ version: { source: 'built-in', hash: workflow.hash } });
  expect(await port(P, 'khong-co', null, 'S')).toEqual({ version: null, blocked: 'workflow_missing', params: {}, agentReady: false });
});

it('AC-17-22: tham số duyệt plan của thẻ đọc từ `implement` thật; lỗi của `session.create` giữ nguyên mã', async () => {
  const P = '01J0000000000000000000000P';
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING });
  engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const flow = workflowPort(engine.dispatch);
  const params = async (id: string, size: 'S' | 'M') => ((await flow(P, id, null, size)) as { params: object }).params;
  expect([await params('implement', 'M'), await params('implement', 'S'), await params('chat', 'M')]).toEqual([{ approvePlan: true }, {}, {}]);
  expect(await flow(P, 'khong-co', null, 'M')).toMatchObject({ version: null, blocked: 'workflow_missing' });
  const port = sessionPort(engine.dispatch, () => 1, { ids: () => [], stopStarting: () => undefined });
  const expectedWorkflow = { source: 'built-in' as const, hash: '0'.repeat(64) };
  await expect(port.create({ workflowId: 'chat', projectId: P, title: 'Việc', request: 'x', expectedWorkflow }, null, null)).rejects.toMatchObject({ error: { code: 'conflict', reason: 'workflow_changed' } });
});

it('AC-17-09, AC-17-45: "Dừng hết" trên engine thật huỷ session từ thẻ và session sửa theo góp ý đang chạy, đang xếp hàng; giữ session chờ duyệt và session khác', async () => {
  engine = startEngine({ aidevHome: joinedHome(), keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined) });
  const P = '01J0000000000000000000000P';
  const hash = 'a'.repeat(64);
  const { db } = engine.services;
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P, 'p', '/p');
  const call = (name: string, input: object) => engine?.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name, input } as never);
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 0)").run(hash, JSON.stringify({ workflow: { version: 1, id: 'thu', title: 'Thử', steps: [{ id: 'a', title: 'A', uses: 'check', with: { commands: [] } }] }, source: 'built-in' }));
  const ids = ['running', 'queued', 'waiting', 'running', 'running', 'waiting'].map((state, i) => {
    const id = `01J000000000000000000000S${i}`;
    db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'Việc', '{}', ?, 1, 1)").run(id, i + 1, hash, state);
    if (i < 3) db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES (?, ?, ?, ?, 1, 0)').run(id, id, P, id);
    return id;
  });
  for (const id of ids.slice(4)) db.prepare("INSERT INTO pr_feedback_given (session_id, pr_url, remote_id, content_hash) VALUES (?, 'https://github.com/acme/web/pull/1', '', '')").run(id);
  const status = await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'query', name: 'board.status', input: {} });
  expect(status).toMatchObject({ output: { runningSessions: 3, waitingSessions: 2 } });
  expect(await call('board.stopAll', { confirmed: true })).toMatchObject({ ok: true, output: { cancelled: 3 } });
  expect(ids.map((id) => db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state)).toEqual(['cancelled', 'cancelled', 'waiting', 'running', 'cancelled', 'waiting']);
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

it('R23: lần sửa → xem bản workflow ở commit của session trước và tạo bằng `session.fork`, `params` thay cả bộ', async () => {
  const seen: [string, unknown][] = [];
  const workflow = { steps: [{ uses: 'agent' }], params: { approvePlan: { type: 'boolean' } } };
  const replies: Record<string, unknown> = {
    'workflow.trustInfo': { workflow, file: { sha256: 'f'.repeat(64) }, state: 'untrusted' },
    'workflow.preview': { agents: [{ selected: null }] }, 'projects.list': { items: [] }, 'session.fork': { session: { id: 'S2' } },
  };
  const dispatch = (raw: unknown) => {
    const { id, name, input } = raw as { id: string; name: string; input: unknown };
    seen.push([name, input]);
    return Promise.resolve({ apiVersion: 1, id, ok: true, output: replies[name] } as never);
  };
  expect(await workflowPort(dispatch)('p', 'implement', 'S1', 'M')).toEqual({ version: { source: 'project', hash: 'f'.repeat(64) }, blocked: 'workflow_untrusted', params: { approvePlan: true }, agentReady: false });
  const port = sessionPort(dispatch, () => 1, { ids: () => [], stopStarting: () => undefined });
  // Agent được xét với đúng tham số của thẻ.
  expect(seen.find(([name]) => name === 'workflow.preview')?.[1]).toEqual({ id: 'implement', projectId: 'p', params: { approvePlan: true } });
  // Lần sửa của thẻ cỡ S không có tham số nào; tham số trùng tên mà không phải kiểu đúng / sai thì không gửi, kể cả thẻ cỡ M.
  const paramsOf = async (size: 'S' | 'M') => ((await workflowPort(dispatch)('p', 'implement', 'S1', size)) as { params: object }).params;
  expect(await paramsOf('S')).toEqual({});
  workflow.params.approvePlan.type = 'string';
  expect(await paramsOf('M')).toEqual({});
  seen.splice(0, seen.length, ...seen.slice(0, 1));
  const input = { workflowId: 'implement', title: 'Việc', request: 'x', params: {}, budget: { tokens: 5 }, expectedWorkflow: { source: 'project' as const, hash: 'f'.repeat(64) } };
  expect(await port.create({ projectId: 'p', ...input }, 'S1', null)).toBe('S2');
  // Sửa tiếp trong PR đang review không đi qua lệnh của màn hình (F10 R8b); máy chưa nối phần đó thì báo, không âm thầm mở PR mới.
  await expect(port.create({ projectId: 'p', ...input }, 'S1', { prUrl: 'https://github.com/a/b/pull/1', branch: 'aidev/an/1', sha: 'a'.repeat(40) })).rejects.toMatchObject({ error: { code: 'unsupported' } });
  expect(seen.filter(([name]) => name !== 'workflow.preview')).toEqual([
    ['workflow.trustInfo', { projectId: 'p', id: 'implement', forkFrom: 'S1' }],
    ['session.fork', { sessionId: 'S1', ...input }],
  ]);
});

it.each([['workflow_not_found', null], ['state', 'not_ready'], ['workflow_invalid', 'workflow_invalid'], ['fork_needs_worktree', 'fork_lost'], ['base_unavailable', 'fork_lost']])(
  'R23: đọc workflow ở commit của session trước báo %s → %s', async (reason, blocked) => {
    const port = workflowPort((raw) => {
      const { id, name } = raw as { id: string; name: string };
      if (name === 'workflow.trustInfo') return Promise.resolve({ apiVersion: 1, id, ok: false, error: { code: 'conflict', message: 'x', reason } } as never);
      const output = name === 'workflow.get' ? { workflow: { steps: [{ uses: 'agent' }] }, source: 'built-in', hash: 'b'.repeat(64) } : name === 'workflow.preview' ? { agents: [] } : { items: [{ project: { id: 'p', trust: { state: 'trusted' } } }] };
      return Promise.resolve({ apiVersion: 1, id, ok: true, output } as never);
    });
    expect(await port('p', 'implement', 'S1', 'S')).toEqual(blocked === 'fork_lost' ? blocked : { version: blocked === null ? { source: 'built-in', hash: 'b'.repeat(64) } : null, blocked, params: {}, agentReady: blocked === null });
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
    await vi.waitFor(async () => expect(await t.send('query', 'board.status', {})).toMatchObject({ output: { connection: 'online' } }), { timeout: 10_000 });
    t.seen.length = 0;
    let release = (): void => undefined;
    t.hold.until = new Promise((done) => (release = done));
    const linking = t.link({ stationProjectId: WEB });
    await vi.waitFor(() => expect(t.seen).toEqual(['/v1/projects']), { timeout: 10_000 });
    expect(await t.send('command', 'project.remove', { projectId: P })).toMatchObject({ ok: true });
    release();
    expect(await linking).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    expect(await t.link({ stationProjectId: WEB })).toMatchObject({ error: { reason: 'project_not_found' } });
    expect([t.seen, t.audit()]).toEqual([['/v1/projects'], []]);
    expect(engine?.services.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(P)?.s).not.toContain(WEB);
    await t.close();
  });
});
