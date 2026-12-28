// Config của các gitdir khác trong cùng repo: chụp, so, khôi phục (F10 R2b, T-10-18).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureConfigFile, captureGitDirGroups, enforceGitDirFiles, filesWithoutGitDir, gitDirGroups, packFiles } from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
const SALT = '0123456789abcdef'.repeat(2);

/** Repo nguồn của submodule, dùng chung, chỉ đọc. */
const library = once(async () => {
  const lib = path.join(fs.realpathSync.native(tmp('nhóm gitdir lib ')), 'lib');
  await initRepo(git, lib, { 'a.ts': 'a\n' });
  return lib;
});
const template = once(async () => {
  const root = fs.realpathSync.native(tmp('nhóm gitdir '));
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, { 'a.ts': 'a\n' });
  await git.run(repo, ['submodule', 'add', '-q', await library(''), 'libs/một']);
  await git.run(repo, ['commit', '-q', '-m', 'sub']);
  await ws.addWorktree({ repo, path: path.join(root, 'wt'), branch: 'aidev/s6/nhom', startSha: await git.out(repo, ['rev-parse', 'HEAD']), submodules: true });
  return root;
});

/** Bản chép riêng của repo có submodule `libs/một` đã khởi tạo ở checkout chính và ở worktree `wt`. */
async function setup() {
  const root = copyTemplate(await template(''));
  const [lib, repo] = [await library(''), path.join(root, 'repo')];
  const gitDir = path.normalize(gitDirOf(path.join(root, 'wt')));
  const common = path.join(repo, '.git');
  const capture = async (group?: string) => (await captureGitDirGroups(git, group ? [group] : gitDirGroups(common), SALT)).flatMap((g) => g.files);
  return { root, lib, repo, gitDir, common, mainSub: path.join(common, 'modules', 'libs', 'một'), wtSub: path.join(gitDir, 'modules', 'libs', 'một'), capture };
}
const config = (dir: string, ...args: string[]) => git.run(dir, ['config', '--file', ...args]);
const get = async (file: string, key: string): Promise<string | null> => {
  const r = await git.run(os.tmpdir(), ['config', '--file', file, '--get', key], { okCodes: [0, 1] });
  return r.exitCode === 0 ? r.stdout.trim() : null;
};

/** Giá trị cuối của mọi khoá trong `file`, đọc một lần. */
const getAll = async (file: string): Promise<Map<string, string>> => {
  const { stdout } = await git.run(os.tmpdir(), ['config', '--file', file, '--list', '-z']);
  return new Map(stdout.split('\0').filter((r) => r !== '').map((r) => [r.slice(0, r.indexOf('\n')), r.slice(r.indexOf('\n') + 1)]));
};
/** Thêm nhiều khoá (`a.b` hay `a.<tên>.b`) vào cuối `file`, như từng lệnh `git config --add`. */
const addAll = (file: string, entries: Record<string, string>): void =>
  fs.appendFileSync(file, Object.entries(entries).map(([k, v]) => {
    const [section, name, last] = [k.split('.')[0], k.split('.').slice(1, -1).join('.'), k.split('.').at(-1)];
    return `[${section}${name === '' ? '' : ` "${name}"`}]\n\t${last} = "${v.replace(/["\\]/g, '\\$&')}"\n`;
  }).join(''));

/** Có `git lfs` thật: các giá trị nó ghi phải đúng là các giá trị được coi là chuẩn. */
const hasLfs = await git.run(os.tmpdir(), ['lfs', 'version']).then(() => true, () => false);

