// T-08-04: cây sạch cả trong submodule (02 §6.4, INV-07) và đọc diff cho policy / session.diff (F08 R8–R9, F03 R5).
import fs from 'node:fs';
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type GitClient, GitCommandError, WorkspaceError, cleanTree, commitsBetween, worktreeGitDir, filePatch, inSparseCone, initializedSubmodules, parseNumstat, parseRaw, pinGit, readDiff, showFile } from '../src/index.ts';
import { copyDir, initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { rangePatch } from './range-patch.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();

async function commit(dir: string, msg: string): Promise<string> {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', msg]);
  return git.out(dir, ['rev-parse', 'HEAD']);
}

const WT = 'worktree phiên';
/** `thư viện` (nguồn của submodule), chỉ đọc; ca nào ghi vào thì dùng `ownLib`. */
const library = once(async () => {
  const sub = path.join(tmp('clean lib '), 'thư viện');
  await initRepo(git, sub, { '.gitignore': 'out/\n', 'lib.ts': 'export {};\n' });
  return sub;
});
async function build(sub: string, init: boolean): Promise<string> {
  const root = tmp('clean sub ');
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, { '.gitignore': 'node_modules/\n', 'a.ts': 'a' });
  await git.run(repo, ['submodule', 'add', '-q', sub, 'vendor/lib']);
  await commit(repo, 'add submodule');
  const wt = path.join(root, WT);
  await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
  if (init) await git.run(wt, ['submodule', 'update', '--init', '-q']);
  return root;
}
/** Khoá `init` = submodule đã khởi tạo trong worktree. */
const template = once(async (key) => build(await library(''), key === 'init'));

/**
 * Bản chép riêng của repo chính có submodule `vendor/lib`, và worktree liên kết của session (`git worktree add`, submodule đã khởi
 * tạo: gitdir ở `.git/worktrees/<id>/modules/`, ngoài worktree) — như worktree thật do T-10-04 tạo.
 */
async function withSubmodule(opts: { init?: boolean; ownLib?: boolean } = {}): Promise<{ repo: string; wt: string; gitDir: string; subDir: string; sub: string }> {
  const init = opts.init !== false;
  let sub = await library('');
  let root: string;
  if (opts.ownLib === true) {
    sub = path.join(copyTemplate(path.dirname(sub)), path.basename(sub));
    root = await build(sub, init);
  } else root = copyTemplate(await template(init ? 'init' : ''));
  const [repo, wt] = [path.join(root, 'repo'), path.join(root, WT)];
  const subDir = path.join(wt, 'vendor', 'lib');
  if (opts.ownLib !== true) await refresh(git, repo, wt, ...(init ? [subDir] : []));
  // Engine lấy gitdir lúc tạo worktree, trước khi agent chạy (addWorktree / createSessionWorktree trả `gitDir`).
  const gitDir = await worktreeGitDir(git, repo, wt);
  return { repo, sub, wt, gitDir, subDir };
}

const userTemplate = once(async () => {
  const root = tmp('clean user ');
  const user = path.join(root, 'user');
  await git.run(root, ['clone', '-q', path.join(await template('init'), 'repo'), user]);
  await git.run(user, ['submodule', 'update', '--init', '-q']);
  return root;
});
/** Checkout thật của dev: bản clone có submodule đã khởi tạo (gitdir ở `.git/modules`, có `core.worktree`). */
async function userCheckout(): Promise<{ user: string; userSub: string }> {
  const user = path.join(copyTemplate(await userTemplate('')), 'user');
  const userSub = path.join(user, 'vendor', 'lib');
  await refresh(git, user, userSub);
  return { user, userSub };
}

