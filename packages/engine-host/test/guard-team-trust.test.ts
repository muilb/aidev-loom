// T-12-50 (AC-12-25, INV-21, 02 §7.3): engine thật + git thật + script Node thật, base local cũ hơn bản nhóm. Guard chỉ có ở
// `origin/main` phải nằm trong tập lệnh cần tin cậy: chưa xem thì không chạy, tin cậy xong thì chạy, đổi giữa chừng thì từ
// chối, không đọc được bản nhóm thì coi như chưa tin cậy.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring, TrustInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { builtInWorkflowsDir, defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const identity = (cwd: string, name: string) => {
  git(cwd, 'config', 'user.name', name);
  git(cwd, 'config', 'user.email', `${name.toLowerCase()}@example.invalid`);
};

/** Guard persistent: ghi `<file>.ran` khi khởi động, deny khi `paths` có `luong`. */
function script(name: string): string {
  const file = path.join(tempHome('guard scripts '), `${name}.cjs`);
  fs.writeFileSync(file, `
require('fs').writeFileSync(__filename + '.ran', '1');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const q = JSON.parse(l);
  const hit = q.paths.some((p) => p.includes('luong'));
  process.stdout.write(JSON.stringify({ id: q.id, decision: hit ? 'deny' : 'allow', reason: hit ? '${name} chặn' : undefined }) + '\\n');
});`);
  return file;
}
const ran = (file: string) => fs.existsSync(`${file}.ran`);
const guardsYaml = (file: string) => JSON.stringify({ schema: 'aidev/guards@1', guards: [{ name: 'nhom', run: [process.execPath, file], timeout: 5 }] });
const GUARDS = '.aidev/guards.yaml';

/**
 * Clone có `main` local ở commit đầu (có check, chưa có `.aidev/guards.yaml`); đồng đội "Mai" đã đẩy guard lên `origin/main`.
 * `offline`: remote không tới được nên lần fetch lúc đăng ký lỗi → commit cấu hình là base local.
 */
