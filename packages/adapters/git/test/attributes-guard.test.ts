// File thuộc tính git ngoài cây được chụp và so quanh bước agent (02 §6.4, F10 R2b).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GIT_CONFIG_SNAPSHOT_LIMITS, GitConfigEnforceResultSchema, GitConfigSnapshotSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { attributesFileTargets, defaultAttributesFiles } from '../src/attributes-guard.ts';
import { type GitClient, type GitConfigSnapshot } from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
let n = 0;
interface Session {
  repo: string;
  wt: string;
  gitDir: string;
  /** Thư mục `.git` chung, như git trả. */
  common: string;
  info: string;
}
const [REPO, WT] = ['repo dev', 'worktree phiên'];
async function build(before?: (repo: string) => Promise<void> | void): Promise<string> {
  const root = tmp('attr guard ');
  const repo = path.join(root, REPO);
  const base = await initRepo(git, repo, { 'a.ts': 'a\n' });
  await before?.(repo);
  // `before` có thể đã commit thêm.
  const startSha = before === undefined ? base : await git.out(repo, ['rev-parse', 'HEAD']);
  await ws.addWorktree({ repo, path: path.join(root, WT), branch: `aidev/s6/attr-${++n}`, startSha });
  return root;
}
const template = once(() => build());
/** `before` chạy trước khi tạo worktree. `info`: `info/attributes` dev có sẵn; ca chỉ cần chừng đó thì dùng bản chép của repo mẫu. */
async function session(before?: ((repo: string) => Promise<void> | void) | { info: string | Buffer | null }): Promise<Session> {
  const custom = typeof before === 'function';
  const root = custom ? await build(before) : copyTemplate(await template(''));
  const [repo, wt] = [path.join(root, REPO), path.join(root, WT)];
  if (!custom) {
    if (before && before.info !== null) put(path.join(repo, '.git', 'info', 'attributes'), before.info);
    await refresh(git, wt);
  }
  const common = path.normalize(fs.realpathSync.native(path.join(repo, '.git')));
  return { repo, wt, gitDir: path.normalize(gitDirOf(wt)), common, info: path.join(common, 'info', 'attributes') };
}
const capture = (s: Session, globalAttributes: string[] = []): Promise<GitConfigSnapshot> => ws.captureConfig({ worktree: s.wt, gitDir: s.gitDir, globalFiles: [], globalAttributes });
const enforce = async (s: Session, snapshot: GitConfigSnapshot) => {
  // Ảnh chụp đi qua DB dạng JSON.
  const r = await ws.enforceConfig({ snapshot: GitConfigSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot))), gitDir: s.gitDir });
  return GitConfigEnforceResultSchema.parse(r).changes;
};
const read = (f: string): string | null => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const put = (f: string, text: string | Buffer): void => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const forward = (p: string): string => p.replace(/\\/g, '/');

