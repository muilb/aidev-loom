// Bản nhóm và commit cấu hình đọc bằng ref đầy đủ (F12 R2c, 02 §3.9; review #252): branch hay tag local tên `origin/main`,
// `origin/HEAD` che tên ngắn (git tìm `refs/tags/`, `refs/heads/` trước `refs/remotes/`). Git thật, engine thật.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, gitConfigReader, startEngine } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FILE = '.aidev/project.yaml';
const LOOSEN = { decisions: { mode: 'on' } };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Res = { ok: boolean; output?: unknown; error?: { code: string; reason?: string } };

function boot() {
  const errors: unknown[] = [];
  const git = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers: createProviderRegistry(), git, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  return { call, errors, reader: gitConfigReader(git, (e) => errors.push(e)) };
}

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * Upstream: `main` cấm Jev (commit cha `main~1` chưa có file) (`restrict.decisions: deny`). Clone (có `origin/main`, `origin/HEAD` → `origin/main`) thêm
 * branch local `feature` xoá file; trả sha commit `free` của `feature` (không có ràng buộc).
 */
function cloneWithTeamFile(): { work: string; teamSha: string; freeSha: string } {
  const root = fixture('aidev clone ', '', (home) => {
    const [upstream, work] = [path.join(home, 'upstream'), path.join(home, 'work')];
    fs.mkdirSync(upstream);
    run(upstream, 'init', '-q', '-b', 'main');
    // Commit đầu chưa có ràng buộc nhóm (commit cha của bản nhóm: `main~1`).
    fs.writeFileSync(path.join(upstream, 'README.md'), '# r\n');
    run(upstream, 'add', '-A');
    run(upstream, 'commit', '-q', '-m', 'khởi tạo');
    fs.mkdirSync(path.join(upstream, '.aidev'));
    fs.writeFileSync(path.join(upstream, FILE), 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n');
    run(upstream, 'add', '-A');
    run(upstream, 'commit', '-q', '-m', 'nhóm cấm Jev');
    run(home, 'clone', '-q', upstream, work);
    run(work, 'checkout', '-q', '-b', 'feature');
    run(work, 'rm', '-q', FILE);
    run(work, 'commit', '-q', '-m', 'xoá ràng buộc');
    run(work, 'checkout', '-q', 'main');
  });
  const work = path.join(root, 'work');
  return { work, teamSha: run(work, 'rev-parse', 'refs/remotes/origin/main'), freeSha: run(work, 'rev-parse', 'feature') };
}

async function register(call: ReturnType<typeof boot>['call'], work: string): Promise<string> {
  const res = await call('command', 'project.register', { path: work });
  expect(res).toMatchObject({ ok: true });
  return (res.output as { project: { id: string } }).project.id;
}

describe('engine-host: bản nhóm đọc bằng ref đầy đủ (F12 R2c, AC-12-26; review #252)', () => {
  it.each(['branch', 'tag'] as const)('AC-12-26: %s local tên origin/main trỏ commit không có ràng buộc → vẫn áp bản nhóm refs/remotes/origin/main', async (kind) => {
    const { work, teamSha, freeSha } = cloneWithTeamFile();
    run(work, kind, 'origin/main', freeSha);
    const { call, errors, reader } = boot();
    // Tên ngắn bị che thật: `origin/main` trả commit local (đây là lỗ hổng trước khi sửa).
    expect((await reader.readDoc(work, 'origin/main', FILE))?.sha).toBe(freeSha);
    expect(await reader.readDoc(work, 'refs/remotes/origin/main', FILE)).toMatchObject({ sha: teamSha, present: true });

    const projectId = await register(call, work);
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    // Commit cấu hình cũng là `refs/remotes/origin/main` → cùng commit bản nhóm, không có nhãn "cấu hình khác bản nhóm".
    const health = await call('query', 'projects.health', { projectId });
    expect(health).toMatchObject({ ok: true, output: { items: [{ health: { teamConfigDiffers: false } }] } });
    expect(errors).toEqual([]);
  });

  it.each(['branch', 'tag'] as const)('AC-12-26 (review #252): chưa fetch lần nào, base chỉ có ở local, %s local tên origin/HEAD → vẫn áp bản nhóm origin/HEAD, có nhãn khác bản nhóm', async (kind) => {
    const { work, freeSha } = cloneWithTeamFile();
    // Remote không tới được → đăng ký không fetch được (lastFetchAt null); refs/remotes/origin/* của lần clone vẫn còn.
    run(work, 'remote', 'set-url', 'origin', path.join(tempHome('aidev gone '), 'missing.git'));
    run(work, kind, 'origin/HEAD', freeSha);
    const { call, errors, reader } = boot();
    expect((await reader.readDoc(work, 'origin/HEAD', FILE))?.sha).toBe(freeSha);

    const projectId = await register(call, work);
    // Tách lệnh: đổi base sang `feature` (chỉ có ở local) rồi nới.
    expect(await call('command', 'project.update', { projectId, baseBranch: 'feature' })).toMatchObject({ ok: true });
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    // `.aidev/` của `feature` khác bản nhóm dự phòng (origin/HEAD) → badge ⓘ.
    const health = await call('query', 'projects.health', { projectId });
    expect(health).toMatchObject({ ok: true, output: { items: [{ health: { teamConfigDiffers: true } }] } });
    expect(errors.filter((e) => !String(e).includes('fetch'))).toEqual([]);
  });

  it('review #261: chưa fetch lần nào, tag local tên main che branch main → commit cấu hình vẫn là refs/heads/main', async () => {
    const { work, teamSha, freeSha } = cloneWithTeamFile();
    // Remote không tới được → đăng ký không fetch được: commit cấu hình là branch local `main` (= bản nhóm lúc clone).
    run(work, 'remote', 'set-url', 'origin', path.join(tempHome('aidev gone '), 'missing.git'));
    run(work, 'tag', 'main', freeSha);
    const { call, errors, reader } = boot();
    expect((await reader.readDoc(work, 'main', FILE))?.sha).toBe(freeSha);

    const res = await call('command', 'project.register', { path: work });
    expect(res).toMatchObject({ ok: true, output: { project: { baseBranch: 'main', lastFetchAt: null }, trust: { configSha: teamSha } } });
    const projectId = (res.output as { project: { id: string } }).project.id;
    // Đọc nhầm tag (commit xoá file) thì `.aidev/` khác bản nhóm → nhãn ⓘ sai.
    const health = await call('query', 'projects.health', { projectId });
    expect(health).toMatchObject({ ok: true, output: { items: [{ health: { teamConfigDiffers: false } }] } });
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    expect(errors.filter((e) => !String(e).includes('fetch'))).toEqual([]);
  });

  it.each(['main~1', 'main^', 'main@{1}', 'main..feature', '-x'])('review #261: base %s (biểu thức git, refs/remotes/origin/main~1 đọc ra commit cha chưa có ràng buộc) → từ chối invalid_branch_name, vẫn không nới được', async (baseBranch) => {
    const { work, teamSha } = cloneWithTeamFile();
    const { call, errors, reader } = boot();
    // Lỗ thật nếu ghép tên vào ref: với git, refs/remotes/origin/main~1 là commit cha của bản nhóm, chưa có file ràng buộc.
    expect(run(work, 'rev-parse', 'refs/remotes/origin/main~1')).not.toBe(teamSha);
    expect(run(work, 'ls-tree', '-r', '--name-only', 'refs/remotes/origin/main~1')).not.toContain(FILE);
    // Từ follow-up #261, reader đọc ref đúng tên (show-ref --verify): biểu thức không phải ref → không có bản nhóm.
    expect(await reader.readDoc(work, 'refs/remotes/origin/main~1', FILE)).toBeNull();

    const projectId = await register(call, work);
    for (const input of [{ projectId, baseBranch }, { projectId, baseBranch, settings: LOOSEN }]) {
      expect(await call('command', 'project.update', input)).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'invalid_branch_name' } });
    }
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    const list = await call('query', 'projects.list', {});
    expect(list).toMatchObject({ ok: true, output: { items: [{ project: { baseBranch: 'main', settings: { decisions: { mode: 'off' } } } }] } });
    expect(errors).toEqual([]);
  });
  it.each(['branch', 'tag'] as const)('review #261 follow-up: chưa fetch lần nào, base feature, %s local tên refs/remotes/origin/feature (DWIM khi ref thật vắng) → vẫn áp bản nhóm origin/HEAD', async (kind) => {
    const { work, freeSha } = cloneWithTeamFile();
    run(work, 'remote', 'set-url', 'origin', path.join(tempHome('aidev gone '), 'missing.git'));
    // `git branch refs/remotes/origin/feature` tạo refs/heads/refs/remotes/origin/feature; rev-parse của ref đầy đủ vắng lại tìm ra nó.
    run(work, kind, 'refs/remotes/origin/feature', freeSha);
    expect(run(work, 'rev-parse', '--verify', '-q', 'refs/remotes/origin/feature^{commit}')).toBe(freeSha);
    const { call, errors, reader } = boot();
    expect(await reader.readDoc(work, 'refs/remotes/origin/feature', FILE)).toBeNull();

    const projectId = await register(call, work);
    expect(await call('command', 'project.update', { projectId, baseBranch: 'feature' })).toMatchObject({ ok: true });
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    expect(errors.filter((e) => !String(e).includes('fetch'))).toEqual([]);
  });

  it('review #261 follow-up: git replace commit nhóm bằng commit không có ràng buộc → engine bỏ refs/replace, vẫn áp bản nhóm', async () => {
    const { work, teamSha, freeSha } = cloneWithTeamFile();
    run(work, 'replace', teamSha, freeSha);
    // git thường đọc ra cây của commit tự do (lỗ thật).
    expect(run(work, 'ls-tree', '-r', '--name-only', teamSha)).not.toContain(FILE);
    const { call, errors, reader } = boot();
    expect(await reader.readDoc(work, 'refs/remotes/origin/main', FILE)).toMatchObject({ sha: teamSha, present: true });

    const projectId = await register(call, work);
    expect(await call('command', 'project.update', { projectId, settings: LOOSEN })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'team_restricted' } });
    const health = await call('query', 'projects.health', { projectId });
    expect(health).toMatchObject({ ok: true, output: { items: [{ health: { teamConfigDiffers: false } }] } });
    expect(errors).toEqual([]);
  });
});