async function setup(teamScript: string, opts: { offline: boolean }) {
  const root = tempHome('guard nhóm ');
  const [repo, bare, mate] = ['dự án', 'remote.git', 'đồng đội'].map((d) => path.join(root, d)) as [string, string, string];
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(root, 'clone', '-q', bare, mate);
  identity(mate, 'Mai');
  git(mate, 'checkout', '-q', '-B', 'main');
  for (const f of ['luong.csv', 'a.ts']) fs.writeFileSync(path.join(mate, f), 'x\n');
  fs.mkdirSync(path.join(mate, '.aidev'));
  fs.writeFileSync(path.join(mate, '.aidev/checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n');
  git(mate, 'add', '-A');
  git(mate, 'commit', '-q', '-m', 'một');
  git(mate, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'clone', '-q', bare, repo);
  identity(repo, 'Dev');
  /** Đồng đội đẩy `guards.yaml`; máy này đã có `origin/main` mới, `main` local giữ nguyên. */
  const team = (text: string) => {
    fs.writeFileSync(path.join(mate, GUARDS), text);
    git(mate, 'add', '-A');
    git(mate, 'commit', '-q', '-m', 'guard của nhóm');
    git(mate, 'push', '-q', 'origin', 'main');
    git(repo, 'fetch', '-q', bare, '+refs/heads/main:refs/remotes/origin/main');
    return git(mate, 'rev-parse', 'HEAD');
  };
  const teamSha = team(guardsYaml(teamScript));
  if (opts.offline) git(repo, 'remote', 'set-url', 'origin', path.join(root, 'khong-co.git'));

  const errors: unknown[] = [];
  const home = tempHome();
  const g = defaultEngineGit(home, (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  const fake = createFakeProvider({
    script: [
      { kind: 'event', event: { type: 'tool_call', id: 't0', name: 'Read', input: { file_path: 'luong.csv' } } },
      { kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: 'xong' } },
    ],
  });
  providers.register(fake);
  const workflowsDir = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' });
  const engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: { ...g, gh: null }, onError: (e) => errors.push(e), ...(workflowsDir ? { workflowsDir } : {}),
  });
  engines.push(engine);
  let seq = 0;
  const send = async (name: string, input: unknown, kind = 'command') =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: Record<string, unknown> };
  const call = async <T>(name: string, input: unknown, kind?: string): Promise<T> => {
    const r = await send(name, input, kind);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as T;
  };
  const chain = { chain: [{ provider: 'fake', model: 'fake-large' }] };
  await call('settings.update', { agents: { roles: { assistant: chain, planner: chain, implementer: chain } } });
  const reg = await call<{ project: { id: string }; trust: Pick<TrustInfo, 'configSha' | 'commandsHash' | 'commands'> }>('project.register', { path: repo });
  const projectId = reg.project.id;
  const db = engine.services.db;
  return {
    repo, bare, team, teamSha, reg, projectId, db, fake, send,
    localSha: git(repo, 'rev-parse', 'main'),
    info: () => call<TrustInfo>('project.trustInfo', { projectId }, 'query'),
    trust: (i: Pick<TrustInfo, 'configSha' | 'commandsHash'>) => send('project.trust', { projectId, configSha: i.configSha, commandsHash: i.commandsHash }),
    create: (extra: Record<string, unknown> = {}) => send('session.create', { workflowId: 'chat', projectId, request: 'đọc', ...extra }),
    settled: async (r: { output?: unknown; error?: unknown }) => {
      expect(r.error).toBeUndefined();
      const { id } = (r.output as { session: { id: string } }).session;
      const row = () => db.prepare('SELECT state, state_reason AS reason FROM sessions WHERE id = ?').get<{ state: string; reason: string | null }>(id);
      await expect.poll(() => db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'tool_blocked' AND session_id = ?").get<{ n: number }>(id)?.n || row()?.state === 'failed', { timeout: 60_000 }).toBeTruthy();
      return row();
    },
    /** Lần chặn cuối: guard nào, vì sao. Lớp kiểm trước guard chặn thì không có `guard`, nên không lẫn với guard đã trả lời. */
    lastBlock: () => {
      const e = db.prepare("SELECT payload_json AS p FROM events WHERE type = 'tool_blocked' ORDER BY rowid DESC LIMIT 1").get<{ p: string }>();
      return e ? (JSON.parse(e.p) as { rule: string; guard?: string; reason: string }) : null;
    },
    sessions: () => db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n,
  };
}

const guardCmd = (file: string) => expect.objectContaining({ kind: 'guard.run', name: 'nhom', file: GUARDS, run: expect.stringContaining(path.basename(file)) as string });

/**
 * Chính script đã chặn lần đọc. Kiểm trước file `.ran`: chặn bởi lớp khác thì tool vẫn không chạy, nhưng script có thể chưa kịp
 * khởi động nên file đó lúc có lúc không.
 */
const blockedBy = (name: string) => ({ rule: 'guard', guard: 'nhom', reason: `${name} chặn` });

const UNIT = expect.objectContaining({ kind: 'check.run', name: 'unit' });

