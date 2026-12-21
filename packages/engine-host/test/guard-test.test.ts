// T-12-26 (F12 R17, 02 §7.3): engine thật + git thật + script Node thật — `guard.test` chạy chuỗi kiểm tra không cần session,
// và guard cấp app sửa bằng `settings.update` vào snapshot của session tạo sau.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type AppGuard, type AuditKeyring, type GuardTestOutput, slowGuardLayers } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const T = { timeout: 60_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  delete process.env['T1226_SECRET'];
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const scripts = tempHome('guard test scripts ');
let n = 0;
/** Script ghi pid vào `<file>.ran` khi khởi động, rồi chạy `body`. */
function script(body: string): string {
  const file = path.join(scripts, `s${++n}.cjs`);
  fs.writeFileSync(file, `require('fs').writeFileSync(__filename + '.ran', String(process.pid));\n${body}`);
  return file;
}
const ran = (file: string): number | null => (fs.existsSync(`${file}.ran`) ? Number(fs.readFileSync(`${file}.ran`, 'utf8')) : null);
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Guard persistent: deny khi `paths` có `needle`. */
const persistent = (needle: string) => script(`
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const q = JSON.parse(l);
  const hit = q.paths.some((p) => p.includes(${JSON.stringify(needle)}));
  process.stdout.write(JSON.stringify({ id: q.id, decision: hit ? 'deny' : 'allow', reason: hit ? 'chặn ${needle}' : undefined }) + '\\n');
});`);
const guard = (name: string, file: string, over: Partial<AppGuard> = {}): AppGuard =>
  ({ name, run: [process.execPath, file], mode: 'persistent', timeout: 5, enabled: true, ...over });