describe('info/attributes của repo (F10 R2b)', { timeout: 60_000 }, () => {
  it.each([
    [null, '* ident\n', 'added'], ['*.a text\n', '*.a text\n* ident\n', 'changed'], ['*.a text\n', null, 'removed'], ['', '* ident\n', 'added'],
  ])('AC-10-18: lúc chụp %j, sau bước agent %j → báo `%s`, đặt lại như cũ', async (old, now, kind) => {
    const s = await session({ info: old });
    const snap = await capture(s);
    expect(await enforce(s, snap)).toEqual([]);
    if (now === null) fs.rmSync(s.info);
    else put(s.info, now);
    expect(await enforce(s, snap)).toEqual([
      { file: path.join(s.common, 'config'), scope: 'repo', kind, key: 'info/attributes', ...(now === null ? {} : { values: [now] }), restored: true },
    ]);
    expect(read(s.info) ?? '').toBe(old ?? '');
    expect(await enforce(s, snap)).toEqual([]);
  });

  it('nội dung dài hay không phải UTF-8: phát hiện được, không đặt lại được thì giữ nguyên và báo đúng; agent thêm mới thì vẫn xoá', async () => {
    const long = `${'# dài\n'.repeat(GIT_CONFIG_SNAPSHOT_LIMITS.value)}* text\n`;
    for (const old of [long, Buffer.from([0x2a, 0xff, 0x0a])]) {
      const s = await session({ info: old });
      const snap = await capture(s);
      expect(JSON.stringify(snap).length).toBeLessThan(20_000);
      expect(await enforce(s, snap)).toEqual([]);
      put(s.info, '* ident\n');
      expect(await enforce(s, snap)).toMatchObject([{ kind: 'changed', values: ['* ident\n'], restored: false }]);
      expect(read(s.info)).toBe('* ident\n');
    }
    const s = await session();
    const snap = await capture(s);
    put(s.info, long);
    const [c] = await enforce(s, snap);
    expect(c).toMatchObject({ kind: 'added', restored: true });
    expect(c?.values).toBeUndefined();
    expect(read(s.info)).toBeNull();
  });

  it('thư mục info là link, hay không phải file thường → báo; không đụng thư mục đích', async () => {
    const s = await session();
    const snap = await capture(s);
    const other = tmp('info khác ');
    put(path.join(other, 'attributes'), '* ident\n');
    fs.rmSync(path.dirname(s.info), { recursive: true });
    fs.symlinkSync(other, path.dirname(s.info), 'junction');
    expect(await enforce(s, snap)).toMatchObject([{ key: 'info/attributes', restored: false }]);
    expect(read(path.join(other, 'attributes'))).toBe('* ident\n');
    fs.rmSync(path.dirname(s.info));
    fs.mkdirSync(path.dirname(s.info));
    if (process.platform === 'win32') return;
    execFileSync('mkfifo', [s.info]);
    expect(await enforce(s, snap)).toMatchObject([{ kind: 'added', restored: true }]);
  });

  it('file attributes là link → gỡ link, không ghi xuyên qua', async (ctx) => {
    const s = await session({ info: '*.a text\n' });
    const snap = await capture(s);
    const other = path.join(tmp('đích '), 'x');
    fs.writeFileSync(other, '* ident\n');
    fs.rmSync(s.info);
    try {
      fs.symlinkSync(other, s.info, 'file');
    } catch {
      return ctx.skip('không có quyền tạo symlink (Windows)');
    }
    expect(await enforce(s, snap)).toMatchObject([{ kind: 'changed', restored: true }]);
    expect([read(other), read(s.info), fs.lstatSync(s.info).isFile()]).toEqual(['* ident\n', '*.a text\n', true]);
  });

  // So `ino` của hai file; trên Windows số này lớn hơn mức `number` giữ được chính xác.
  it.runIf(process.platform !== 'win32')('lúc chụp là link tới file dùng chung (hay hard link) → chỉ báo, giữ link và nội dung file dùng chung', async () => {
    const other = tmp('dùng chung ');
    for (const [how, make] of Object.entries({ link: fs.symlinkSync, 'hard link': fs.linkSync })) {
      const shared = path.join(other, how);
      fs.writeFileSync(shared, '*.a text\n');
      const s = await session((repo) => {
        fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
        make(shared, path.join(repo, '.git', 'info', 'attributes'));
      });
      const snap = await capture(s);
      expect(await enforce(s, snap), how).toEqual([]);
      fs.writeFileSync(s.info, '* ident\n');
      expect(await enforce(s, snap), how).toMatchObject([{ kind: 'changed', values: ['* ident\n'], restored: false }]);
      expect([read(shared), fs.statSync(s.info).ino], how).toEqual(['* ident\n', fs.statSync(shared).ino]);
      expect(fs.lstatSync(s.info).isSymbolicLink(), how).toBe(how === 'link');
      // Link bị thay bằng file thường hay bị xoá: cũng không dựng lại được.
      fs.rmSync(s.info);
      expect(await enforce(s, snap), how).toMatchObject([{ kind: 'removed', restored: false }]);
      expect(fs.existsSync(s.info), how).toBe(false);
    }
  });

  // Windows không có quyền kiểu 0o600 trên file.
  it.runIf(process.platform !== 'win32')('đặt lại giữ quyền cũ của file', async () => {
    for (const mode of [0o600, 0o644, 0o664]) {
      const s = await session((repo) => {
        put(path.join(repo, '.git', 'info', 'attributes'), '*.a text\n');
        fs.chmodSync(path.join(repo, '.git', 'info', 'attributes'), mode);
      });
      const snap = await capture(s);
      fs.rmSync(s.info);
      fs.writeFileSync(s.info, '* ident\n', { mode: 0o666 });
      expect(await enforce(s, snap)).toMatchObject([{ kind: 'changed', restored: true }]);
      expect([read(s.info), fs.statSync(s.info).mode & 0o777]).toEqual(['*.a text\n', mode]);
    }
  });

  it('submodule đã khởi tạo và gitdir mới dưới modules/; ref trùng tên thì bỏ qua', async () => {
    const lib = path.join(tmp('attr lib '), 'lib');
    await initRepo(git, lib, { 'l.ts': 'l\n' });
    const s = await session(async (repo) => {
      await git.run(repo, ['submodule', 'add', '-q', lib, 'vendor/lib']);
      await git.run(repo, ['commit', '-q', '-m', 'sub']);
    });
    await git.run(s.wt, ['submodule', 'update', '--init', '-q']);
    const sub = path.join(s.gitDir, 'modules', 'vendor', 'lib');
    put(path.join(sub, 'info', 'attributes'), '*.a text\n');
    const snap = await capture(s);
    // Không thêm mục file nào cho submodule.
    expect(snap.files.filter((f) => f.path.endsWith('attributes'))).toEqual([]);
    await git.run(sub, ['update-ref', 'refs/remotes/origin/info/attributes', 'HEAD']);
    await git.run(sub, ['update-ref', 'refs/heads/info/attributes', 'HEAD']);
    expect(await enforce(s, snap)).toEqual([]);
    put(path.join(sub, 'info', 'attributes'), '* ident\n');
    const fresh = path.join(s.gitDir, 'modules', 'mới');
    await git.run(s.wt, ['init', '-q', '--bare', fresh]);
    fs.rmSync(path.join(fresh, 'config'));
    put(path.join(fresh, 'info', 'attributes'), '* ident\n');
    const changes = await enforce(s, snap);
    expect(changes.map((c) => [path.basename(path.dirname(c.file)), c.kind, c.key, c.restored]).sort()).toEqual([
      ['lib', 'changed', 'info/attributes', true], ['mới', 'added', 'info/attributes', true],
    ]);
    expect(read(path.join(sub, 'info', 'attributes'))).toBe('*.a text\n');
    expect(read(path.join(fresh, 'info', 'attributes'))).toBeNull();
  });
});

