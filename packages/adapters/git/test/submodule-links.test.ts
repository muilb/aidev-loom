// Lệnh git của engine chỉ vào submodule qua gitdir mà config guard đã liệt kê và so (02 §6.4, F10 R2b, INV-07).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type GitClient, GitConfigChangedError, type GitConfigSnapshot, WorkspaceError, assertSubmodulesSafe, cleanTree } from '../src/index.ts';
import { linkCheck, openSubmodule } from '../src/submodule-links.ts';
import { copyDir, gitDirOf, initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
interface Setup {
  root: string;
  /** Repo nguồn của submodule, dùng chung, chỉ đọc. */
  libs: string;
  repo: string;
  wt: string;
  gitDir: string;
  /** Submodule: `sm`, `libs/hai`, và `in` lồng trong `sm`. */
  sm: string;
  two: string;
  inner: string;
  modules: string;
  snap: GitConfigSnapshot;
}
const capture = (s: Pick<Setup, 'wt' | 'gitDir'>): Promise<GitConfigSnapshot> => ws.captureConfig({ worktree: s.wt, gitDir: s.gitDir, globalFiles: [] });
const as = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

/** `lib1` (có `in` là `lib3`), `lib2`, `lib3`. */
const libraries = once(async () => {
  const root = tmp('gitlink lib ');
  const lib = async (name: string): Promise<string> => {
    await initRepo(git, path.join(root, name), { 'a.ts': `${name}\n` });
    return path.join(root, name);
  };
  const [one, , inner] = [await lib('lib1'), await lib('lib2'), await lib('lib3')];
  await git.run(one, ['submodule', 'add', '-q', inner, 'in']);
  await git.run(one, ['commit', '-q', '-m', 'in']);
  return root;
});
const WT = 'worktree phiên';
/** Repo có hai submodule và worktree của session; khoá `init` = submodule đã khởi tạo trong worktree. */
const template = once(async (key) => {
  const libs = await libraries('');
  const root = tmp('gitlink ');
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, { 'a.ts': 'a\n' });
  await git.run(repo, ['submodule', 'add', '-q', path.join(libs, 'lib1'), 'sm']);
  await git.run(repo, ['submodule', 'add', '-q', path.join(libs, 'lib2'), 'libs/hai']);
  await git.run(repo, ['commit', '-q', '-m', 'sub']);
  await ws.addWorktree({ repo, path: path.join(root, WT), branch: 'aidev/s6/link', startSha: await git.out(repo, ['rev-parse', 'HEAD']), submodules: key === 'init' });
  return root;
});

/** Mỗi ca một bản chép riêng của cả repo lẫn worktree. */
async function setup(init = true): Promise<Setup> {
  const root = copyTemplate(await template(init ? 'init' : ''));
  const [repo, wt] = [path.join(root, 'repo'), path.join(root, WT)];
  const gitDir = path.normalize(gitDirOf(wt));
  const s = { root, libs: await libraries(''), repo, wt, gitDir, sm: path.join(wt, 'sm'), two: path.join(wt, 'libs', 'hai'), inner: path.join(wt, 'sm', 'in'), modules: path.join(gitDir, 'modules') };
  await refresh(git, wt, ...(init ? [s.sm, s.two, s.inner] : []));
  return { ...s, snap: await capture(s) };
}
const enforce = async (s: Setup) => (await ws.enforceConfig({ snapshot: s.snap, gitDir: s.gitDir })).changes;
/** Trỏ `.git` của `sub` sang `gitDir`. Git trên Windows đặt file này ở chế độ ẩn, ghi đè bị EPERM: xoá rồi tạo lại. */
function point(sub: string, gitDir: string): void {
  fs.rmSync(path.join(sub, '.git'));
  fs.writeFileSync(path.join(sub, '.git'), `gitdir: ${gitDir}\n`);
}
/** Chép gitdir của `sub` sang `to` và trỏ `sub` tới đó. */
async function moveTo(sub: string, to: string): Promise<void> {
  const from = gitDirOf(sub);
  const copy = path.join(tmp('chép '), 'g');
  copyDir(from, copy);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(copy, to);
  await git.run(from, ['config', '--file', path.join(to, 'config'), 'core.worktree', sub]);
  point(sub, to);
}
/** Khai trong gitdir của `sub` một filter ghi file khi chạy, và làm git phải băm lại `a.ts`. */
async function armed(sub: string): Promise<() => boolean> {
  const flag = path.join(tmp('dấu '), 'đã chạy').replace(/\\/g, '/');
  const gitDir = gitDirOf(sub);
  await git.run(sub, ['config', '--file', path.join(gitDir, 'config'), 'filter.e.clean', `echo x > "${flag}"; cat`]);
  write(gitDir, { 'info/attributes': '* filter=e\n' });
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(sub, 'a.ts'), later, later);
  return () => fs.existsSync(flag);
}