describe('gitdir khác của repo (T-10-18)', { timeout: 60_000 }, () => {
  it('liệt kê: checkout chính và từng worktree; không đổi gì → không có thay đổi', async () => {
    const s = await setup();
    expect(gitDirGroups(s.common)).toEqual([s.common, s.gitDir]);
    const files = await s.capture();
    expect(files.map((f) => path.relative(s.common, f.path).replaceAll('\\', '/')).sort()).toEqual([
      'modules/libs/một/config', 'modules/libs/một/config.worktree', 'worktrees/wt/config.worktree', 'worktrees/wt/modules/libs/một/config', 'worktrees/wt/modules/libs/một/config.worktree',
    ]);
    expect(await enforceGitDirFiles(git, { common: s.common, salt: SALT, files })).toEqual([]);
    // Gói vào ảnh chụp của worktree: phần so của chính worktree bỏ qua.
    const own = await ws.captureConfig({ worktree: path.join(s.root, 'wt'), gitDir: s.gitDir, globalFiles: [] });
    const snapshot = { ...own, files: [...own.files, ...(packFiles(files, path.join(s.common, 'worktrees'), 9) ?? [])] };
    expect(snapshot.files).toHaveLength(own.files.length + 1);
    expect(await ws.enforceConfig({ snapshot, gitDir: s.gitDir })).toEqual({ changes: [] });
    expect((await captureConfigFile(git, path.join(s.common, 'config'), SALT))?.entries).toHaveProperty(['core.bare']);
  });

  it.each([['checkout chính'], ['worktree']] as const)('INV-07: %s: khoá, info/attributes, config.worktree, commondir lạ → báo và đặt lại', async (where) => {
    const s = await setup();
    const sub = where === 'worktree' ? s.wtSub : s.mainSub;
    write(sub, { 'info/attributes': '*.a text\n' });
    await config(sub, path.join(sub, 'config'), 'core.pager', 'less');
    const files = await s.capture();
    await config(sub, path.join(sub, 'config'), 'filter.e.clean', 'x');
    await config(sub, path.join(sub, 'config'), 'core.pager', 'x');
    await config(sub, path.join(sub, 'config.worktree'), 'core.fsmonitor', 'x');
    write(sub, { 'info/attributes': '* filter=e\n', commondir: `${s.root}\n` });
    const enforce = () => enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
    const changes = await enforce();
    // Ở checkout chính `info/attributes` là của dev: chỉ báo. Khoá chạy lệnh thì đặt lại ở cả hai.
    const own = where === 'worktree';
    expect(changes.map((c) => [path.relative(sub, c.file), c.kind, c.key, c.restored]).sort()).toEqual([
      ['commondir', 'commondir', 'commondir', true], ['config', 'added', 'filter.e.clean', true], ['config', 'changed', 'core.pager', true],
      ['config', 'changed', 'info/attributes', own], ['config.worktree', 'added', 'core.fsmonitor', true],
    ]);
    expect([await get(path.join(sub, 'config'), 'core.pager'), fs.readFileSync(path.join(sub, 'info', 'attributes'), 'utf8'), fs.existsSync(path.join(sub, 'commondir'))]).toEqual(['less', own ? '*.a text\n' : '* filter=e\n', false]);
    expect((await enforce()).map((c) => c.key)).toEqual(own ? [] : ['info/attributes']);
  });

  it('INV-07: gitdir worktree: config.worktree và commondir đổi → đặt lại', async () => {
    const s = await setup();
    const files = await s.capture(s.gitDir);
    fs.writeFileSync(path.join(s.gitDir, 'commondir'), `${s.root}\n`);
    await config(s.repo, path.join(s.gitDir, 'config.worktree'), 'core.sshCommand', 'x');
    const changes = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
    expect(changes.map((c) => [c.kind, c.key, c.restored]).sort()).toEqual([['added', 'core.sshcommand', true], ['commondir', 'commondir', true]]);
    expect(fs.readFileSync(path.join(s.gitDir, 'commondir'), 'utf8')).toBe('../..\n');
  });

  it('checkout chính: url và core.worktree đổi (dev `submodule sync`, `git mv`) → chỉ báo, giữ nguyên; ở worktree thì đặt lại', async () => {
    const s = await setup();
    const files = await s.capture();
    for (const sub of [s.mainSub, s.wtSub]) {
      await config(sub, path.join(sub, 'config'), 'remote.origin.url', 'https://x.example.invalid/y');
      await config(sub, path.join(sub, 'config'), 'core.worktree', '../khác');
    }
    const changes = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
    const of = (sub: string) => changes.filter((c) => c.file.startsWith(sub)).map((c) => [c.key, c.restored]).sort();
    expect(of(s.mainSub)).toEqual([['core.worktree', false], ['remote.origin.url', false]]);
    expect(of(s.wtSub)).toEqual([['core.worktree', true], ['remote.origin.url', false]]);
    expect([await get(path.join(s.mainSub, 'config'), 'core.worktree'), await get(path.join(s.mainSub, 'config'), 'remote.origin.url')]).toEqual(['../khác', 'https://x.example.invalid/y']);
    expect(await get(path.join(s.wtSub, 'config'), 'remote.origin.url')).toBeNull();
  });

  it('checkout chính: khoá không chạy lệnh, giá trị `git lfs install` ghi, khoá bị gỡ → chỉ báo, giữ nguyên; ở worktree thì đặt lại', async () => {
    const s = await setup();
    for (const sub of [s.mainSub, s.wtSub]) await config(sub, path.join(sub, 'config'), 'core.pager', 'less');
    const files = await s.capture();
    const lfs = { 'filter.lfs.clean': 'git-lfs clean -- %f', 'filter.lfs.smudge': 'git-lfs smudge --skip -- %f', 'filter.lfs.process': 'git-lfs filter-process' };
    const safe = { 'core.autocrlf': 'input', 'core.eol': 'lf', 'core.symlinks': 'false', ...lfs, 'filter.lfs.required': 'true', 'remote.fork.url': 'https://x.example.invalid/y' };
    for (const sub of [s.mainSub, s.wtSub]) {
      addAll(path.join(sub, 'config'), safe);
      await config(os.tmpdir(), path.join(sub, 'config'), '--unset', 'core.pager');
    }
    const changes = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
    const restored = (sub: string) => changes.filter((c) => c.file.startsWith(sub)).map((c) => c.restored);
    expect(restored(s.mainSub)).toEqual(Array.from({ length: 8 }, () => false));
    expect(restored(s.wtSub)).toEqual(Array.from({ length: 8 }, () => true));
    const [main, wt] = [await getAll(path.join(s.mainSub, 'config')), await getAll(path.join(s.wtSub, 'config'))];
    for (const [k, v] of Object.entries(safe)) {
      expect(main.get(k), k).toBe(v);
      // `required` còn lại một mình thì `git add` mọi file LFS đều lỗi: gỡ cùng filter.
      expect(wt.get(k), k).toBeUndefined();
    }
    expect([await get(path.join(s.mainSub, 'config'), 'core.pager'), await get(path.join(s.wtSub, 'config'), 'core.pager')]).toEqual([null, 'less']);
  });

  it.each([
    ['filter.lfs.clean', 'git-lfs clean -- %f; x'], ['filter.lfs.smudge', 'git-lfs  smudge -- %f'], ['filter.lfs.process', 'x'], ['filter.LFS.clean', 'git-lfs clean -- %f'],
    ['filter.lfs2.clean', 'git-lfs clean -- %f'], ['diff.lfs.textconv', 'git-lfs clean -- %f'], ['include.path', '/x'], ['protocol.ext.allow', 'always'],
    ['credential.helper', '!x'], ['core.hooksPath', '/x'], ['core.sshCommand', 'x'], ['alias.st', '!x'], ['remote.origin.uploadpack', 'x'],
  ])('INV-07: checkout chính: %s = %s → đặt lại, kể cả khi đè giá trị có sẵn', async (key, value) => {
    const s = await setup();
    const file = path.join(s.mainSub, 'config');
    for (const old of [null, 'cũ']) {
      if (old !== null) await config(os.tmpdir(), file, key, old);
      const files = await s.capture(s.common);
      await config(os.tmpdir(), file, key, value);
      const [c, ...rest] = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
      expect([c?.key.toLowerCase(), rest]).toEqual([key.toLowerCase(), []]);
      // Khoá chỉ lưu băm thì gỡ giá trị mới, không đặt lại được giá trị cũ.
      expect(await get(file, key)).toBe(key === 'credential.helper' ? null : old);
    }
  });

  it.each([['insteadOf'], ['pushInsteadOf']])('INV-07: checkout chính: url.*.%s thêm hay đổi → đặt lại; dev tự gỡ → chỉ báo', async (name) => {
    const s = await setup();
    const file = path.join(s.mainSub, 'config');
    const key = `url.https://x.example.invalid/.${name}`;
    const enforce = async (change: () => Promise<unknown>) => {
      const files = await s.capture(s.common);
      await change();
      return (await enforceGitDirFiles(git, { common: s.common, salt: SALT, files })).map((c) => [c.kind, c.key.split('.').at(-1), c.restored]);
    };
    const put = (value: string) => () => config(os.tmpdir(), file, key, value);
    expect(await enforce(put('a:'))).toEqual([['added', name.toLowerCase(), true]]);
    expect(await get(file, key)).toBeNull();
    await put('a:')();
    expect(await enforce(put('b:'))).toEqual([['changed', name.toLowerCase(), expect.any(Boolean)]]);
    expect(await get(file, key)).not.toBe('b:');
    await put('a:')();
    expect(await enforce(() => config(os.tmpdir(), file, '--unset', key))).toEqual([['removed', name.toLowerCase(), false]]);
    expect(await get(file, key)).toBeNull();
  });

  it('INV-07: checkout chính: giá trị chuẩn đứng trước, giá trị lạ đứng sau (git dùng giá trị cuối) → đặt lại', async () => {
    const s = await setup();
    const file = path.join(s.mainSub, 'config');
    const files = await s.capture(s.common);
    for (const v of ['git-lfs clean -- %f', 'x']) await config(os.tmpdir(), file, '--add', 'filter.lfs.clean', v);
    expect(await enforceGitDirFiles(git, { common: s.common, salt: SALT, files })).toMatchObject([{ key: 'filter.lfs.clean', restored: true }]);
    expect(await get(file, 'filter.lfs.clean')).toBeNull();
  });

  it.runIf(hasLfs)('`git lfs install --local` thật trong submodule của checkout chính → chỉ báo', async () => {
    const s = await setup();
    for (const skip of [[], ['--skip-smudge']]) {
      const files = await s.capture(s.common);
      await git.run(path.join(s.repo, 'libs', 'một'), ['lfs', 'install', '--local', '--force', ...skip]);
      const text = fs.readFileSync(path.join(s.mainSub, 'config'), 'utf8');
      const changes = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
      expect(changes.length).toBeGreaterThan(0);
      expect(changes.map((c) => c.restored)).not.toContain(true);
      expect(fs.readFileSync(path.join(s.mainSub, 'config'), 'utf8')).toBe(text);
    }
  });

  it('chỉ đọc: báo mọi thay đổi, không ghi gì', async () => {
    const s = await setup();
    const files = await s.capture();
    for (const sub of [s.mainSub, s.wtSub]) {
      write(sub, { commondir: 'x\n' });
      await config(os.tmpdir(), path.join(sub, 'config'), 'filter.e.clean', 'x');
    }
    const texts = () => [s.mainSub, s.wtSub].map((d) => fs.readFileSync(path.join(d, 'config'), 'utf8') + fs.readFileSync(path.join(d, 'commondir'), 'utf8'));
    const before = texts();
    const changes = await enforceGitDirFiles(git, { common: s.common, salt: SALT, files, readOnly: true });
    expect(changes.map((c) => c.restored)).toEqual([false, false, false, false]);
    expect(texts()).toEqual(before);
  });

  it.each([['xoá'], ['thay bằng thư mục']])('INV-07: gitdir mất HEAD (%s) → báo, vẫn so và đặt lại config của nó', async (how) => {
    const s = await setup();
    const files = await s.capture();
    const enforce = () => enforceGitDirFiles(git, { common: s.common, salt: SALT, files });
    for (const dir of [s.mainSub, s.wtSub, s.gitDir]) {
      const head = path.join(dir, 'HEAD');
      const text = fs.readFileSync(head, 'utf8');
      const config = path.join(dir, 'config.worktree');
      fs.rmSync(head);
      if (how !== 'xoá') fs.mkdirSync(head);
      await git.run(os.tmpdir(), ['config', '--file', config, 'core.fsmonitor', 'x']);
      expect(filesWithoutGitDir(s.common, files).map((f) => path.dirname(f.path))).toContain(dir);
      expect((await enforce()).map((c) => [c.file, c.kind, c.key, c.restored])).toEqual([[head, 'file', '', false], [config, 'added', 'core.fsmonitor', true]]);
      expect(await get(config, 'core.fsmonitor')).toBeNull();
      fs.rmSync(head, { recursive: true, force: true });
      fs.writeFileSync(head, text);
      expect([await enforce(), filesWithoutGitDir(s.common, files)]).toEqual([[], []]);
    }
  });

  it('file include nằm trong .git nhưng ngoài mọi gitdir submodule → so như thường, không coi là gitdir hỏng', async () => {
    const s = await setup();
    const inc = path.join(s.common, 'thêm', 'chung.inc');
    write(path.dirname(inc), { 'chung.inc': '[core]\n\tpager = less\n' });
    await config(os.tmpdir(), path.join(s.wtSub, 'config'), 'include.path', inc.replace(/\\/g, '/'));
    const files = await s.capture();
    expect(files.map((f) => f.path)).toContain(inc);
    expect([await enforceGitDirFiles(git, { common: s.common, salt: SALT, files }), filesWithoutGitDir(s.common, files)]).toEqual([[], []]);
  });

  it('dev thêm / cập nhật submodule, gỡ worktree → không báo, không đụng', async () => {
    const s = await setup();
    const files = await s.capture();
    await git.run(s.repo, ['submodule', 'add', '-q', s.lib, 'mới']);
    await git.run(s.repo, ['submodule', 'update', '-q', '--init', '--force']);
    const added = path.join(s.common, 'modules', 'mới', 'config');
    const before = fs.readFileSync(added, 'utf8');
    await git.run(s.repo, ['worktree', 'remove', '--force', path.join(s.root, 'wt')]);
    expect(await enforceGitDirFiles(git, { common: s.common, salt: SALT, files })).toEqual([]);
    expect(fs.readFileSync(added, 'utf8')).toBe(before);
    fs.rmSync(s.mainSub, { recursive: true });
    expect(await enforceGitDirFiles(git, { common: s.common, salt: SALT, files })).toEqual([]);
  });

  it('nhóm không liệt kê được → báo lỗi nhóm đó, các nhóm khác vẫn chụp', async () => {
    const s = await setup();
    fs.mkdirSync(path.join(s.common, 'modules', ...Array.from({ length: 70 }, () => 'n')), { recursive: true });
    const errors: unknown[] = [];
    const groups = await captureGitDirGroups(git, gitDirGroups(s.common), SALT, (e) => errors.push(e));
    expect(groups.map((g) => g.group)).toEqual([s.gitDir]);
    expect(errors).toHaveLength(1);
  });
});
