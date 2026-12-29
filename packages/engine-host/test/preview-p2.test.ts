// `workflow.preview` Phase 2 trên engine thật + git thật (T-02-07; F02 R6, R7): base `origin/<base>` / base local, nhãn
// "cấu hình khác bản nhóm", "base có thể cũ", cảnh báo `.aidev/` chưa commit / chưa push, ràng buộc nhóm. Không fetch khi
// Xem trước (Q2-F02-4): `origin/main` dựng sẵn bằng clone.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FILE = '.aidev/project.yaml';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Res = { ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string } };

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commitFile(dir: string, file: string, text: string, msg: string): string {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
  run(dir, 'add', '-A');
  run(dir, 'commit', '-q', '-m', msg);
  return run(dir, 'rev-parse', 'HEAD');
}

/** Upstream: A (`.aidev/` không ràng buộc) → B (nhóm cấm Jev). Clone rồi kéo `main` local về A: cũ hơn `origin/main`. */
function repo(): { work: string; upstream: string; oldSha: string; newSha: string } {
  const root = fixture('aidev clone ', '', (home) => {
    const [up, clone] = [path.join(home, 'upstream'), path.join(home, 'work')];
    fs.mkdirSync(up);
    run(up, 'init', '-q', '-b', 'main');
    const old = commitFile(up, FILE, 'schema: aidev/project@1\n', 'A');
    commitFile(up, FILE, 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n', 'B: nhóm cấm Jev');
    run(home, 'clone', '-q', up, clone);
    run(clone, 'reset', '-q', '--hard', old);
  });
  const [upstream, work] = [path.join(root, 'upstream'), path.join(root, 'work')];
  return { work, upstream, oldSha: run(work, 'rev-parse', 'HEAD'), newSha: run(upstream, 'rev-parse', 'HEAD') };
}

async function boot(work: string) {
  const errors: unknown[] = [];
  const git = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const engine = startEngine({
    aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers: createProviderRegistry(), git, hiddenWorkflows: [], onError: (e) => errors.push(e),
  });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const reg = await call('command', 'project.register', { path: work });
  expect(reg).toMatchObject({ ok: true });
  const projectId = (reg.output as { project: { id: string } }).project.id;
  const preview = (extra: Record<string, unknown> = {}, id = 'implement') => call('query', 'workflow.preview', { id, projectId, ...extra });
  return { call, preview, projectId, errors };
}

describe('engine-host: workflow.preview Phase 2 trên git thật (T-02-07)', () => {
  it('AC-02-12: main local cũ hơn origin/main → base origin/main @ sha mới; base local → main @ sha cũ + cấu hình khác bản nhóm; ràng buộc nhóm vẫn áp', async () => {
    const { work, oldSha, newSha } = repo();
    const { preview, errors } = await boot(work);

    const remote = await preview();
    expect(remote).toMatchObject({
      ok: true,
      output: {
        base: { kind: 'remote', ref: 'origin/main', sha: newSha, stale: false, configDiffersFromTeam: false },
        // Working tree (A) cũ hơn base: không phải "chưa commit / chưa push".
        warnings: [],
        teamRestrictions: { decisions: 'deny' },
        // Project chưa bật Jev → tắt.
        decisions: 'off',
      },
    });
    expect((remote.output?.['base'] as { fetchedAt: unknown }).fetchedAt).toEqual(expect.any(Number));

    const local = await preview({ base: { kind: 'local', branch: 'main' } });
    expect(local).toMatchObject({
      ok: true,
      output: {
        base: { kind: 'local', ref: 'main', sha: oldSha, fetchedAt: null, stale: false, configDiffersFromTeam: true },
        warnings: [],
        teamRestrictions: { decisions: 'deny' },
      },
    });
    // Chat không có workspace: không base, ràng buộc nhóm vẫn hiện.
    expect(await preview({ base: { kind: 'local', branch: 'main' } }, 'chat')).toMatchObject({ ok: true, output: { base: null, warnings: [], teamRestrictions: { decisions: 'deny' } } });
    expect(errors).toEqual([]);
  });

  it('F02 R7: branch local không có → not_found; tên branch sai → invalid_input; origin/<b> chưa có ở máy → base null (session fetch lúc tạo)', async () => {
    const { work } = repo();
    const { preview } = await boot(work);
    expect(await preview({ base: { kind: 'local', branch: 'khong-co' } })).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'branch_not_found' } });
    expect(await preview({ base: { kind: 'remote', branch: 'main..x' } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await preview({ base: { kind: 'remote', branch: 'khac' } })).toMatchObject({ ok: true, output: { base: null } });
  });

  it('F02 R7: .aidev/ sửa chưa commit, hoặc commit chưa push → cảnh báo aidev_uncommitted (không chặn)', async () => {
    const { work, newSha } = repo();
    run(work, 'reset', '-q', '--hard', newSha);
    const { preview } = await boot(work);
    expect(await preview()).toMatchObject({ ok: true, output: { warnings: [] } });

    fs.writeFileSync(path.join(work, FILE), 'schema: aidev/project@1\n');
    expect(await preview()).toMatchObject({ ok: true, output: { warnings: ['aidev_uncommitted'] } });
    // File mới chưa theo dõi trong `.aidev/` cũng tính.
    run(work, 'checkout', '-q', '--', FILE);
    fs.writeFileSync(path.join(work, '.aidev', 'guards.yaml'), 'x: 1\n');
    expect(await preview()).toMatchObject({ ok: true, output: { warnings: ['aidev_uncommitted'] } });

    run(work, 'add', '-A');
    run(work, 'commit', '-q', '-m', 'C: chưa push');
    expect(await preview()).toMatchObject({ ok: true, output: { warnings: ['aidev_uncommitted'] } });
    // Base local = HEAD: commit cấu hình chính là bản đó → không cảnh báo.
    expect(await preview({ base: { kind: 'local', branch: 'main' } })).toMatchObject({ ok: true, output: { warnings: [] } });
    // Commit chưa push mà không đụng `.aidev/` → không cảnh báo.
    run(work, 'reset', '-q', '--hard', newSha);
    commitFile(work, 'README.md', 'x\n', 'D');
    expect(await preview()).toMatchObject({ ok: true, output: { warnings: [] } });
  });

  it('F10 R1c: lần fetch gần nhất lỗi → base có thể cũ (stale), giữ fetchedAt của lần fetch được', async () => {
    const { work, newSha } = repo();
    const { call, preview, projectId } = await boot(work);
    const ok = await preview();
    const at = (ok.output?.['base'] as { fetchedAt: number }).fetchedAt;
    run(work, 'remote', 'set-url', 'origin', path.join(tempHome('aidev gone '), 'missing.git'));
    expect(await call('command', 'project.fetch', { projectId })).toMatchObject({ ok: false });
    expect(await preview()).toMatchObject({ ok: true, output: { base: { kind: 'remote', sha: newSha, stale: true, fetchedAt: at } } });
  });
});