/** Mọi cửa đều từ chối, và không lệnh nào của submodule được chạy. */
async function expectClosed(s: Setup, sub: string, ran: () => boolean = () => false): Promise<void> {
  const file = path.join(sub, '.git');
  const changes = await enforce(s);
  expect(changes).toContainEqual({ file, scope: 'repo', kind: 'file', key: '', restored: false });
  // Chạy tiếp cũng không nhận trạng thái này làm gốc.
  const err = await capture(s).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(GitConfigChangedError);
  expect((err as GitConfigChangedError).changes.map((c) => c.file)).toContain(file);
  const dirty = { reason: 'dirty_tree' };
  await expect(ws.commitAll({ worktree: s.wt, message: 'x', gitDir: s.gitDir })).rejects.toMatchObject(dirty);
  await expect(cleanTree(git, { worktree: s.wt, gitDir: s.gitDir, keepDirs: [] })).rejects.toMatchObject(dirty);
  await expect(assertSubmodulesSafe(git, s.wt, s.gitDir)).rejects.toMatchObject(dirty);
  await expect(ws.removeWorktree({ repo: s.repo, path: s.wt })).rejects.toMatchObject(dirty);
  expect(fs.existsSync(s.wt)).toBe(true);
  expect(ran()).toBe(false);
}