describe('core.attributesFile, file toàn cục và hệ thống (F10 R2b)', { timeout: 60_000 }, () => {
  it('khoá chọn nguồn thuộc tính là khoá nguy hiểm: agent đặt → gỡ', async () => {
    const s = await session();
    const snap = await capture(s);
    await git.run(s.wt, ['config', 'core.attributesFile', forward(path.join(s.repo, 'x'))]);
    await git.run(s.wt, ['config', 'attr.tree', 'HEAD']);
    expect((await enforce(s, snap)).map((c) => [c.key, c.kind, c.restored]).sort()).toEqual([['attr.tree', 'added', true], ['core.attributesfile', 'added', true]]);
    expect(await enforce(s, snap)).toEqual([]);
  });

  it('khoá đổi cách chuyển đổi CRLF, symlink, quyền chạy: agent đổi → đặt lại, thêm → gỡ', async () => {
    const s = await session(async (repo) => {
      await git.run(repo, ['config', 'core.eol', 'lf']);
      await git.run(repo, ['config', 'core.fileMode', 'true']);
    });
    const snap = await capture(s);
    for (const [k, v] of [['core.autocrlf', 'true'], ['core.eol', 'crlf'], ['core.symlinks', 'false'], ['core.fileMode', 'false']] as const) await git.run(s.wt, ['config', k, v]);
    const had = snap.files.some((f) => 'core.symlinks' in f.entries); // `git init` trên Windows tự ghi khoá này.
    expect((await enforce(s, snap)).map((c) => [c.key, c.kind, c.restored]).sort()).toEqual([
      ['core.autocrlf', 'added', true], ['core.eol', 'changed', true], ['core.filemode', 'changed', true], ...(had ? [] : [['core.symlinks', 'added', true]]),
    ]);
    expect(await git.out(s.repo, ['config', '--local', '--get-regexp', '^core\\.(eol|filemode)$'])).toMatch(/^core\.filemode true\ncore\.eol lf$|^core\.eol lf\ncore\.filemode true$/);
    expect(await enforce(s, snap)).toEqual([]);
  });

  it('git và engine không tự ghi các khoá đó giữa hai lần so: lệnh thường, submodule update, git init lại, tạo thêm worktree', async () => {
    const lib = path.join(tmp('attr lib tự ghi '), 'lib');
    await initRepo(git, lib, { 'l.ts': 'l\n' });
    const s = await session(async (repo) => {
      await git.run(repo, ['submodule', 'add', '-q', lib, 'vendor/lib']);
      await git.run(repo, ['commit', '-q', '-m', 'sub']);
    });
    await git.run(s.wt, ['submodule', 'update', '--init', '-q']);
    const snap = await capture(s);
    write(s.wt, { 'b.ts': 'b\n' });
    await git.run(s.wt, ['add', '-A']);
    await git.run(s.wt, ['commit', '-q', '-m', 'b']);
    await git.run(s.wt, ['submodule', 'update', '--init', '--force', '--recursive', '-q']);
    await git.run(s.wt, ['submodule', 'sync', '-q']);
    await git.run(s.repo, ['init', '-q']);
    const base = await git.out(s.repo, ['rev-parse', 'HEAD']);
    await ws.addWorktree({ repo: s.repo, path: path.join(path.dirname(s.repo), 'wt thưa'), branch: `aidev/s6/attr-${++n}`, startSha: base, sparse: ['vendor'] });
    await ws.addWorktree({ repo: s.repo, path: path.join(path.dirname(s.repo), 'wt đủ'), branch: `aidev/s6/attr-${++n}`, startSha: base, submodules: true });
    expect(await enforce(s, snap)).toEqual([]);
  });

  it('core.attributesFile trỏ vào file đã track trong cây: agent sửa rồi commit → vẫn báo, giữ nguyên việc của agent', async () => {
    const s = await session(async (repo) => {
      write(repo, { 'cấu hình/attrs': '*.a text\n' });
      await git.run(repo, ['add', '-A']);
      await git.run(repo, ['commit', '-q', '-m', 'attrs']);
      await git.run(repo, ['config', 'core.attributesFile', 'cấu hình/attrs']);
    });
    const file = path.join(s.wt, 'cấu hình', 'attrs');
    const snap = await capture(s);
    write(s.wt, { 'cấu hình/attrs': '* ident\n' });
    await git.run(s.wt, ['commit', '-q', '-a', '-m', 'agent']);
    expect(await enforce(s, snap)).toEqual([{ file, scope: 'repo', kind: 'changed', key: 'attributes', values: ['* ident\n'], restored: false }]);
    expect(read(file)).toBe('* ident\n');
    expect(await enforce(s, await capture(s))).toEqual([]);
    if (process.platform === 'win32') return;
    // Đường dẫn tuyệt đối đi qua link vẫn là file trong cây.
    const via = path.join(tmp('đường khác '), 'cây');
    fs.symlinkSync(s.wt, via);
    await git.run(s.repo, ['config', 'core.attributesFile', path.join(via, 'cấu hình', 'attrs')]);
    const again = await capture(s);
    write(s.wt, { 'cấu hình/attrs': '* text\n' });
    expect(await enforce(s, again)).toMatchObject([{ restored: false }]);
    expect(read(file)).toBe('* text\n');
  });

  it('đích đặt trong config repo: đổi → đặt lại, thêm → xoá; nằm trong worktree → chỉ báo', async () => {
    const file = path.join(tmp('đích attr '), 'thuộc tính');
    const s = await session(async (repo) => void (await git.run(repo, ['config', 'core.attributesFile', forward(file)])));
    // Cùng file vừa là đích của config repo vừa là file toàn cục → phạm vi repo.
    const none = await capture(s, [file]);
    expect(none.files.filter((f) => f.path === file)).toEqual([{ path: file, scope: 'repo', exists: false, entries: { attributes: ['', 'none'] } }]);
    fs.writeFileSync(file, '* ident\n');
    expect(await enforce(s, none)).toEqual([{ file, scope: 'repo', kind: 'added', key: 'attributes', values: ['* ident\n'], restored: true }]);
    expect(read(file)).toBeNull();
    fs.writeFileSync(file, '*.a text\n');
    const some = await capture(s);
    fs.writeFileSync(file, '* ident\n');
    expect(await enforce(s, some)).toMatchObject([{ kind: 'changed', restored: true }]);
    expect(read(file)).toBe('*.a text\n');
    await git.run(s.repo, ['config', 'core.attributesFile', 'thuộc-tính-riêng']);
    const inTree = await capture(s);
    write(s.wt, { 'thuộc-tính-riêng': '* ident\n' });
    expect(await enforce(s, inTree)).toMatchObject([{ file: path.join(s.wt, 'thuộc-tính-riêng'), kind: 'added', restored: false }]);
    expect(read(path.join(s.wt, 'thuộc-tính-riêng'))).toBe('* ident\n');
  });

  it('file toàn cục / hệ thống, và đích đặt trong config toàn cục: thêm, đổi, xoá → chỉ báo, không khôi phục', async () => {
    const dir = tmp('toàn cục attr ');
    const [a, b, c, cfg] = ['a', 'b', 'c', 'gitconfig'].map((f) => path.join(dir, f)) as [string, string, string, string];
    fs.writeFileSync(b, 'cũ\n');
    fs.writeFileSync(c, 'cũ\n');
    await git.run(dir, ['config', '--file', cfg, 'core.attributesFile', forward(c)]);
    const s = await session();
    const snap = await ws.captureConfig({ worktree: s.wt, gitDir: s.gitDir, globalFiles: [cfg], globalAttributes: [a, b] });
    expect(await enforce(s, snap)).toEqual([]);
    fs.writeFileSync(a, 'mới\n');
    fs.rmSync(b);
    fs.writeFileSync(c, 'mới\n');
    expect((await enforce(s, snap)).map((x) => [x.file, x.scope, x.kind, x.restored]).sort()).toEqual([[a, 'global', 'added', false], [b, 'global', 'removed', false], [c, 'global', 'changed', false]]);
    expect([read(a), read(b), read(c)]).toEqual(['mới\n', null, 'mới\n']);
  });

  it('vị trí mặc định: theo git; git cũ không có `git var GIT_ATTR_*` → vị trí thường dùng', async () => {
    const s = await session();
    const files = await defaultAttributesFiles(git, s.wt);
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) expect(path.isAbsolute(f), f).toBe(true);
    const old: GitClient = { ...git, run: async (cwd, args, o) => ({ ...(await git.run(cwd, args.includes('var') ? ['--version'] : args, o)), ...(args.includes('var') ? { exitCode: 129, stdout: '' } : {}) }) };
    const fallback = await defaultAttributesFiles(old, s.wt);
    expect(fallback[0]).toBe(path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'git', 'attributes'));
    expect(fallback.slice(1).every((f) => path.isAbsolute(f) && path.basename(f) === 'gitattributes')).toBe(true);
    expect(fallback.length).toBeGreaterThan(1);
    // Ảnh chụp không truyền gì: có các file đó.
    const snap = await ws.captureConfig({ worktree: s.wt, gitDir: s.gitDir });
    expect(snap.files.filter((f) => 'attributes' in f.entries).map((f) => f.path)).toEqual(expect.arrayContaining(files));
  });

  it('attributesFileTargets: ~/, tuyệt đối, tương đối theo gốc cây; giá trị rỗng = tắt', () => {
    const wt = path.resolve('/cây');
    expect(attributesFileTargets(wt, { 'core.attributesfile': ['~/x', 'a/b', '', path.resolve('/y')], 'core.pager': ['less'] })).toEqual([path.join(os.homedir(), 'x'), path.join(wt, 'a', 'b'), path.resolve('/y')]);
  });
});

