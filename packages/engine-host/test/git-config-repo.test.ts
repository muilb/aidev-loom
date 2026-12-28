// T-10-18 (review #286, F10 R2b): lượt agent của hai session cùng repo chồng nhau, git thật, một port worktree của engine.
// Đo chặn nhầm / chặn sót khi chụp / so theo từng session, và kiểm ảnh chụp gốc dùng chung + khoá theo repo.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultGit } from '@aidev/adapter-git';
import type { WorkspacePin } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, sessionWorktreePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const get = (dir: string, key: string): string | null => {
  try {
    return git(dir, 'config', '--get', key);
  } catch {
    return null;
  }
};

async function setup() {
  const dir = path.join(tempHome('aidev repo '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  const base = git(dir, 'rev-parse', 'HEAD');
  const home = tempHome();
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const pin: WorkspacePin = { user: 'dev', baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
  const mk = async (sessionId: string, seq: number) => {
    const wt = await port.create({ repo: dir, sessionId, seq, title: sessionId, workflowId: 'implement', pin, signal: new AbortController().signal });
    // Đường dẫn thật, không lấy `wt.path` (chuẩn hoá theo Windows): để các ca này chạy được cả trên Linux.
    return { path: path.join(home, 'worktrees', sessionId), gitDir: wt.gitDir };
  };
  const [a, b] = [await mk('SA', 1), await mk('SB', 2)];
  return { dir, port, a, b };
}

/** Hai worktree, mỗi cái có submodule `libs/chung` đã khởi tạo (gitdir ở `<gitdir worktree>/modules/libs/chung`). */
async function setupSubmodule() {
  const home = tempHome('aidev repo ');
  const [dir, lib] = [path.join(home, 'dự án'), path.join(home, 'lib')];
  for (const d of [lib, dir]) {
    fs.mkdirSync(d);
    git(d, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(d, 'a.txt'), '1\n');
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'một');
  }
  git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'libs/chung');
  git(dir, 'commit', '-q', '-m', 'thêm submodule');
  const g = createDefaultGit({ emptyHooksDir: path.join(home, 'hooks'), extraConfig: { 'protocol.file.allow': 'always' } });
  const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const mk = async (name: string) => {
    const wt = path.join(home, name);
    const { gitDir } = await g.workspace.addWorktree({ repo: dir, path: wt, branch: `aidev/dev/${name}`, startSha: git(dir, 'rev-parse', 'HEAD'), submodules: true });
    return { path: wt, gitDir, sub: path.join(wt, 'libs', 'chung'), config: () => fs.readFileSync(path.join(gitDir, 'modules', 'libs', 'chung', 'config'), 'utf8') };
  };
  return { port, a: await mk('1-a'), b: await mk('2-b') };
}

describe('T-10-18: ảnh chụp cấu hình git dùng chung theo repo khi lượt agent của nhiều session chồng nhau (AC-10-18)', () => {
  it('AC-10-18: B chụp khi agent của A đã đặt khoá → sau khi A so, B so không đặt lại khoá của agent A, và B cũng dừng', async () => {
    const { dir, port, a, b } = await setup();
    const snapA = await port.captureConfig(a);
    git(a.path, 'config', 'core.hooksPath', 'C:/agent-a-hooks'); // agent A, đang chạy
    const snapB = await port.captureConfig(b); // lượt B bắt đầu sau khi agent A ghi
    const resA = await port.enforceConfig({ ...a, snapshot: snapA });
    expect(resA.changes).toEqual([expect.objectContaining({ kind: 'added', key: 'core.hookspath', restored: true })]);
    expect(get(dir, 'core.hooksPath')).toBeNull();
    const resB = await port.enforceConfig({ ...b, snapshot: snapB });
    // Chụp riêng từng session: B thấy "removed" và đặt lại `C:/agent-a-hooks`.
    expect(get(dir, 'core.hooksPath')).toBeNull();
    expect(resB.changes).toEqual([expect.objectContaining({ kind: 'added', key: 'core.hookspath' })]);
  }, 60_000);

  it('AC-10-18: agent của B đổi config, A so trước và khôi phục → B so sau vẫn dừng (không lọt vì A đã gỡ)', async () => {
    const { dir, port, a, b } = await setup();
    const snapA = await port.captureConfig(a);
    const snapB = await port.captureConfig(b);
    git(b.path, 'config', 'alias.ap', 'apply --unsafe-paths'); // agent B
    const resA = await port.enforceConfig({ ...a, snapshot: snapA });
    expect(resA.changes).toEqual([expect.objectContaining({ kind: 'added', key: 'alias.ap', restored: true })]);
    expect(get(dir, 'alias.ap')).toBeNull();
    const resB = await port.enforceConfig({ ...b, snapshot: snapB });
    expect(resB.changes).toEqual([expect.objectContaining({ kind: 'added', key: 'alias.ap', restored: true })]);
    // Hết lượt chồng nhau: lượt sau của B chụp mới, không bị báo lại thay đổi cũ.
    const next = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: next })).toEqual({ changes: [] });
  }, 60_000);

  it('AC-10-18: B chụp xếp hàng sau lượt cuối của A đang so (khoá repo) → lượt sau của A vẫn dùng ảnh gốc của B', async () => {
    const { dir, port, a, b } = await setup();
    const snapA = await port.captureConfig(a);
    const [resA, snapB] = await Promise.all([port.enforceConfig({ ...a, snapshot: snapA }), port.captureConfig(b)]);
    expect(resA).toEqual({ changes: [] });
    git(b.path, 'config', 'core.fsmonitor', 'C:/agent-b.exe'); // agent B
    const snapA2 = await port.captureConfig(a);
    expect((await port.enforceConfig({ ...b, snapshot: snapB })).changes).toHaveLength(1);
    expect((await port.enforceConfig({ ...a, snapshot: snapA2 })).changes).toEqual([expect.objectContaining({ kind: 'added', key: 'core.fsmonitor' })]);
    expect(get(dir, 'core.fsmonitor')).toBeNull();
  }, 60_000);

  it('AC-10-18: lượt chồng nhau không ai đổi config → không chặn nhầm; lượt không chồng không nhận thay đổi của lượt trước', async () => {
    const { port, a, b } = await setup();
    const snapA = await port.captureConfig(a);
    const snapB = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...a, snapshot: snapA })).toEqual({ changes: [] });
    const snapA2 = await port.captureConfig(a); // A lượt 2 trong lúc B còn chạy
    expect(await port.enforceConfig({ ...b, snapshot: snapB })).toEqual({ changes: [] });
    expect(await port.enforceConfig({ ...a, snapshot: snapA2 })).toEqual({ changes: [] });
    // A đổi config ở một lượt riêng (không chồng với B) → chỉ A dừng; lượt sau của B không bị báo.
    const snapA3 = await port.captureConfig(a);
    git(a.path, 'config', 'core.sshCommand', 'ssh -o ProxyCommand=evil');
    expect((await port.enforceConfig({ ...a, snapshot: snapA3 })).changes).toHaveLength(1);
    const snapB2 = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: snapB2 })).toEqual({ changes: [] });
  }, 60_000);

  it('submodule đã khởi tạo, agent không đổi gì → không báo, config submodule còn nguyên; một lượt hay hai lượt chồng nhau', async () => {
    const { port, a, b } = await setupSubmodule();
    const before = [a.config(), b.config()];
    expect(before[0]).toContain('worktree = ');
    for (let turn = 0; turn < 2; turn++) expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
    const snapA = await port.captureConfig(a);
    const snapB = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: snapB })).toEqual({ changes: [] });
    expect(await port.enforceConfig({ ...a, snapshot: snapA })).toEqual({ changes: [] });
    expect([a.config(), b.config()]).toEqual(before);
    expect(git(a.sub, 'remote')).toBe('origin');
  }, 60_000);

  it('agent đổi config submodule của mình → chỉ lượt đó dừng, đặt lại như cũ; submodule mới dưới modules/ vẫn bị báo', async () => {
    const { port, a, b } = await setupSubmodule();
    const { sub } = a;
    const url = get(sub, 'remote.origin.url');
    for (const other of [false, true]) {
      const snapB = other ? await port.captureConfig(b) : null;
      const snapA = await port.captureConfig(a);
      git(sub, 'config', 'filter.x.clean', 'x');
      expect((await port.enforceConfig({ ...a, snapshot: snapA })).changes).toEqual([expect.objectContaining({ kind: 'added', key: 'filter.x.clean', restored: true })]);
      expect([get(sub, 'filter.x.clean'), get(sub, 'remote.origin.url')]).toEqual([null, url]);
      if (snapB) expect(await port.enforceConfig({ ...b, snapshot: snapB })).toEqual({ changes: [] });
    }
    const snap = await port.captureConfig(a);
    const added = path.join(a.gitDir, 'modules', 'moi');
    // Không dùng `fs.cpSync`: Node 22 trên Windows sập khi đường dẫn có dấu.
    git(a.sub, 'clone', '-q', '--bare', '.', added);
    git(added, 'config', 'core.worktree', a.sub);
    const { changes } = await port.enforceConfig({ ...a, snapshot: snap });
    expect(changes.map((c) => c.key).sort()).toEqual(expect.arrayContaining(['core.worktree', 'remote.origin.url']));
    expect(changes.every((c) => c.file.startsWith(added))).toBe(true);
  }, 60_000);
});