async function cleanError(wt: string, gitDir?: string): Promise<WorkspaceError> {
  const err = await cleanTree(git, { worktree: wt, ...(gitDir !== undefined ? { gitDir } : {}), keepDirs: [] }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(WorkspaceError);
  return err as WorkspaceError;
}

/** Git trên Windows đặt `.git` ở chế độ ẩn; ghi đè file ẩn bị EPERM nên xoá rồi tạo lại. */
function replaceGitfile(dir: string, gitdir: string): void {
  fs.rmSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${gitdir}\n`);
}

/** Script ghi file đánh dấu khi được gọi (để biết git có chạy chương trình do agent đặt hay không). */
function markerScript(exitCode: number): { marker: string; command: string } {
  const dir = tmp('clean marker ');
  const marker = path.join(dir, 'đã chạy.txt').replace(/\\/g, '/');
  const script = path.join(dir, 'hook.sh');
  fs.writeFileSync(script, `#!/bin/sh\necho ran > "${marker}"\nexit ${exitCode}\n`, { mode: 0o755 });
  return { marker, command: `"${script.replace(/\\/g, '/')}"` };
}

describe('cleanTree trong submodule (02 §6.4, INV-07)', { timeout: 60_000 }, () => {
  it('xoá file chưa commit / ignore / repo lồng trong submodule; giữ cache_dirs ở cả hai', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    write(subDir, { 'untracked.ts': 'x', 'out/build.js': 'x', 'node_modules/p/i.js': 'cache' });
    write(wt, { 'npm.cmd': '@echo', 'node_modules/q/i.js': 'cache' });
    await initRepo(git, path.join(subDir, 'evil'), { 'hidden.ts': 'giấu' });
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: ['node_modules'] });
    for (const gone of ['untracked.ts', 'out', 'evil']) expect(fs.existsSync(path.join(subDir, gone))).toBe(false);
    expect(fs.existsSync(path.join(wt, 'npm.cmd'))).toBe(false);
    expect(fs.existsSync(path.join(subDir, 'node_modules/p/i.js'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'node_modules/q/i.js'))).toBe(true);
    expect(fs.existsSync(path.join(subDir, 'lib.ts'))).toBe(true);
  });

  it('file đã track trong submodule bị sửa → dirty_tree, không xoá gì', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    write(subDir, { 'lib.ts': 'sửa', 'tmp.txt': 'x' });
    expect((await cleanError(wt, gitDir)).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(subDir, 'tmp.txt'))).toBe(true);
  });

  it('thư mục submodule bị thay bằng junction tới checkout của dev → từ chối, không xoá file ngoài worktree', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    const { userSub } = await userCheckout();
    write(userSub, { 'secret.txt': 'chưa commit', 'node_modules/p/i.js': 'cache' });
    fs.rmSync(subDir, { recursive: true, force: true });
    fs.symlinkSync(userSub, subDir, 'junction');
    write(wt, { 'x.tmp': 'x' });
    expect((await cleanError(wt, gitDir)).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(userSub, 'secret.txt'))).toBe(true);
    expect(fs.existsSync(path.join(userSub, 'node_modules/p/i.js'))).toBe(true);
  });

  it('file .git của submodule trỏ tới gitdir của checkout khác (core.worktree ở ngoài) → từ chối, không xoá gì ở đó', async () => {
    const { subDir, wt, gitDir } = await withSubmodule();
    const { userSub } = await userCheckout();
    write(userSub, { 'secret.txt': 'chưa commit' });
    replaceGitfile(subDir, await git.out(userSub, ['rev-parse', '--absolute-git-dir']));
    expect((await cleanError(wt, gitDir)).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(userSub, 'secret.txt'))).toBe(true);
  });

  it('submodule có thư mục .git do agent tạo, đặt core.fsmonitor → từ chối, chương trình không chạy', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    const realGitdir = await git.out(subDir, ['rev-parse', '--absolute-git-dir']);
    const fake = path.join(subDir, '.git-giả');
    copyDir(realGitdir, fake);
    fs.rmSync(path.join(subDir, '.git'));
    fs.renameSync(fake, path.join(subDir, '.git'));
    const cfg = path.join(subDir, '.git', 'config');
    const { marker, command } = markerScript(1);
    await git.run(path.dirname(marker), ['config', '--file', cfg, '--unset', 'core.worktree']);
    await git.run(path.dirname(marker), ['config', '--file', cfg, 'core.fsmonitor', command]);
    write(subDir, { 'x.tmp': 'x' });
    const err = await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] }).catch((e: unknown) => e);
    expect(fs.existsSync(marker)).toBe(false);
    expect((err as WorkspaceError).reason).toBe('dirty_tree');
  });

  it('agent đặt core.fsmonitor vào config dùng chung của repo (git config trong worktree) → lệnh git của cleanTree không chạy nó', async () => {
    const { wt, gitDir } = await withSubmodule({ init: false });
    const { marker, command } = markerScript(1);
    await git.run(wt, ['config', 'core.fsmonitor', command]);
    write(wt, { 'x.tmp': 'x' });
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
  });

  it('gốc không phải worktree liên kết (thư mục .git trong cây) → từ chối, không xoá gì', async () => {
    const { repo } = await withSubmodule();
    write(repo, { 'x.tmp': 'x' });
    expect((await cleanError(repo, path.join(repo, '.git'))).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(repo, 'x.tmp'))).toBe(true);
  });

  it('file .git ở gốc trỏ sang gitdir giả (trong TEMP) đã commit file sửa → từ chối; gitdir thật vẫn thấy file bị sửa', async () => {
    const { repo, wt, gitDir } = await withSubmodule({ init: false });
    // Gitdir giả của agent: clone cùng repo (HEAD, index khớp cây), rồi commit file sửa vào đó → cây "sạch" theo nó.
    const evil = path.join(tmp('clean gitdir giả '), 'evil');
    await git.run(path.dirname(evil), ['clone', '-q', '--no-checkout', repo, evil]);
    replaceGitfile(wt, path.join(evil, '.git').replace(/\\/g, '/'));
    await git.run(wt, ['reset', '-q']);
    await git.run(wt, ['config', 'user.name', 'agent']);
    await git.run(wt, ['config', 'user.email', 'agent@example.invalid']);
    expect(await git.out(wt, ['status', '--porcelain', '--untracked-files=no'])).toBe('');
    write(wt, { 'a.ts': 'sửa', 'x.tmp': 'x' });
    await git.run(wt, ['add', 'a.ts']);
    await git.run(wt, ['commit', '-q', '-m', 'giấu']);
    expect((await cleanError(wt, gitDir)).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
    const real = await git.out(wt, [`--git-dir=${gitDir}`, `--work-tree=${wt}`, 'status', '--porcelain', '--untracked-files=no']);
    expect(real).toContain('a.ts');
  });

  it('agent đổi file commondir của gitdir đã ghim sang bản chép .git chung có filter → từ chối, chương trình không chạy', async () => {
    const { repo, wt, gitDir } = await withSubmodule({ init: false });
    const common = path.join(repo, '.git');
    const copy = path.join(tmp('clean commondir '), 'common');
    copyDir(common, copy);
    const { marker, command } = markerScript(0);
    await git.run(path.dirname(marker), ['config', '--file', path.join(copy, 'config'), 'filter.x.clean', command]);
    write(wt, { '.gitattributes': '* filter=x\n', 'x.tmp': 'x' });
    // Chạm file đã track (nội dung giữ nguyên) để git status phải băm lại qua filter.
    const later = new Date(Date.now() + 5_000);
    fs.utimesSync(path.join(wt, 'a.ts'), later, later);
    fs.writeFileSync(path.join(gitDir, 'commondir'), `${copy.replace(/\\/g, '/')}\n`);
    const err = await cleanError(wt, gitDir);
    expect(fs.existsSync(marker)).toBe(false);
    expect(err.reason).toBe('dirty_tree');
    expect(err.message).toContain('commondir');
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
  });

  it('client ghim (`pinGit`) đọc config của thư mục chung thật dù commondir bị đổi sang bản chép (GIT_COMMON_DIR)', async () => {
    const { repo, wt, gitDir } = await withSubmodule({ init: false });
    const copy = path.join(tmp('pin common '), 'common');
    copyDir(path.join(repo, '.git'), copy);
    await git.run(copy, ['config', '--file', path.join(copy, 'config'), 'filter.x.clean', 'giả']);
    fs.writeFileSync(path.join(gitDir, 'commondir'), `${copy.replace(/\\/g, '/')}\n`);
    const pinned = pinGit(git, wt, gitDir, path.join(repo, '.git'));
    const res = await pinned.run(wt, ['config', '--get', 'filter.x.clean'], { okCodes: [0, 1] });
    expect(res.exitCode).toBe(1);
    expect(await pinned.out(wt, ['rev-parse', '--git-common-dir'])).not.toContain('pin common');
  });

  it('gitdir của submodule có file commondir (trỏ sang bản chép) → từ chối, không xoá gì', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    const subGit = await git.out(subDir, ['rev-parse', '--absolute-git-dir']);
    const copy = path.join(tmp('clean commondir sub '), 'common');
    copyDir(subGit, copy);
    fs.writeFileSync(path.join(subGit, 'commondir'), `${copy.replace(/\\/g, '/')}\n`);
    write(subDir, { 'x.tmp': 'x' });
    const err = await cleanError(wt, gitDir);
    expect(err.reason).toBe('dirty_tree');
    expect(err.message).toContain('commondir');
    expect(fs.existsSync(path.join(subDir, 'x.tmp'))).toBe(true);
  });

  it('thiếu gitDir đã ghim → từ chối, không xoá gì', async () => {
    const { wt } = await withSubmodule({ init: false });
    write(wt, { 'x.tmp': 'x' });
    expect((await cleanError(wt)).reason).toBe('dirty_tree');
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
  });

  it.each([['--skip-worktree'], ['--assume-unchanged']])('agent giấu file đã sửa bằng `update-index %s` (gốc và submodule) → từ chối, không xoá gì', async (flag) => {
    for (const where of ['gốc', 'submodule'] as const) {
      const { wt, gitDir, subDir } = await withSubmodule();
      const dir = where === 'gốc' ? wt : subDir;
      const file = where === 'gốc' ? 'a.ts' : 'lib.ts';
      await git.run(dir, ['update-index', flag, file]);
      write(dir, { [file]: 'agent sửa, chưa commit\n' });
      write(wt, { 'x.tmp': 'x' });
      const err = await cleanError(wt, gitDir);
      expect(err.reason, where).toBe('dirty_tree');
      expect(err.message, where).toContain(file);
      expect(fs.existsSync(path.join(wt, 'x.tmp')), where).toBe(true);
    }
  });

  it.each([['--skip-worktree'], ['--assume-unchanged']])('agent đặt cờ `%s` rồi xoá file đã track (gốc và submodule) → từ chối, không xoá gì', async (flag) => {
    for (const where of ['gốc', 'submodule'] as const) {
      const { wt, gitDir, subDir } = await withSubmodule();
      const dir = where === 'gốc' ? wt : subDir;
      const file = where === 'gốc' ? 'a.ts' : 'lib.ts';
      await git.run(dir, ['update-index', flag, file]);
      fs.rmSync(path.join(dir, file));
      write(wt, { 'x.tmp': 'x' });
      expect(await git.out(dir, ['status', '--porcelain', '--untracked-files=no']), where).toBe('');
      const err = await cleanError(wt, gitDir);
      expect(err.reason, where).toBe('dirty_tree');
      expect(err.message, where).toContain(file);
      expect(fs.existsSync(path.join(wt, 'x.tmp')), where).toBe(true);
    }
  });

  it('agent sửa file đã track giữ nguyên kích thước và đặt lại mtime cũ (gốc và submodule) → từ chối, không xoá gì', async () => {
    for (const where of ['gốc', 'submodule'] as const) {
      const { wt, gitDir, subDir } = await withSubmodule();
      const dir = where === 'gốc' ? wt : subDir;
      const file = where === 'gốc' ? 'a.ts' : 'lib.ts';
      const full = path.join(dir, file);
      // Như Windows (ctime là giờ tạo file, ghi đè không đổi): git chỉ so kích thước + mtime.
      await git.run(dir, ['config', 'core.trustctime', 'false']);
      const old = new Date('2020-01-01T00:00:00Z');
      fs.utimesSync(full, old, old);
      await git.run(dir, ['update-index', '-q', '--refresh']);
      const before = fs.readFileSync(full, 'utf8');
      fs.writeFileSync(full, 'X'.repeat(Buffer.byteLength(before)));
      fs.utimesSync(full, old, old);
      write(wt, { 'x.tmp': 'x' });
      expect(await git.out(dir, ['status', '--porcelain', '--untracked-files=no']), where).toBe('');
      const err = await cleanError(wt, gitDir);
      expect(err.reason, where).toBe('dirty_tree');
      expect(err.message, where).toContain(file);
      expect(fs.existsSync(path.join(wt, 'x.tmp')), where).toBe(true);
    }
  });

  it('worktree sparse (cone lưu lúc tạo): file ngoài cone không có trên đĩa → vẫn làm sạch; thiếu `sparse` → từ chối', async () => {
    const root = tmp('clean sparse ');
    const repo = path.join(root, 'repo');
    await initRepo(git, repo, { 'a.ts': 'a', 'trong/x.ts': 'x', 'ngoài/y.ts': 'y', 'cha/nhanh/z.ts': 'z', 'cha/w.ts': 'w' });
    const base = await git.out(repo, ['rev-parse', 'HEAD']);
    const wt = path.join(root, 'wt sparse');
    const sparse = ['trong', 'cha/nhanh'];
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-clean', startSha: base, sparse });
    expect(fs.existsSync(path.join(wt, 'ngoài', 'y.ts'))).toBe(false);
    write(wt, { 'x.tmp': 'x' });
    expect((await cleanError(wt, gitDir)).message).toContain('ngoài/y.ts');
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse });
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
  });

  it('worktree sparse: agent đặt cờ rồi xoá file trong cone, hoặc tạo lại file ngoài cone với nội dung khác → từ chối', async () => {
    const root = tmp('clean sparse 2 ');
    const repo = path.join(root, 'repo');
    await initRepo(git, repo, { 'a.ts': 'a', 'trong/x.ts': 'x', 'ngoài/y.ts': 'y' });
    const base = await git.out(repo, ['rev-parse', 'HEAD']);
    const sparse = ['trong'];
    for (const ca of ['xoá trong cone', 'tạo lại ngoài cone'] as const) {
      const wt = path.join(root, `wt ${ca}`);
      const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: `aidev/s6/sparse-${ca === 'xoá trong cone' ? 'a' : 'b'}`, startSha: base, sparse });
      if (ca === 'xoá trong cone') {
        await git.run(wt, ['update-index', '--skip-worktree', 'trong/x.ts']);
        fs.rmSync(path.join(wt, 'trong', 'x.ts'));
      } else {
        write(wt, { 'ngoài/y.ts': 'agent sửa' });
      }
      const err = await cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse }).catch((e: unknown) => e);
      expect((err as WorkspaceError).reason, ca).toBe('dirty_tree');
      expect((err as WorkspaceError).message, ca).toContain(ca === 'xoá trong cone' ? 'x.ts' : 'y.ts');
    }
  });

  it('inSparseCone: gốc, dưới thư mục cone, file trực tiếp trong thư mục cha của cone', () => {
    const dirs = ['a/b'];
    for (const p of ['x.ts', 'a/b/c.ts', 'a/b/d/e.ts', 'a/f.ts']) expect(inSparseCone(p, dirs), p).toBe(true);
    for (const p of ['a/g/h.ts', 'z/x.ts', 'a/bb/c.ts']) expect(inSparseCone(p, dirs), p).toBe(false);
  });

  it('junction / symlink chưa track trỏ ra ngoài (ở gốc, trong thư mục chưa track, trong submodule) → chỉ gỡ link, đích còn nguyên', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    const outside = tmp('clean ngoài ');
    write(outside, { 'a/secret.txt': 'x', 'b/secret.txt': 'x', 'c/secret.txt': 'x' });
    fs.symlinkSync(path.join(outside, 'a'), path.join(wt, 'link-a'), 'junction');
    fs.mkdirSync(path.join(wt, 'build'));
    fs.symlinkSync(path.join(outside, 'b'), path.join(wt, 'build', 'link-b'), 'junction');
    fs.symlinkSync(path.join(outside, 'c'), path.join(subDir, 'link-c'), 'junction');
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
    for (const d of ['a', 'b', 'c']) expect(fs.existsSync(path.join(outside, d, 'secret.txt'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'link-a'))).toBe(false);
    expect(fs.existsSync(path.join(wt, 'build'))).toBe(false);
    expect(fs.existsSync(path.join(subDir, 'link-c'))).toBe(false);
  });

  it('submodule có đường dẫn kết thúc `worktrees/<tên>` (gitdir trong modules/…/worktrees/) → làm sạch bình thường', async () => {
    const root = tmp('clean sub wt ');
    const sub = path.join(root, 'công cụ');
    await initRepo(git, sub, { 'c.ts': 'c' });
    const repo = path.join(root, 'repo');
    await initRepo(git, repo, { 'a.ts': 'a' });
    await git.run(repo, ['submodule', 'add', '-q', sub, 'tools/worktrees/c']);
    await commit(repo, 'add submodule');
    const wt = path.join(root, 'worktree phiên');
    await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
    await git.run(wt, ['submodule', 'update', '--init', '-q']);
    const gitDir = await worktreeGitDir(git, repo, wt);
    const subDir = path.join(wt, 'tools', 'worktrees', 'c');
    write(subDir, { 'x.tmp': 'x' });
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
    expect(fs.existsSync(path.join(subDir, 'x.tmp'))).toBe(false);
    expect(await ws.commitAll({ worktree: wt, message: 'không đổi', gitDir })).toEqual({ sha: null });
  });

  it('submodule chưa khởi tạo → bỏ qua, không lỗi', async () => {
    const { wt, gitDir } = await withSubmodule({ init: false });
    write(wt, { 'x.tmp': 'x' });
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
  });
});