describe.runIf(process.platform !== 'win32')('config là pipe (F10 R2b)', { timeout: 60_000 }, () => {
  it('INV-07: config.worktree mới là pipe → gỡ ngay; config có sẵn bị thay bằng pipe → báo, không chụp; không lệnh nào treo', async () => {
    const s = await session();
    const snap = await capture(s);
    const started = Date.now();
    const own = path.join(s.gitDir, 'config.worktree');
    execFileSync('mkfifo', [own]);
    expect(await enforce(s, snap)).toEqual([{ file: own, scope: 'repo', kind: 'file', key: '', restored: false }]);
    expect(fs.existsSync(own)).toBe(false);
    const config = path.join(s.common, 'config');
    const text = read(config) ?? '';
    fs.rmSync(config);
    execFileSync('mkfifo', [config]);
    expect(await enforce(s, snap)).toMatchObject([{ file: config, kind: 'file', restored: false }]);
    await expect(capture(s)).rejects.toMatchObject({ reason: 'git_config_too_large', file: config });
    expect(Date.now() - started).toBeLessThan(30_000);
    fs.rmSync(config);
    fs.writeFileSync(config, text);
    expect(await enforce(s, snap)).toEqual([]);
  });

  it('chỉ đọc: báo, không ghi gì', async () => {
    const s = await session();
    const snapshot = await capture(s);
    await git.run(s.wt, ['config', 'core.pager', 'x']);
    put(s.info, '* ident\n');
    fs.writeFileSync(path.join(s.gitDir, 'commondir'), `${s.repo}\n`);
    const text = read(path.join(s.common, 'config'));
    const { changes } = await ws.enforceConfig({ snapshot, gitDir: s.gitDir, readOnly: true });
    expect(changes.map((c) => [c.key, c.restored]).sort()).toEqual([['commondir', false], ['core.pager', false], ['info/attributes', false]]);
    expect([read(path.join(s.common, 'config')), read(s.info), read(path.join(s.gitDir, 'commondir'))]).toEqual([text, '* ident\n', `${s.repo}\n`]);
  });
});