async function setup(o: { repoGuard?: string; git?: boolean } = {}) {
  const repo = tempHome('guard test repo ');
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'x');
  if (o.repoGuard) {
    fs.mkdirSync(path.join(repo, '.aidev'));
    const yaml = { schema: 'aidev/guards@1', guards: [{ name: 'repo-guard', run: [process.execPath, o.repoGuard], timeout: 5 }] };
    fs.writeFileSync(path.join(repo, '.aidev/guards.yaml'), JSON.stringify(yaml));
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'x');
  const g = defaultEngineGit(tempHome(), () => {});
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: [{ kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: 'xong' } }] }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g });
  engines.push(engine);
  let seq = 0;
  const raw = async (name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as { ok: boolean; output?: unknown; error?: { code: string } };
  const call = async <R>(name: string, input: unknown): Promise<R> => {
    const r = await raw(name, input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  await call('settings.update', { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const reg = await call<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('project.register', { path: repo });
  const projectId = reg.project.id;
  const db = engine.services.db;
  return {
    repo, projectId, db, raw, call,
    trust: () => call('project.trust', { projectId, configSha: reg.trust.configSha, commandsHash: reg.trust.commandsHash }),
    guards: (...guards: AppGuard[]) => call('settings.update', { security: { guards } }),
    test: (tool: string, input: unknown, p: string | undefined = projectId) => call<GuardTestOutput>('guard.test', { ...(p ? { projectId: p } : {}), tool, input }),
    events: () => db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n,
  };
}
const brief = (o: GuardTestOutput) => o.layers.map((l) => `${l.layer}=${l.decision}`);

describe('T-12-26 guard.test ("Thử guard")', () => {
  it('AC-12-12 (engine): Read ~/.ssh/id_rsa → tầng nhạy cảm deny, tầng sau skipped, guard không khởi động, không ghi event / session', T, async () => {
    const t = await setup();
    const app = persistent('a.ts');
    await t.guards(guard('app-guard', app));
    const before = t.events();
    const out = await t.test('Read', { file_path: path.join(os.homedir(), '.ssh', 'id_rsa') });
    expect(brief(out)).toEqual(['profile=allow', 'sensitive=deny', 'read_scope=skipped', 'guard:app-guard=skipped']);
    expect(out.layers[1]?.reason).toContain('nhạy cảm');
    expect(ran(app)).toBeNull();
    expect(t.events()).toBe(before);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('F12 R17: từng tầng tĩnh deny đúng chỗ, input sai cũng deny', T, async () => {
    const t = await setup();
    expect(brief(await t.test('WebFetch', { url: 'https://example.invalid' }))).toEqual(['profile=deny', 'sensitive=skipped', 'read_scope=skipped']);
    expect(brief(await t.test('Read', { file_path: path.join(scripts, 'x.txt') }))).toEqual(['profile=allow', 'sensitive=allow', 'read_scope=deny']);
    expect(brief(await t.test('Read', { sai: 1 }))).toEqual(['profile=allow', 'sensitive=deny', 'read_scope=skipped']);
    expect(brief(await t.test('Read', { file_path: 'a.ts' }))).toEqual(['profile=allow', 'sensitive=allow', 'read_scope=allow']);
    expect(await t.raw('guard.test', { projectId: '01JF0000000000000000000000', tool: 'Read', input: {} })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('F12 R17: guard chạy theo thứ tự trong Settings, dừng ở deny đầu; tắt = không có, match không khớp = skipped; process bị kill', T, async () => {
    const t = await setup();
    const [ok, no, after] = [persistent('khong-co'), persistent('a.ts'), persistent('a.ts')];
    const other = guard('other-tool', after, { match: { tools: ['Grep'] } });
    await t.guards(other, guard('ok', ok), guard('off', after, { enabled: false }), guard('no', no), guard('after', after));
    const out = await t.test('Read', { file_path: 'a.ts' });
    expect(brief(out).slice(3)).toEqual(['guard:other-tool=skipped', 'guard:ok=allow', 'guard:no=deny', 'guard:after=skipped']);
    expect(out.layers.find((l) => l.layer === 'guard:no')).toMatchObject({ reason: 'chặn a.ts' });
    expect(out.layers.find((l) => l.layer === 'guard:ok')?.ms).toBeGreaterThan(0);
    expect(out.totalMs).toBeCloseTo(out.layers.reduce((s, l) => s + l.ms, 0), 0);
    expect(ran(after)).toBeNull();
    for (const f of [ok, no]) await expect.poll(() => alive(ran(f) ?? process.pid), { timeout: 10_000 }).toBe(false);
    await t.guards(guard('no', no), guard('ok', ok));
    expect(brief(await t.test('Read', { file_path: 'a.ts' })).slice(3)).toEqual(['guard:no=deny', 'guard:ok=skipped']);
  });

  it('INV-14: guard quá giờ (kill cả cây), exit lạ, trả sai dạng, lệnh không có → deny kèm lý do, không bao giờ allow', T, async () => {
    const t = await setup();
    const child = script('setInterval(() => {}, 1000);');
    const hang = script(`require('child_process').spawn(process.execPath, [${JSON.stringify(child)}], { stdio: 'ignore' }); setInterval(() => {}, 1000);`);
    const cases: [AppGuard, RegExp][] = [
      [guard('g', hang, { mode: 'spawn', timeout: 2 }), /quá thời gian/],
      [guard('g', script('setInterval(() => {}, 1000);'), { timeout: 1 }), /quá thời gian/],
      [guard('g', script('process.exit(1);'), { mode: 'spawn' }), /exit 1/],
      [guard('g', script("process.stdout.write('allow');"), { mode: 'spawn' }), /không phải JSON/],
      [guard('g', script("process.stdin.on('data', () => process.stdout.write('{}\\n'));")), /sai giao thức/],
      [{ ...guard('g', ''), run: ['khong-co-lenh-nay-1226'] }, /không khởi động được/],
    ];
    for (const [g, reason] of cases) {
      await t.guards(g);
      const last = (await t.test('Read', { file_path: 'a.ts' })).layers.at(-1);
      expect(last).toMatchObject({ layer: 'guard:g', decision: 'deny' });
      expect(last?.reason).toMatch(reason);
    }
    const pid = ran(child);
    expect(pid).not.toBeNull();
    await expect.poll(() => alive(pid ?? process.pid), { timeout: 10_000 }).toBe(false);
  });

  it('F12 R17: guard chỉ thấy env allowlist, nhận input như lúc chạy session; guard > 300 ms bị báo chậm', T, async () => {
    const t = await setup();
    process.env['T1226_SECRET'] = 'khong-duoc-thay';
    const dump = script(`
let s = '';
process.stdin.on('data', (d) => { s += d; }).on('end', () => {
  require('fs').writeFileSync(__filename + '.json', JSON.stringify({ input: JSON.parse(s), secret: process.env.T1226_SECRET ?? null, cwd: process.cwd() }));
  setTimeout(() => {}, 400);
});`);
    await t.guards(guard('slow', dump, { mode: 'spawn' }));
    const out = await t.test('Read', { file_path: 'a.ts' });
    expect(brief(out).at(-1)).toBe('guard:slow=allow');
    expect(slowGuardLayers(out)).toEqual(['guard:slow']);
    const seen = JSON.parse(fs.readFileSync(`${dump}.json`, 'utf8')) as { input: Record<string, unknown>; secret: unknown; cwd: string };
    const real = fs.realpathSync.native(t.repo);
    expect(seen).toMatchObject({ secret: null, cwd: real });
    expect(seen.input).toMatchObject({ event: 'pre_tool', provider: 'claude', tool: 'Read', input: { file_path: 'a.ts' }, paths: [path.join(real, 'a.ts')], cwd: real, readScope: 'worktree' });
  });

  it('INV-21: guard trong .aidev/ chỉ chạy khi đã tin cậy; chưa tin cậy → deny, script không khởi động', T, async () => {
    const repoGuard = persistent('khong-co');
    const t = await setup({ repoGuard });
    const app = persistent('khong-co');
    await t.guards(guard('app-guard', app));
    const out = await t.test('Read', { file_path: 'a.ts' });
    expect(brief(out).slice(3)).toEqual(['guard:app-guard=allow', 'guard:repo-guard=deny']);
    expect(out.layers.at(-1)?.reason).toContain('chưa được tin cậy');
    expect(ran(repoGuard)).toBeNull();
    await t.trust();
    expect(brief(await t.test('Read', { file_path: 'a.ts' })).slice(3)).toEqual(['guard:app-guard=allow', 'guard:repo-guard=allow']);
    expect(ran(repoGuard)).not.toBeNull();
  });

  it('F12 R17: không chọn project → chỉ tầng cấp app, readScope cấp app áp cho thư mục trống của engine', T, async () => {
    const t = await setup({ repoGuard: persistent('khong-co') });
    await t.guards(guard('app-guard', persistent('khong-co')));
    expect(brief(await t.test('Read', { file_path: 'b.ts' }, ''))).toEqual(['profile=allow', 'sensitive=allow', 'read_scope=allow', 'guard:app-guard=allow']);
    const abs = { file_path: path.join(t.repo, 'a.ts') };
    expect(brief(await t.test('Read', abs, ''))[2]).toBe('read_scope=deny');
    await t.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(brief(await t.test('Read', abs, ''))[2]).toBe('read_scope=allow');
  });
});

describe('T-12-26 guard cấp app vào snapshot', () => {
  it('F12 R17, INV-04: thêm / sửa / tắt / đổi thứ tự / xoá qua settings.update → session tạo sau nhận, session cũ giữ nguyên; timeout > 10 bị từ chối', T, async () => {
    const t = await setup();
    await t.trust();
    const f = persistent('khong-co');
    const create = async () => {
      const { session } = await t.call<{ session: { id: string; workflow: { hash: string } } }>('session.create', { workflowId: 'chat', projectId: t.projectId, request: 'x' });
      await expect.poll(() => t.db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(session.id)?.s, { timeout: 30_000 }).toMatch(/waiting|failed/);
      return () => readSnapshot(t.db, session.workflow.hash).guards?.map((g) => `${g.name}:${g.timeout}:${g.source}`);
    };
    await t.guards(guard('a', f), guard('b', f));
    const first = await create();
    await t.guards(guard('c', f), guard('b', f, { timeout: 7 }), guard('a', f, { enabled: false }));
    const second = await create();
    await t.guards();
    const third = await create();
    expect([first(), second(), third()]).toEqual([['a:5:app', 'b:5:app'], ['c:5:app', 'b:7:app'], []]);
    expect(await t.raw('settings.update', { security: { guards: [guard('a', f, { timeout: 11 })] } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
  });
});