describe('commit kiểm submodule như cleanTree (review Duet #225)', { timeout: 60_000 }, () => {
  /** Thay `.git` của submodule bằng thư mục có `filter.x.clean` (+ `.gitattributes`), sửa file giữ nguyên kích thước. */
  async function fakeSubmoduleFilter(subDir: string): Promise<string> {
    const realGitdir = await git.out(subDir, ['rev-parse', '--absolute-git-dir']);
    const fake = path.join(subDir, '.git-giả');
    copyDir(realGitdir, fake);
    fs.rmSync(path.join(subDir, '.git'));
    fs.renameSync(fake, path.join(subDir, '.git'));
    const cfg = path.join(subDir, '.git', 'config');
    const { marker, command } = markerScript(0);
    await git.run(path.dirname(marker), ['config', '--file', cfg, '--unset', 'core.worktree']);
    await git.run(path.dirname(marker), ['config', '--file', cfg, 'filter.x.clean', command]);
    write(subDir, { '.gitattributes': '* filter=x\n', 'lib.ts': 'export {}!\n' });
    const later = new Date(Date.now() + 5_000);
    fs.utimesSync(path.join(subDir, 'lib.ts'), later, later);
    return marker;
  }

  it('commitAll / commit: thư mục .git giả trong submodule có filter → dirty_tree, chương trình không chạy, không commit', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    const marker = await fakeSubmoduleFilter(subDir);
    const head = await git.out(wt, ['rev-parse', 'HEAD']);
    write(wt, { 'b.ts': 'b' });
    // Gọi lần lượt (hàm, không phải promise tạo sẵn): promise bị từ chối trước khi có `catch` là lỗi chưa xử lý.
    for (const call of [
      () => ws.commitAll({ worktree: wt, message: 'x' }),
      () => ws.commitAll({ worktree: wt, message: 'x', gitDir }),
      () => ws.commit({ worktree: wt, message: 'x', identity: { name: 'Dev', email: 'dev@example.invalid' }, trailers: [], baseSha: head, gitDir }),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WorkspaceError);
      expect((err as WorkspaceError).reason).toBe('dirty_tree');
      expect((err as WorkspaceError).message).toContain('Không commit');
    }
    expect(fs.existsSync(marker)).toBe(false);
    expect(await git.out(wt, ['rev-parse', 'HEAD'])).toBe(head);
    expect(await git.out(wt, ['diff', '--cached', '--name-only'])).toBe('');
  });

  it('agent gỡ gitlink khỏi index (update-index --force-remove / rm --cached) rồi thay .git giả → commit vẫn dirty_tree, chương trình không chạy', async () => {
    for (const withGitDir of [false, true]) {
      const { wt, gitDir, subDir } = await withSubmodule();
      // Lệnh chỉ chạm index, không hỏi trạng thái submodule (`rm --cached` thì có thể hỏi).
      await git.run(wt, ['update-index', '--force-remove', 'vendor/lib']);
      const marker = await fakeSubmoduleFilter(subDir);
      const head = await git.out(wt, ['rev-parse', 'HEAD']);
      write(wt, { 'b.ts': 'b' });
      const identity = { name: 'Dev', email: 'dev@example.invalid' };
      for (const call of [
        () => ws.commitAll({ worktree: wt, message: 'x', ...(withGitDir ? { gitDir } : {}) }),
        () => ws.commit({ worktree: wt, message: 'x', identity, trailers: [], baseSha: head, ...(withGitDir ? { gitDir } : {}) }),
      ]) {
        const err = await call().catch((e: unknown) => e);
        expect(err, `gitDir: ${withGitDir}`).toBeInstanceOf(WorkspaceError);
        expect((err as WorkspaceError).reason).toBe('dirty_tree');
      }
      expect(fs.existsSync(marker), `gitDir: ${withGitDir}`).toBe(false);
      expect(await git.out(wt, ['rev-parse', 'HEAD'])).toBe(head);
    }
  });

  it('repo lồng mới do agent tạo (không có trong index lẫn HEAD) → add -A thêm gitlink, kiểm lại trước commit → dirty_tree', async () => {
    const { wt, gitDir } = await withSubmodule({ init: false });
    const nested = path.join(wt, 'tools', 'lồng');
    await initRepo(git, nested, { 'n.ts': 'n' });
    const head = await git.out(wt, ['rev-parse', 'HEAD']);
    const err = await ws.commitAll({ worktree: wt, message: 'x', gitDir }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkspaceError);
    expect((err as WorkspaceError).reason).toBe('dirty_tree');
    expect((err as WorkspaceError).message).toContain('Không commit');
    expect(await git.out(wt, ['rev-parse', 'HEAD'])).toBe(head);
  });

  it('initializedSubmodules: gitlink bị gỡ khỏi index nhưng còn trong HEAD vẫn được liệt kê', async () => {
    const { wt } = await withSubmodule();
    await git.run(wt, ['update-index', '--force-remove', 'vendor/lib']);
    expect(await initializedSubmodules(git, wt)).toEqual(['vendor/lib']);
  });

  it('commit có gitDir: file .git ở gốc trỏ sang gitdir khác → dirty_tree, không add', async () => {
    const { wt, gitDir } = await withSubmodule({ init: false });
    const other = await withSubmodule({ init: false });
    replaceGitfile(wt, other.gitDir.replace(/\\/g, '/'));
    write(wt, { 'b.ts': 'b' });
    const err = await ws.commitAll({ worktree: wt, message: 'x', gitDir }).catch((e: unknown) => e);
    expect((err as WorkspaceError).reason).toBe('dirty_tree');
    expect(await git.out(other.wt, ['status', '--porcelain'])).toBe('');
  });

  it('đối chứng: submodule do git tạo → commitAll / commit chạy bình thường, có và không có gitDir', async () => {
    const { wt, gitDir, subDir } = await withSubmodule();
    write(wt, { 'b.ts': 'b' });
    expect((await ws.commitAll({ worktree: wt, message: 'b' })).sha).toMatch(/^[0-9a-f]{40}$/);
    write(wt, { 'c.ts': 'c' });
    expect((await ws.commitAll({ worktree: wt, message: 'c', gitDir })).sha).toMatch(/^[0-9a-f]{40}$/);
    write(wt, { 'd.ts': 'd' });
    write(subDir, { 'lib.ts': 'export {}!\n' });
    const head = await git.out(wt, ['rev-parse', 'HEAD']);
    const identity = { name: 'Dev', email: 'dev@example.invalid' };
    expect((await ws.commit({ worktree: wt, message: 'd', identity, trailers: [], baseSha: head, gitDir })).sha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('readDiff (diff --raw -z + numstat)', { timeout: 60_000 }, () => {
  it('thêm / sửa / xoá / đổi tên / nhị phân / mode / gitlink, tên file có khoảng trắng và Unicode', async () => {
    const { repo, sub } = await withSubmodule({ ownLib: true });
    write(repo, { 'đổi tên.ts': 'line\n'.repeat(20), 'bỏ.ts': 'x\n', 'run.sh': 'echo\n' });
    const base = await commit(repo, 'base');
    await git.run(repo, ['mv', 'đổi tên.ts', 'đã đổi.ts']);
    fs.rmSync(path.join(repo, 'bỏ.ts'));
    write(repo, { 'a.ts': 'a\nb\n', 'npm.cmd': '@echo\n', 'img.bin': '\u0000\u0001\u0002' });
    write(sub, { 'more.ts': 'x' });
    await commit(sub, 'tiến');
    await git.run(path.join(repo, 'vendor', 'lib'), ['pull', '-q', 'origin', 'main']);
    await git.run(repo, ['add', '-A']);
    await git.run(repo, ['update-index', '--chmod=+x', 'run.sh']); // sau `add -A` (Linux: core.fileMode đặt lại mode)
    await git.run(repo, ['commit', '-q', '-m', 'thay đổi']);
    const head = await git.out(repo, ['rev-parse', 'HEAD']);

    const diff = await readDiff(git, repo, base, head);
    const by = new Map(diff.map((d) => [d.path, d]));
    expect(by.get('a.ts')).toMatchObject({ status: 'M', oldPath: null, added: 2, deleted: 1 });
    expect(by.get('npm.cmd')).toMatchObject({ status: 'A', oldMode: '000000', newMode: '100644', added: 1 });
    expect(by.get('bỏ.ts')).toMatchObject({ status: 'D', newMode: '000000', deleted: 1 });
    expect(by.get('đã đổi.ts')).toMatchObject({ status: 'R', oldPath: 'đổi tên.ts', added: 0, deleted: 0 });
    expect(by.get('img.bin')).toMatchObject({ status: 'A', added: null, deleted: null });
    expect(by.get('run.sh')).toMatchObject({ status: 'M', oldMode: '100644', newMode: '100755' });
    expect(by.get('vendor/lib')).toMatchObject({ status: 'M', oldMode: '160000', newMode: '160000' });
    expect(diff).toHaveLength(7);
  });

  it('chỉ nhận sha đầy đủ (không nhận ref hay tuỳ chọn)', async () => {
    const repo = path.join(tmp('diff ref '), 'r');
    const sha = await initRepo(git, repo);
    await expect(readDiff(git, repo, 'main', sha)).rejects.toThrow(/sha/);
    await expect(readDiff(git, repo, '--output=x', sha)).rejects.toThrow(/sha/);
  });

  it('parseRaw / parseNumstat: bản ghi đổi tên và chép', () => {
    const raw = ':100644 100644 aaa bbb R090\0cũ.ts\0mới.ts\0:000000 100755 000 ccc A\0x.sh\0:100644 100644 ddd eee C075\0a\0b\0';
    expect(parseRaw(raw)).toEqual([
      { status: 'R', oldPath: 'cũ.ts', path: 'mới.ts', oldMode: '100644', newMode: '100644' },
      { status: 'A', oldPath: null, path: 'x.sh', oldMode: '000000', newMode: '100755' },
      { status: 'C', oldPath: 'a', path: 'b', oldMode: '100644', newMode: '100644' },
    ]);
    expect(parseNumstat('3\t1\t\0cũ.ts\0mới.ts\0-\t-\timg.png\0')).toEqual([
      { path: 'mới.ts', added: 3, deleted: 1 },
      { path: 'img.png', added: null, deleted: null },
    ]);
  });
});

describe('showFile / commitsBetween / filePatch', { timeout: 60_000 }, () => {
  it('showFile: nội dung ở commit; không có file / thư mục / quá trần → null', async () => {
    const repo = path.join(tmp('show '), 'r');
    const sha = await initRepo(git, repo, { 'package.json': '{"scripts":{}}', 'src/a.ts': 'a' });
    write(repo, { 'package.json': 'chưa commit' });
    expect(await showFile(git, repo, sha, 'package.json')).toBe('{"scripts":{}}');
    expect(await showFile(git, repo, sha, 'nope.ts')).toBeNull();
    expect(await showFile(git, repo, sha, 'src')).toBeNull();
    expect(await showFile(git, repo, sha, 'package.json', 5)).toBeNull();
  });

  it('commitsBetween: cũ trước, kèm file từng commit chạm', async () => {
    const repo = path.join(tmp('range '), 'r');
    const base = await initRepo(git, repo);
    write(repo, { '.aidev/memory/a.md': 'm' });
    const c1 = await commit(repo, 'memory');
    write(repo, { 'src/x.ts': 'x', '.aidev/memory/a.md': 'm2' });
    const c2 = await commit(repo, 'code');
    expect(await commitsBetween(git, repo, base, c2)).toEqual([
      { sha: c1, files: ['.aidev/memory/a.md'] },
      { sha: c2, files: ['.aidev/memory/a.md', 'src/x.ts'] },
    ]);
    expect(await commitsBetween(git, repo, c2, c2)).toEqual([]);
  });

  it('rangePatch: chỉ file trong `show`, tên so nguyên văn, `hide` thắng cả khi đường dẫn cha nằm trong `show`; quá trần → null', async () => {
    const repo = path.join(tmp('range patch '), 'r');
    const base = await initRepo(git, repo, { 'cấu hình': 'cũ\n', '[ab].ts': '1\n', 'a.ts': '1\n' });
    fs.rmSync(path.join(repo, 'cấu hình'));
    write(repo, { 'cấu hình/.env': 'MAT=1\n', '[ab].ts': 'ngoặc\n', 'a.ts': 'khác\n' });
    const range = { from: base, to: await commit(repo, 'c') };
    const p = await rangePatch(git, repo, range, { show: ['cấu hình', '[ab].ts'], hide: ['cấu hình/.env'] });
    expect(p).toContain('--- a/cấu hình');
    expect(p).toContain('+ngoặc');
    expect(p).not.toContain('MAT=1');
    expect(p).not.toContain('+khác');
    const small = { ...git, run: (d: string, a: readonly string[], o?: object) => git.run(d, a, { ...o, ...(a.includes('-p') ? { maxOutputBytes: 20 } : {}) }) };
    expect(await rangePatch(small, repo, range, { show: ['a.ts'], hide: [] })).toBeNull();
  });

  it('filePatch: submodule đổi commit → hai sha, bất kể `diff.submodule` trong config', async () => {
    const repo = path.join(tmp('diff submodule '), 'repo');
    const one = await initRepo(git, repo, { 'a.ts': 'a\n' });
    const link = async (sha: string): Promise<string> => {
      await git.run(repo, ['update-index', '--add', '--cacheinfo', `160000,${sha},sm`]);
      await git.run(repo, ['commit', '-q', '-m', sha.slice(0, 7)]);
      return git.out(repo, ['rev-parse', 'HEAD']);
    };
    const from = await link(one);
    const to = await link(from);
    for (const v of ['log', 'diff']) {
      await git.run(repo, ['config', 'diff.submodule', v]);
      const { patch } = await filePatch(git, repo, { from, to }, { path: 'sm' }, 10_000);
      expect(patch, v).toContain(`-Subproject commit ${one}\n+Subproject commit ${from}`);
    }
  });

  it('filePatch: hunk của một file, đổi tên, cắt ở trần, nhị phân', async () => {
    const repo = path.join(tmp('patch '), 'r');
    const base = await initRepo(git, repo, { 'a.ts': 'a\n', 'old.ts': 'x\n'.repeat(30) });
    write(repo, { 'a.ts': `a\n${'thêm dòng\n'.repeat(200)}`, 'img.bin': '\u0000\u0001' });
    await git.run(repo, ['mv', 'old.ts', 'new.ts']);
    const head = await commit(repo, 'c');
    const p = await filePatch(git, repo, { from: base, to: head }, { path: 'a.ts' }, 1_000_000);
    expect(p).toMatchObject({ truncated: false, binary: false });
    expect(p.patch).toContain('+thêm dòng');
    const cut = await filePatch(git, repo, { from: base, to: head }, { path: 'a.ts' }, 300);
    expect(cut.truncated).toBe(true);
    expect(Buffer.byteLength(cut.patch)).toBeLessThanOrEqual(300);
    expect(cut.patch).not.toContain('\uFFFD');
    const ren = await filePatch(git, repo, { from: base, to: head }, { path: 'new.ts', oldPath: 'old.ts' }, 10_000);
    expect(ren.patch).toMatch(/rename from old\.ts/);
    expect(await filePatch(git, repo, { from: base, to: head }, { path: 'img.bin' }, 10_000)).toEqual({ patch: '', truncated: false, binary: true });
  });
});

/** Repo hai commit (`a.ts` đổi) dùng chung cho các ca chỉ thay kết quả của lệnh `git diff` / `rev-list`; không ca nào ghi vào. */
const twoCommits = (() => {
  let made: Promise<{ repo: string; from: string; to: string }> | undefined;
  return () =>
    (made ??= (async () => {
      const repo = path.join(tmp('two '), 'r');
      const from = await initRepo(git, repo, { 'a.ts': '1\n' });
      write(repo, { 'a.ts': '2\n' });
      return { repo, from, to: await commit(repo, 'c') };
    })());
})();

describe('rangePatch / filePatch: git trả quá trần đầu ra (kết quả `git diff` giả, không phụ thuộc tốc độ máy)', { timeout: 60_000 }, () => {
  const result = (over: Partial<ProcessResult>): ProcessResult => ({
    outcome: 'exited', exitCode: 0, stdout: '+phần cuối của patch\n', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...over,
  });
  /** Lệnh có `cmd` trả `r` (danh sách file của `rangePatch` đọc trước, quá trần thì ném). Như `createGitClient`: `outcome` khác `exited` hoặc exit ≠ 0 → ném. */
  const client = (r: ProcessResult, cmd: 'diff' | '-p'): GitClient => {
    const run: GitClient['run'] = (dir, args, o) => (!args.includes(cmd) ? git.run(dir, args, o) : r.outcome === 'exited' && r.exitCode === 0 ? Promise.resolve(r) : Promise.reject(new GitCommandError(args, r)));
    return { run, out: async (d, a, o) => (await run(d, a, o)).stdout.trim() };
  };
  const both = async (r: ProcessResult) => {
    const { repo, ...range } = await twoCommits();
    return { patch: () => rangePatch(client(r, '-p'), repo, range, { show: ['a.ts'], hide: [] }), file: () => filePatch(client(r, 'diff'), repo, range, { path: 'a.ts' }, 1000) };
  };

  it.each([
    ['git tự thoát, output đã bị cắt', { truncated: true }],
    ['bị kill vì quá trần', { outcome: 'output_limit', exitCode: null, truncated: true }],
  ] as const)('%s → rangePatch null; filePatch rỗng và truncated (không đưa ra phần cuối như thể là phần đầu)', async (_name, over) => {
    const { patch, file } = await both(result(over));
    expect(await patch()).toBeNull();
    expect(await file()).toEqual({ patch: '', truncated: true, binary: false });
  });

  // `truncated` có thể đi kèm lỗi khác: vẫn là lỗi, không phải "quá trần".
  it.each([
    ['timeout', { outcome: 'timeout', exitCode: null, truncated: true }],
    ['aborted', { outcome: 'aborted', exitCode: null, truncated: true }],
    ['spawn_error', { outcome: 'spawn_error', exitCode: null }],
    ['exit 128', { exitCode: 128 }],
  ] as const)('%s → vẫn ném GitCommandError', async (_name, over) => {
    const { patch, file } = await both(result(over));
    for (const p of [patch, file]) await expect(p()).rejects.toBeInstanceOf(GitCommandError);
  });
});

describe('readDiff / commitsBetween: danh sách quá trần đầu ra → ném, không trả danh sách thiếu (bước policy fail)', () => {
  /** Lệnh `cut` (`--raw`, `--numstat`, `rev-list`, `--batch`) trả output đã bị cắt (git tự thoát trước nhịp theo dõi). */
  const client = (cut: string): GitClient => {
    const run: GitClient['run'] = async (d, args, o) => ({ ...(await git.run(d, args, o)), ...(args.includes(cut) ? { truncated: true } : {}) });
    return { run, out: async (d, a, o) => (await run(d, a, o)).stdout.trim() };
  };

  it.each(['--raw', '--numstat'])('readDiff: %s bị cắt → WorkspaceError git_failed', async (cut) => {
    const { repo, from, to } = await twoCommits();
    expect(await readDiff(client('khong-co'), repo, from, to)).toEqual([{ status: 'M', path: 'a.ts', oldPath: null, oldMode: '100644', newMode: '100644', added: 1, deleted: 1 }]);
    await expect(readDiff(client(cut), repo, from, to)).rejects.toMatchObject({ name: WorkspaceError.name, reason: 'git_failed', message: expect.stringContaining('không đầy đủ') });
  });

  it.each(['rev-list', '--batch'])('commitsBetween: %s bị cắt → WorkspaceError git_failed', async (cut) => {
    const { repo, from, to } = await twoCommits();
    expect(await commitsBetween(client('khong-co'), repo, from, to)).toEqual([{ sha: to, files: ['a.ts'] }]);
    await expect(commitsBetween(client(cut), repo, from, to)).rejects.toMatchObject({ reason: 'git_failed' });
  });

  it('git thật, trần nhỏ: dù git tự thoát (truncated) hay bị kill (output_limit) đều ném, không bao giờ trả danh sách', async () => {
    const repo = path.join(tmp('diff cut '), 'r');
    const base = await initRepo(git, repo);
    write(repo, Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/tệp-${i}.ts`, `${i}\n`])));
    const head = await commit(repo, 'nhiều file');
    const small: GitClient = { ...git, run: (d, a, o) => git.run(d, a, { ...o, maxOutputBytes: 200 }) };
    expect(await readDiff(git, repo, base, head)).toHaveLength(40);
    await expect(readDiff(small, repo, base, head)).rejects.toBeInstanceOf(Error);
    await expect(commitsBetween(small, repo, base, head)).rejects.toBeInstanceOf(Error);
  }, 60_000);
});