describe('ảnh chụp cũ và ảnh chụp dùng chung theo repo (F10 R2b)', { timeout: 60_000 }, () => {
  const strip = (snap: GitConfigSnapshot): GitConfigSnapshot => ({
    ...snap,
    files: snap.files.filter((f) => !('attributes' in f.entries)).map((f) => ({ ...f, entries: Object.fromEntries(Object.entries(f.entries).filter(([k]) => !['info/attributes', 'core.attributesfile', 'attr.tree', 'core.autocrlf', 'core.eol', 'core.symlinks', 'core.filemode'].includes(k))) })),
  });

  it('ảnh chụp lưu trước khi có phần này: không có file nào → không báo; có → báo một lần, giữ nguyên file và khoá', async () => {
    const plain = await session();
    expect(await enforce(plain, strip(await capture(plain)))).toEqual([]);
    const s = await session(async (repo) => {
      put(path.join(repo, '.git', 'info', 'attributes'), '*.a text\n');
      await git.run(repo, ['config', 'core.attributesFile', '~/của-dev']);
      await git.run(repo, ['config', 'core.autocrlf', 'input']);
    });
    const old = strip(await capture(s));
    expect((await enforce(s, old)).map((c) => [c.key, c.restored]).sort()).toEqual([['core.attributesfile', false], ['core.autocrlf', false], ['info/attributes', false]]);
    expect(read(s.info)).toBe('*.a text\n');
    expect(await git.out(s.wt, ['config', 'core.attributesFile'])).toBe('~/của-dev');
    expect(await git.out(s.repo, ['config', '--local', 'core.autocrlf'])).toBe('input');
    expect(await enforce(s, await capture(s))).toEqual([]);
  });

  it('so từng phần của ảnh chụp (file dùng chung / file riêng của worktree) → mỗi phần vẫn là ảnh chụp mới', async () => {
    const s = await session();
    const snap = await capture(s);
    const own = snap.files.filter((f) => f.path.startsWith(path.normalize(s.gitDir)));
    expect(own.length).toBeGreaterThan(0);
    await git.run(s.wt, ['config', '--file', path.join(s.gitDir, 'config.worktree'), 'core.attributesFile', '/x']);
    put(s.info, '* ident\n');
    expect(await enforce(s, { ...snap, files: own })).toMatchObject([{ key: 'core.attributesfile', restored: true }]);
    expect(await enforce(s, { ...snap, files: snap.files.filter((f) => !own.includes(f)), modulesDirs: [] })).toMatchObject([{ key: 'info/attributes', restored: true }]);
  });
});