describe('T-12-50 engine-host: tin cậy lệnh guard chỉ có ở bản nhóm (base local cũ hơn origin/main)', () => {
  it('AC-12-25, INV-21: chưa tin cậy → config_error, script không chạy; trustInfo có guard; tin cậy → guard chạy; nhóm đổi giữa lúc xem và bấm → từ chối; tin cậy lại hiện đúng tác giả', { timeout: 180_000 }, async () => {
    const v1 = script('v1');
    const t = await setup(v1, { offline: true });
    // Commit cấu hình là base local (chưa có guard), nhưng tập lệnh cần tin cậy có guard của nhóm.
    expect(t.reg.trust.configSha).toBe(t.localSha);
    expect(t.reg.trust.commands).toEqual([UNIT, guardCmd(v1)]);
    expect(await t.settled(await t.create())).toMatchObject({ state: 'failed', reason: 'config_error' });
    expect([ran(v1), t.fake.calls.length]).toEqual([false, 0]);

    const seen = await t.info();
    expect(seen).toMatchObject({ state: 'untrusted', configSha: t.localSha, commandsHash: t.reg.trust.commandsHash, commands: [UNIT, guardCmd(v1)] });
    expect((await t.trust(seen)).error).toBeUndefined();
    expect(await t.settled(await t.create())).toMatchObject({ state: 'waiting' });
    expect(t.lastBlock()).toMatchObject(blockedBy('v1'));
    expect(ran(v1)).toBe(true);

    // Nhóm đổi guard, commit cấu hình (base local) đứng yên: hash cũ không tin cậy được, không tạo được session.
    const v2 = script('v2');
    const sha2 = t.team(guardsYaml(v2));
    expect((await t.trust(seen)).error).toMatchObject({ code: 'conflict', reason: 'commands_changed' });
    const n = t.sessions();
    expect((await t.create()).error).toMatchObject({ code: 'trust_required', trust: { added: [], removed: [], changed: [{ before: guardCmd(v1), after: guardCmd(v2) }] } });
    expect(t.sessions()).toBe(n);
    const again = await t.info();
    expect(again).toMatchObject({ state: 'needs_retrust', configSha: t.localSha, diff: { changed: [{ after: guardCmd(v2), lastCommit: { sha: sha2, author: expect.stringContaining('Mai') as string } }] } });
    expect(ran(v2)).toBe(false);
    expect((await t.trust(again)).error).toBeUndefined();
    await t.settled(await t.create());
    expect(t.lastBlock()).toMatchObject(blockedBy('v2'));
    expect(ran(v2)).toBe(true);
  });

  it('INV-21: origin/main đọc được mà guards.yaml hỏng → coi như chưa tin cậy: không xem, không tin cậy, không tạo được session; sửa lại đúng bản cũ → trở về đã tin cậy', { timeout: 120_000 }, async () => {
    const v1 = script('v1');
    const t = await setup(v1, { offline: true });
    const seen = await t.info();
    expect((await t.trust(seen)).error).toBeUndefined();
    t.team('guards: [');
    const n = t.sessions();
    expect((await t.create()).error).toMatchObject({ code: 'validation_failed', reason: 'constraints_invalid' });
    expect((await t.send('project.trustInfo', { projectId: t.projectId }, 'query')).error).toMatchObject({ code: 'conflict', reason: 'team_config_invalid' });
    expect((await t.trust(seen)).error).toMatchObject({ code: 'conflict', reason: 'team_config_invalid' });
    expect(await t.send('projects.health', { projectId: t.projectId }, 'query')).toMatchObject({ output: { items: [{ trust: { state: 'needs_retrust' }, health: { trustRequired: true } }] } });
    expect([t.sessions(), ran(v1)]).toEqual([n, false]);
    t.team(guardsYaml(v1));
    expect(await t.info()).toMatchObject({ state: 'trusted', commandsHash: seen.commandsHash });
  });

  it('INV-21: đã fetch, tin cậy ở origin/main; session trên base local cũ hơn dùng cùng tập lệnh → tạo được và guard của nhóm chạy', { timeout: 120_000 }, async () => {
    const v1 = script('v1');
    const t = await setup(v1, { offline: false });
    expect(t.reg.trust).toMatchObject({ configSha: t.teamSha, commands: [UNIT, guardCmd(v1)] });
    expect((await t.trust(t.reg.trust)).error).toBeUndefined();
    await t.settled(await t.create({ workflowId: 'implement', base: { kind: 'local', branch: 'main' } }));
    expect(t.lastBlock()).toMatchObject(blockedBy('v1'));
    expect(ran(v1)).toBe(true);
  });
});