describe('submodule phải dùng gitdir đã liệt kê (F10 R2b)', { timeout: 120_000 }, () => {
  it.each([['sm/objects/x'], ['sm/info/x'], ['sm/refs/heads/x'], ['sm/modules/in/logs/x'], ['../ngoài modules'], ['../../../../ngoài repo']])('INV-07: gitdir ở modules/%s → báo, từ chối ở mọi lệnh', async (at) => {
    const s = await setup();
    await moveTo(s.two, path.join(s.modules, at));
    await expectClosed(s, s.two, await armed(s.two));
  });

  it('INV-07: gitdir mới nằm đúng trong modules/ → được liệt kê: khoá và thuộc tính lạ bị gỡ trước khi git vào', async () => {
    for (const at of ['objects', 'info/refs/x', Array.from({ length: 34 }, () => 'n').join('/')]) {
      const s = await setup();
      const to = path.join(s.modules, at);
      // Git trên Windows không mở được đường dẫn quá 260 ký tự; dài nhất trong gitdir là tên pack (~65).
      if (process.platform === 'win32') expect(to.length + 65).toBeLessThan(260);
      await moveTo(s.two, to);
      const ran = await armed(s.two);
      const keys = (await enforce(s)).map((c) => c.key);
      expect(keys, at).toEqual(expect.arrayContaining(['filter.e.clean', 'info/attributes']));
      await ws.commitAll({ worktree: s.wt, message: 'x', gitDir: s.gitDir });
      await cleanTree(git, { worktree: s.wt, gitDir: s.gitDir, keepDirs: [] });
      expect(ran(), at).toBe(false);
    }
  });

  it('INV-07: cấu hình riêng của worktree (`config.worktree`) trong gitdir mới cũng được so', async () => {
    const s = await setup();
    const to = path.join(s.modules, 'mới');
    await moveTo(s.two, to);
    await git.run(s.two, ['config', 'extensions.worktreeConfig', 'true']);
    fs.writeFileSync(path.join(to, 'config.worktree'), '[core]\n\tpager = x\n');
    expect(await enforce(s)).toContainEqual(expect.objectContaining({ file: path.join(to, 'config.worktree'), key: 'core.pager', restored: true }));
  });

  it('INV-07: .git là thư mục, là link, là file có thêm dòng → báo, từ chối', async () => {
    for (const how of ['thư mục', 'link', 'thêm dòng']) {
      const s = await setup();
      const from = gitDirOf(s.two);
      const ran = await armed(s.two);
      const dotGit = path.join(s.two, '.git');
      fs.rmSync(dotGit);
      if (how === 'thư mục') copyDir(from, dotGit);
      else if (how === 'link') fs.symlinkSync(from, dotGit, 'junction');
      else fs.writeFileSync(dotGit, `gitdir: ${from}\n/x\n`);
      await expectClosed(s, s.two, ran);
    }
  });

  it('INV-07: thư mục submodule là link trong worktree, hay thư mục cha là link ra ngoài, gitdir vẫn đúng → báo, từ chối', async () => {
    for (const how of ['chính nó', 'thư mục cha']) {
      const s = await setup();
      const ran = await armed(s.two);
      // Đường dẫn tuyệt đối: chuyển chỗ rồi vẫn trỏ đúng gitdir đã liệt kê, nên chỉ còn vị trí thư mục là sai.
      point(s.two, gitDirOf(s.two));
      const from = how === 'chính nó' ? s.two : path.dirname(s.two);
      const to = how === 'chính nó' ? path.join(s.wt, 'chuyển') : path.join(tmp('ngoài '), 'libs');
      copyDir(from, to);
      fs.rmSync(from, { recursive: true, force: true });
      fs.symlinkSync(to, from, 'junction');
      await expectClosed(s, s.two, ran);
      expect(fs.existsSync(how === 'chính nó' ? path.join(to, 'a.ts') : path.join(to, 'hai', 'a.ts')), how).toBe(true);
    }
  });

  it('INV-07: gitdir nằm trong chính cây đang kiểm → không nhận, dù có trong danh sách', async () => {
    const s = await setup();
    const real = (p: string): string => fs.realpathSync.native(p);
    const top = real(s.gitDir);
    expect(openSubmodule(linkCheck(real(s.wt), top), s.two, top)).toMatchObject({ real: real(s.two) });
    expect(openSubmodule(linkCheck(real(s.root), top), s.two, top)).toMatchObject({ why: expect.stringContaining('modules/') });
  });

  it('INV-07: submodule lồng trỏ tới gitdir không thuộc submodule chứa nó → báo, từ chối', async () => {
    const s = await setup();
    await moveTo(s.inner, path.join(s.modules, 'cấp-một'));
    await enforce(s);
    await expectClosed(s, s.inner);
  });

  it('INV-07: hai submodule dùng chung một gitdir, tráo gitdir, core.worktree trỏ chỗ khác → báo, từ chối', async () => {
    const one = await setup();
    const a = gitDirOf(one.sm);
    point(one.two, a);
    await expectClosed(one, one.sm);
    // Không khai core.worktree thì git lấy thư mục chứa file .git: vẫn không được dùng chung.
    await git.run(one.repo, ['config', '--file', path.join(a, 'config'), '--unset', 'core.worktree']);
    await expect(assertSubmodulesSafe(git, one.wt, one.gitDir)).rejects.toThrow('submodule khác dùng');

    const s = await setup();
    const [x, y] = [gitDirOf(s.sm), gitDirOf(s.two)];
    point(s.sm, y);
    point(s.two, x);
    const files = (await enforce(s)).map((c) => c.file);
    expect(files).toEqual(expect.arrayContaining([path.join(s.sm, '.git'), path.join(s.two, '.git')]));
    await expect(capture(s)).rejects.toBeInstanceOf(GitConfigChangedError);
    await expect(ws.commitAll({ worktree: s.wt, message: 'x', gitDir: s.gitDir })).rejects.toBeInstanceOf(WorkspaceError);

    const t = await setup();
    const cfg = path.join(gitDirOf(t.two), 'config');
    await git.run(t.repo, ['config', '--file', cfg, 'core.worktree', t.root]);
    expect(await enforce(t)).toEqual([expect.objectContaining({ file: cfg, key: 'core.worktree', restored: true })]);
    await git.run(t.repo, ['config', '--file', cfg, 'core.worktree', t.root]);
    await expect(capture(t)).rejects.toBeInstanceOf(GitConfigChangedError);
  });

  it('INV-07: repo lồng agent tạo rồi tự thêm thành gitlink → báo, từ chối', async () => {
    const s = await setup();
    const nested = path.join(s.wt, 'lồng');
    await initRepo(git, nested, { 'a.ts': 'x\n' });
    const ran = await armed(nested);
    await git.run(s.wt, ['add', 'lồng']);
    await expectClosed(s, nested, ran);
    // Chưa thêm vào index thì chưa lệnh nào đi vào: không báo; `add -A` của commit thêm vào thì bước kiểm sau đó từ chối.
    const t = await setup();
    await initRepo(git, path.join(t.wt, 'lồng'), { 'a.ts': 'x\n' });
    expect(await enforce(t)).toEqual([]);
    await expect(ws.commitAll({ worktree: t.wt, message: 'x', gitDir: t.gitDir })).rejects.toMatchObject({ reason: 'dirty_tree' });
  });

  it('INV-07: file .git của gốc không trỏ tới gitdir đã ghim → báo', async () => {
    const s = await setup();
    const bare = path.join(tmp('gốc khác '), 'g');
    await git.run(s.repo, ['clone', '-q', '--bare', s.repo, bare]);
    point(s.wt, bare);
    expect(await enforce(s)).toEqual([{ file: path.join(s.wt, '.git'), scope: 'repo', kind: 'file', key: '', restored: false }]);
    await expect(capture(s)).rejects.toBeInstanceOf(GitConfigChangedError);
  });

  it('INV-07: không liệt kê được hết modules/ → báo chỗ đó, vẫn khôi phục khoá đã biết; không chụp, không commit', async () => {
    const s = await setup();
    const deep = path.join(s.modules, ...Array.from({ length: 70 }, () => 'n'));
    fs.mkdirSync(deep, { recursive: true });
    await git.run(s.wt, ['config', 'core.pager', 'x']);
    const changes = await enforce(s);
    expect(changes).toContainEqual(expect.objectContaining({ key: 'core.pager', restored: true }));
    expect(changes).toContainEqual(expect.objectContaining({ kind: 'file', restored: false, file: expect.stringContaining(path.join('modules', 'n', 'n')) }));
    await expect(capture(s)).rejects.toMatchObject({ reason: 'dirty_tree' });
    await expect(ws.commitAll({ worktree: s.wt, message: 'x', gitDir: s.gitDir })).rejects.toMatchObject({ reason: 'dirty_tree' });
  });

  it('INV-07: gitdir của submodule có commondir → báo và gỡ; git không đọc được danh sách submodule → lỗi, không coi là không đổi', async () => {
    const s = await setup();
    const file = path.join(s.modules, 'sm', 'modules', 'in', 'commondir');
    fs.writeFileSync(file, `${s.root}\n`);
    expect(await enforce(s)).toEqual([{ file, scope: 'repo', kind: 'commondir', key: 'commondir', restored: true }]);
    expect(fs.existsSync(file)).toBe(false);
    fs.rmSync(path.join(s.gitDir, 'index'));
    fs.mkdirSync(path.join(s.gitDir, 'index'));
    await expect(enforce(s)).rejects.toThrow('ls-files');
  });

  it('INV-07: submodule lồng quá trần → từ chối cả khi commit', async () => {
    const root = tmp('lồng sâu ');
    let cur = path.join(root, 'd0');
    let sha = await initRepo(git, cur, { f: '0' });
    for (let k = 1; k <= 9; k++) {
      const next = path.join(root, `d${k}`);
      sha = await initRepo(git, next, { f: String(k) }, { s: { url: cur, sha } });
      cur = next;
    }
    const wt = path.join(root, 'w');
    const { gitDir } = await ws.addWorktree({ repo: cur, path: wt, branch: 'aidev/s6/sau', startSha: sha });
    let dir = wt;
    for (let k = 0; k < 8; k++) {
      await git.run(dir, ['submodule', 'update', '--init', '-q']);
      dir = path.join(dir, 's');
    }
    await capture({ wt, gitDir });
    write(wt, { mới: 'x' });
    expect((await ws.commitAll({ worktree: wt, message: 'x', gitDir })).sha).not.toBeNull();
    await git.run(dir, ['submodule', 'update', '--init', '-q']);
    await expect(capture({ wt, gitDir })).rejects.toBeInstanceOf(GitConfigChangedError);
    await expect(ws.commitAll({ worktree: wt, message: 'x', gitDir })).rejects.toThrow('cấp');
  });

  // Windows và macOS không cho tạo tên có byte không phải UTF-8.
  it.runIf(process.platform === 'linux')('INV-07: submodule tên không phải UTF-8 → báo, từ chối commit', async () => {
    const s = await setup();
    const sha = await git.out(s.wt, ['rev-parse', 'HEAD:libs/hai']);
    write(s.wt, { 'x.sh': `git update-index --add --cacheinfo "160000,${sha},$(printf 'lib\\377')" && mv libs/hai "$(printf 'lib\\377')" && rm x.sh\n` });
    const { execFileSync } = await import('node:child_process');
    execFileSync('sh', ['x.sh'], { cwd: s.wt });
    expect((await enforce(s)).map((c) => c.kind)).toContain('file');
    await expect(ws.commitAll({ worktree: s.wt, message: 'x', gitDir: s.gitDir })).rejects.toMatchObject({ reason: 'dirty_tree' });
  });
});

describe('đối chứng: submodule dùng bình thường (F10 R2b)', { timeout: 120_000 }, () => {
  it('lồng nhau, tên có `/`, sửa và commit trong submodule, deinit, dọn worktree → không báo, làm việc được', async () => {
    const s = await setup();
    expect(await enforce(s)).toEqual([]);
    write(s.inner, { 'a.ts': 'sửa\n' });
    await git.run(s.inner, [...as, 'commit', '-q', '-a', '-m', 'sửa']);
    await git.run(s.sm, [...as, 'commit', '-q', '-a', '-m', 'sửa']);
    expect(await enforce(s)).toEqual([]);
    expect((await ws.commitAll({ worktree: s.wt, message: 'nâng submodule', gitDir: s.gitDir })).sha).not.toBeNull();
    await cleanTree(git, { worktree: s.wt, gitDir: s.gitDir, keepDirs: [] });
    await git.run(s.wt, ['submodule', 'deinit', '-q', '-f', 'libs/hai']);
    await assertSubmodulesSafe(git, s.wt, s.gitDir);
    await ws.removeWorktree({ repo: s.repo, path: s.wt });
    expect(fs.existsSync(s.wt)).toBe(false);
  });

  it('chưa khởi tạo; khởi tạo giữa lượt và `git submodule add` → chỉ báo khoá như trước, chạy tiếp thì chụp và commit được', async () => {
    const s = await setup(false);
    expect(await enforce(s)).toEqual([]);
    await assertSubmodulesSafe(git, s.wt, s.gitDir);
    await git.run(s.wt, ['submodule', 'update', '--init', '-q', 'libs/hai']);
    await git.run(s.wt, ['submodule', 'add', '-q', path.join(s.libs, 'lib3'), 'ba/bốn']);
    const changes = await enforce(s);
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.filter((c) => c.kind === 'file')).toEqual([]);
    const next = { ...s, snap: await capture(s) };
    expect(await enforce(next)).toEqual([]);
    expect((await ws.commitAll({ worktree: s.wt, message: 'thêm', gitDir: s.gitDir })).sha).not.toBeNull();
    await cleanTree(git, { worktree: s.wt, gitDir: s.gitDir, keepDirs: [] });
  });

  it('fetch của engine không đi vào submodule', async () => {
    const seen: (readonly string[])[] = [];
    const s = await setup();
    await git.run(s.repo, ['remote', 'add', 'origin', s.repo]);
    const spy: GitClient = { ...git, run: (cwd, args, o) => (seen.push(args), git.run(cwd, args, o)) };
    const { createGitWorkspace } = await import('../src/index.ts');
    await createGitWorkspace({ git: spy }).resolveBase({ repo: s.repo, baseBranch: 'main', mode: 'remote' });
    const fetches = seen.filter((a) => a.includes('fetch'));
    expect(fetches.length).toBeGreaterThan(0);
    for (const a of fetches) expect(a).toContain('--recurse-submodules=no');
  });
});
