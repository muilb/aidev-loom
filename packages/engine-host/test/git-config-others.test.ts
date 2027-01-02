// T-10-18 (F10 R2b): config của các gitdir khác trong cùng repo (session không có lượt chạy, submodule của checkout chính)
// được so ở cuối mỗi lượt agent; ảnh chụp còn chờ được so khi engine khởi động và trước lệnh git trên worktree. Git thật,
// worktree tạo thẳng bằng `addWorktree` để chạy được trên mọi hệ điều hành.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { type GitConfigSnapshot, GitConfigSnapshotSchema, type GitConfigEnforceResult } from '@aidev/contracts';
import { createDefaultGit, isApplied, markApplied } from '@aidev/adapter-git';
import { describe, expect, it } from 'vitest';
import { cleanupPort, sessionWorktreePort } from '../src/index.ts';
import type { PendingConfig, PendingConfigStore } from '../src/pending-config.ts';
import { copyTemplate, once } from '../../adapters/git/test/template.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8' }).trim();
const get = (file: string, key: string): string | null => {
  try {
    return git(path.parse(file).root, 'config', '--file', file, '--get', key);
  } catch {
    return null;
  }
};
const set = (file: string, key: string, value: string): string => git(path.parse(file).root, 'config', '--file', file, key, value);
const brief = (r: GitConfigEnforceResult) => r.changes.map((c) => `${c.key || c.kind}:${c.restored}`).sort();

interface Wt {
  path: string;
  gitDir: string;
  /** File cấu hình submodule của worktree. */
  config: string;
}

/** `gốc` (có submodule `libs/chung`) và `lib`: remote dùng chung cho mọi ca, không ca nào ghi vào. */
const remotes = once(async () => {
  const home = fs.realpathSync.native(tempHome('aidev remote '));
  const [origin, lib] = [path.join(home, 'gốc'), path.join(home, 'lib')];
  for (const d of [lib, origin]) {
    fs.mkdirSync(d);
    git(d, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(d, 'a.txt'), '1\n');
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'một');
  }
  git(origin, 'submodule', '--quiet', 'add', lib, 'libs/chung');
  git(origin, 'commit', '-q', '-m', 'thêm submodule');
  return Promise.resolve({ origin, head: git(origin, 'rev-parse', 'HEAD') });
});
const gitOf = (home: string) => createDefaultGit({ emptyHooksDir: path.join(home, 'hooks'), extraConfig: { 'protocol.file.allow': 'always' } });
const PROJECT = 'dự án';
/** Bản mẫu theo `<initMain>:<số worktree>`; bản nhiều worktree dựng tiếp từ bản ít hơn. */
const template = once(async (key): Promise<string> => {
  const [init = '', count = 0] = [key.split(':')[0], Number(key.split(':')[1])];
  if (count === 0) {
    const home = fs.realpathSync.native(tempHome('aidev repo '));
    git(home, 'clone', '-q', ...(init === 'false' ? [] : ['--recurse-submodules']), (await remotes('')).origin, path.join(home, PROJECT));
    return home;
  }
  const home = copyTemplate(await template(`${init}:${count - 1}`));
  const dir = path.join(home, PROJECT);
  await gitOf(home).workspace.addWorktree({ repo: dir, path: path.join(home, `${count}-w`), branch: `aidev/dev/${count}-w`, startSha: (await remotes('')).head, submodules: true });
  return home;
});

/** Bản chép riêng của repo có submodule `libs/chung`; `initMain: false` = checkout chính chưa khởi tạo submodule (như clone thường). */
async function setup(o: { worktrees?: number; initMain?: boolean } = {}) {
  const count = o.worktrees ?? 2;
  const home = copyTemplate(await template(`${o.initMain !== false}:${count}`));
  const dir = path.join(home, PROJECT);
  const g = gitOf(home);
  const base = (await remotes('')).head;
  const rows = new Map<string, PendingConfig>();
  const store: PendingConfigStore = {
    list: () => [...rows.values()],
    replace: (was, next) => void (next === null ? rows.delete(was.sessionId) : rows.set(was.sessionId, { ...was, snapshot: next })),
  };
  const errors: string[] = [];
  /** Port mới = engine khởi động lại (trạng thái trong bộ nhớ mất, `rows` là DB). */
  const start = () => sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home, pending: store, onError: (e) => errors.push(String(e)) });
  const wts: Wt[] = Array.from({ length: count }, (_, i) => {
    const gitDir = path.join(dir, '.git', 'worktrees', `${i + 1}-w`);
    return { path: path.join(home, `${i + 1}-w`), gitDir, config: path.join(gitDir, 'modules', 'libs', 'chung', 'config') };
  });
  /** Lưu ảnh chụp vào "DB" như lõi. */
  const save = (id: string, w: Wt, snapshot: GitConfigSnapshot): void => void rows.set(id, { sessionId: id, path: w.path, gitDir: w.gitDir, snapshot: GitConfigSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot))) });
  const cleanup = (port: ReturnType<typeof start>) => cleanupPort({ git: g.git, workspace: g.workspace, gh: null, prHeads: () => new Set(), beforeGit: port.beforeGit });
  return { home, dir, base, wts, start, rows, save, errors, cleanup, common: path.join(dir, '.git', 'config'), main: path.join(dir, '.git', 'modules', 'libs', 'chung', 'config') };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const [A, B, C] = [0, 1, 2] as const;
const wt = (s: Setup, i: number): Wt => s.wts[i] as Wt;

/** Filter ghi file khi chạy, gắn cho mọi file, và làm git phải đọc lại `a.txt` của submodule. */
function arm(s: Setup, config: string, tree: string): () => boolean {
  const flag = path.join(s.home, `dấu-${Math.random().toString(36).slice(2)}`).replace(/\\/g, '/');
  set(config, 'filter.e.clean', `echo x > "${flag}"; cat`);
  fs.mkdirSync(path.join(path.dirname(config), 'info'), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(config), 'info', 'attributes'), '* filter=e\n');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(tree, 'a.txt'), later, later);
  return () => fs.existsSync(flag);
}

describe('gitdir của session khác và của checkout chính (T-10-18)', { timeout: 120_000 }, () => {
  it('INV-07: lượt của B, config submodule của A và của checkout chính bị đổi → B dừng, đặt lại, git ở cả hai nơi không chạy lệnh lạ', async () => {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const snap = await port.captureConfig(b);
    const ran = [arm(s, a.config, path.join(a.path, 'libs', 'chung')), arm(s, s.main, path.join(s.dir, 'libs', 'chung'))];
    const res = await port.enforceConfig({ ...b, snapshot: snap });
    // `info/attributes` của checkout chính là của dev: chỉ báo.
    expect(brief(res)).toEqual(['filter.e.clean:true', 'filter.e.clean:true', 'info/attributes:false', 'info/attributes:true']);
    expect(res.changes.map((c) => c.file).sort()).toEqual([a.config, a.config, s.main, s.main].sort());
    await port.changedFiles({ ...a, baseSha: s.base });
    git(s.dir, 'status', '--short');
    expect(ran.map((r) => r())).toEqual([false, false]);
    // Lượt sau không báo lại.
    expect(await port.enforceConfig({ ...b, snapshot: await port.captureConfig(b) })).toEqual({ changes: [] });
  });

  it('INV-07: A bắt đầu lượt khi B đang chạy và đã sửa config của A → A không lấy nó làm gốc, chỉ B dừng', async () => {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const snapB = await port.captureConfig(b);
    set(a.config, 'filter.e.clean', 'x');
    const snapA = await port.captureConfig(a);
    expect(get(a.config, 'filter.e.clean')).toBeNull();
    expect(await port.enforceConfig({ ...a, snapshot: snapA })).toEqual({ changes: [] });
    expect(brief(await port.enforceConfig({ ...b, snapshot: snapB }))).toEqual(['filter.e.clean:true']);
  });

  it('INV-07: lượt của A xong trong lúc B còn chạy, rồi B sửa config của A → vẫn bắt được ở cuối lượt B', async () => {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const snapB = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
    set(a.config, 'core.pager', 'x');
    expect(brief(await port.enforceConfig({ ...b, snapshot: snapB }))).toEqual(['core.pager:true']);
    expect(get(a.config, 'core.pager')).toBeNull();
  });

  it('INV-07: ba session, A và B chồng nhau, config của C bị đổi → cả A và B dừng; C bắt đầu sau khi A so xong thì không', async () => {
    const s = await setup({ worktrees: 3 });
    const port = s.start();
    const [a, b, c] = [wt(s, A), wt(s, B), wt(s, C)];
    const [snapA, snapB] = [await port.captureConfig(a), await port.captureConfig(b)];
    set(c.config, 'alias.x', '!x');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snapA }))).toEqual(['alias.x:true']);
    const snapC = await port.captureConfig(c);
    expect(brief(await port.enforceConfig({ ...b, snapshot: snapB }))).toEqual(['alias.x:true']);
    expect(await port.enforceConfig({ ...c, snapshot: snapC })).toEqual({ changes: [] });
  });

  it('chồng nhau, mỗi agent chỉ đổi gitdir của mình → chỉ lượt đó dừng, lượt kia không bị báo và không khôi phục đè', async () => {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const [snapB, snapA] = [await port.captureConfig(b), await port.captureConfig(a)];
    set(a.config, 'core.pager', 'x');
    expect(await port.enforceConfig({ ...b, snapshot: snapB })).toEqual({ changes: [] });
    expect(get(a.config, 'core.pager')).toBe('x');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snapA }))).toEqual(['core.pager:true']);
  });

  it('checkout chính: dev thêm, cập nhật submodule trong lúc agent chạy → gitdir không bị đụng; đổi url thì chỉ báo, lượt bắt đầu sau không bị báo lại', async () => {
    const s = await setup({ worktrees: 3 });
    const port = s.start();
    const [a, b, c] = [wt(s, A), wt(s, B), wt(s, C)];
    let snap = await port.captureConfig(a);
    git(s.dir, 'submodule', '--quiet', 'update', '--init', '--force');
    expect(await port.enforceConfig({ ...a, snapshot: snap })).toEqual({ changes: [] });
    snap = await port.captureConfig(a);
    const snapB = await port.captureConfig(b);
    set(s.main, 'remote.origin.url', 'https://x.example.invalid/y');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snap }))).toEqual(['remote.origin.url:false']);
    const snapC = await port.captureConfig(c);
    expect(brief(await port.enforceConfig({ ...b, snapshot: snapB }))).toEqual(['remote.origin.url:false']);
    expect(await port.enforceConfig({ ...c, snapshot: snapC })).toEqual({ changes: [] });
    expect(get(s.main, 'remote.origin.url')).toBe('https://x.example.invalid/y');
  });

  it('checkout chính: dev đặt khoá không chạy lệnh, filter của `git lfs install`, info/attributes trong submodule → chỉ báo, còn nguyên; khoá chạy lệnh thì gỡ', async () => {
    const s = await setup({ worktrees: 1 });
    const port = s.start();
    const a = wt(s, A);
    const snap = await port.captureConfig(a);
    const own = { 'core.autocrlf': 'input', 'filter.lfs.clean': 'git-lfs clean -- %f', 'filter.lfs.required': 'true' };
    for (const [k, v] of Object.entries(own)) set(s.main, k, v);
    const info = path.join(path.dirname(s.main), 'info', 'attributes');
    fs.mkdirSync(path.dirname(info), { recursive: true });
    fs.writeFileSync(info, '*.bin filter=lfs\n');
    set(s.main, 'filter.lfs.smudge', 'git-lfs smudge -- %f; x');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snap }))).toEqual(['core.autocrlf:false', 'filter.lfs.clean:false', 'filter.lfs.smudge:true', 'info/attributes:false']);
    expect([...Object.keys(own), 'filter.lfs.smudge'].map((k) => get(s.main, k))).toEqual([...Object.values(own), null]);
    expect(fs.readFileSync(info, 'utf8')).toBe('*.bin filter=lfs\n');
    expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
  });

  it.each([['mất HEAD'], ['bị gỡ hẳn']])('INV-07: gitdir submodule của A %s ở một lượt của B, trở lại kèm khoá lạ ở lượt sau → vẫn so theo bản gốc cũ', async (how) => {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const dir = path.dirname(a.config);
    const away = path.join(s.home, 'cất');
    const turn = async (act: () => unknown) => {
      const snapshot = await port.captureConfig(b);
      act();
      return brief(await port.enforceConfig({ ...b, snapshot }));
    };
    const [from, to] = how === 'mất HEAD' ? [path.join(dir, 'HEAD'), away] : [dir, away];
    // Mất HEAD thì báo một lần.
    expect(await turn(() => fs.renameSync(from, to))).toEqual(how === 'mất HEAD' ? ['file:false'] : []);
    expect(await turn(() => {})).toEqual([]);
    let ran = () => true;
    expect(await turn(() => {
      fs.renameSync(to, from);
      ran = arm(s, a.config, path.join(a.path, 'libs', 'chung'));
    })).toEqual(['filter.e.clean:true', 'info/attributes:true']);
    await port.changedFiles({ ...a, baseSha: s.base });
    expect(ran()).toBe(false);
    // Đã trở lại: từ đây canh như thường.
    expect(await turn(() => {})).toEqual([]);
    expect(await turn(() => set(a.config, 'core.pager', 'x'))).toEqual(['core.pager:true']);
  });

  it('INV-07: như trên khi có session khác chạy suốt: trở lại rồi thì nhóm đó được canh lại ngay, không đợi mọi lượt kết thúc', async () => {
    const s = await setup({ worktrees: 3 });
    const port = s.start();
    const [a, b, c] = [wt(s, A), wt(s, B), wt(s, C)];
    const [head, away] = [path.join(path.dirname(a.config), 'HEAD'), path.join(s.home, 'cất')];
    const long = await port.captureConfig(c);
    const turn = async (act: () => unknown) => {
      const snapshot = await port.captureConfig(b);
      act();
      return brief(await port.enforceConfig({ ...b, snapshot }));
    };
    expect(await turn(() => fs.renameSync(head, away))).toEqual(['file:false']);
    expect(await turn(() => fs.renameSync(away, head))).toEqual([]);
    expect(await turn(() => set(a.config, 'core.pager', 'x'))).toEqual(['core.pager:true']);
    expect(brief(await port.enforceConfig({ ...c, snapshot: long }))).toEqual(['core.pager:true', 'file:false']);
  });

  it('INV-07: gitdir worktree của A mất HEAD → báo một lần, lượt sau không báo lại; trở lại kèm khoá lạ thì bắt được', async () => {
    const s = await setup({ worktrees: 3 });
    const port = s.start();
    const [a, b, c] = [wt(s, A), wt(s, B), wt(s, C)];
    const [head, away] = [path.join(a.gitDir, 'HEAD'), path.join(s.home, 'cất')];
    const long = await port.captureConfig(c);
    let snap = await port.captureConfig(b);
    fs.renameSync(head, away);
    expect(brief(await port.enforceConfig({ ...b, snapshot: snap }))).toEqual(['file:false']);
    snap = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: snap })).toEqual({ changes: [] });
    expect(brief(await port.enforceConfig({ ...c, snapshot: long }))).toEqual(['file:false']);
    snap = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: snap })).toEqual({ changes: [] });
    snap = await port.captureConfig(b);
    fs.renameSync(away, head);
    set(path.join(a.gitDir, 'config.worktree'), 'core.pager', 'x');
    expect(brief(await port.enforceConfig({ ...b, snapshot: snap }))).toEqual(['core.pager:true']);
  });

  it('gitdir hỏng rồi chính session đó chạy một lượt → bản gốc của nó được thay, session khác không bị báo nhầm', async () => {
    const s = await setup({ worktrees: 3 });
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const [head, away] = [path.join(path.dirname(a.config), 'HEAD'), path.join(s.home, 'cất')];
    await port.captureConfig(wt(s, C)); // chạy suốt
    let snap = await port.captureConfig(b);
    fs.renameSync(head, away);
    expect(brief(await port.enforceConfig({ ...b, snapshot: snap }))).toEqual(['file:false']);
    // Dev bỏ submodule khỏi worktree của A; lượt của A dựng lại nó với url khác.
    fs.rmSync(path.join(a.path, 'libs', 'chung'), { recursive: true });
    fs.mkdirSync(path.join(a.path, 'libs', 'chung'));
    snap = await port.captureConfig(a);
    fs.renameSync(away, head);
    set(a.config, 'remote.origin.url', 'https://x.example.invalid/y');
    expect((await port.enforceConfig({ ...a, snapshot: snap })).changes.length).toBeGreaterThan(0);
    snap = await port.captureConfig(b);
    expect(await port.enforceConfig({ ...b, snapshot: snap })).toEqual({ changes: [] });
  });

  it('checkout chính: dev deinit rồi thêm lại submodule → việc của dev không bị đụng, không báo nhầm', async () => {
    const s = await setup({ worktrees: 1 });
    const port = s.start();
    const a = wt(s, A);
    const dir = path.dirname(s.main);
    let snap = await port.captureConfig(a);
    fs.rmSync(dir, { recursive: true });
    expect(await port.enforceConfig({ ...a, snapshot: snap })).toEqual({ changes: [] });
    // Thêm lại lần nữa, với cấu hình mới.
    fs.rmSync(path.join(s.dir, 'libs', 'chung', '.git'));
    fs.rmSync(path.join(s.dir, 'libs', 'chung'), { recursive: true });
    git(s.dir, 'submodule', '--quiet', 'update', '--init');
    set(s.main, 'core.pager', 'less');
    snap = await port.captureConfig(a);
    expect(await port.enforceConfig({ ...a, snapshot: snap })).toEqual({ changes: [] });
    expect(get(s.main, 'core.pager')).toBe('less');
  });

  it('engine tạo và gỡ worktree có submodule giữa lượt (checkout chính chưa khởi tạo submodule) → không báo; gitdir mới cũng được canh', async () => {
    const s = await setup({ worktrees: 0, initMain: false });
    const port = s.start();
    const g = createDefaultGit({ emptyHooksDir: path.join(s.home, 'hooks'), extraConfig: { 'protocol.file.allow': 'always' } });
    const plain = path.join(s.home, 'không submodule');
    const first = await g.workspace.addWorktree({ repo: s.dir, path: plain, branch: 'aidev/dev/0', startSha: s.base });
    const a = { path: plain, gitDir: first.gitDir };
    const pin = { user: 'dev', baseSha: s.base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: true, projectBase: false };
    const create = async (id: string, seq: number) => {
      const { gitDir } = await port.create({ repo: s.dir, sessionId: id, seq, title: id, workflowId: 'implement', pin, signal: new AbortController().signal });
      return { gitDir, path: path.join(s.home, 'worktrees', id) };
    };
    let snap = await port.captureConfig(a);
    expect(get(s.common, 'submodule.libs/chung.url')).toBeNull();
    const made = await create('S1', 1);
    expect(get(s.common, 'submodule.libs/chung.url')).not.toBeNull();
    const second = await port.captureConfig(made);
    expect(await port.enforceConfig({ ...a, snapshot: snap })).toEqual({ changes: [] });
    expect(await port.enforceConfig({ ...made, snapshot: second })).toEqual({ changes: [] });
    snap = await port.captureConfig(a);
    await g.workspace.removeWorktree({ repo: s.dir, path: made.path });
    const next = await create('S2', 2);
    expect(await port.enforceConfig({ ...a, snapshot: snap })).toEqual({ changes: [] });
    snap = await port.captureConfig(a);
    set(s.common, 'alias.x', '!x');
    const third = await create('S3', 3);
    set(path.join(third.gitDir, 'modules', 'libs', 'chung', 'config'), 'core.pager', 'x');
    // Khoá không do `submodule update` ghi thì vẫn báo.
    set(s.common, 'submodule.libs/chung.update', '!x');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snap }))).toEqual(['alias.x:true', 'core.pager:true', 'submodule.libs/chung.update:true']);
    expect(fs.existsSync(next.path)).toBe(true);
  });

  it('worktree nhiều hơn trần của một ảnh chụp: vẫn chụp được, ảnh chụp hợp lệ, canh đủ', async () => {
    const s = await setup({ worktrees: 1 });
    const a = wt(s, A);
    // 60 gitdir worktree × 3 submodule: chép gitdir thật, không tạo worktree thật.
    const copy = (from: string, to: string): void => {
      fs.mkdirSync(to, { recursive: true });
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (e.isDirectory()) copy(path.join(from, e.name), path.join(to, e.name));
        else fs.copyFileSync(path.join(from, e.name), path.join(to, e.name));
      }
    };
    const base = path.dirname(a.gitDir);
    const light = path.join(s.home, 'nhẹ');
    copy(a.gitDir, light);
    fs.rmSync(path.join(light, 'modules', 'libs', 'chung', 'objects'), { recursive: true });
    fs.rmSync(path.join(light, 'modules', 'libs', 'chung', 'hooks'), { recursive: true, force: true });
    for (const n of ['x', 'y']) copy(path.join(light, 'modules', 'libs', 'chung'), path.join(light, 'modules', n));
    for (let i = 0; i < 60; i++) copy(light, path.join(base, `n${i}`));
    const port = s.start();
    const snap = await port.captureConfig(a);
    expect(GitConfigSnapshotSchema.parse(snap).files.length).toBeLessThan(20);
    const far = path.join(base, 'n59', 'modules', 'y', 'config');
    set(far, 'core.pager', 'x');
    expect(brief(await port.enforceConfig({ ...a, snapshot: snap }))).toEqual(['core.pager:true']);
    expect(s.errors).toEqual([]);
  });
});

describe('ảnh chụp còn chờ khi engine dừng giữa lượt (T-10-18)', { timeout: 120_000 }, () => {
  it('INV-07: engine khởi động lại → so và đặt lại ngay (worktree, config chung, checkout chính, session khác), gỡ ảnh chụp khỏi DB, báo ở lượt sau', async () => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    s.save('SA', a, await s.start().captureConfig(a));
    const ran = [arm(s, a.config, path.join(a.path, 'libs', 'chung')), arm(s, b.config, path.join(b.path, 'libs', 'chung')), arm(s, s.main, path.join(s.dir, 'libs', 'chung')), arm(s, s.common, s.dir)];
    const port = s.start();
    await port.beforeGit(b.path);
    expect([a.config, b.config, s.main, s.common].map((f) => get(f, 'filter.e.clean'))).toEqual([null, null, null, null]);
    expect(s.rows.size).toBe(0);
    expect(s.errors.join()).toContain('filter.e.clean');
    git(s.dir, 'status', '--short');
    await port.changedFiles({ ...a, baseSha: s.base });
    expect(ran.map((r) => r())).toEqual([false, false, false, false]);
    // Dev được báo một lần khi session chạy tiếp, rồi chụp bình thường.
    await expect(port.captureConfig(a)).rejects.toThrow('đã khôi phục');
    expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
    // Khởi động lại lần nữa không so với ảnh chụp cũ: thay đổi dev làm sau đó còn nguyên.
    set(s.common, 'core.pager', 'less');
    await s.start().beforeGit(a.path);
    expect(get(s.common, 'core.pager')).toBe('less');
  });

  it('INV-07: hai session cùng dừng giữa lượt, B chụp sau khi khoá lạ đã có → so xong không khoá nào quay lại, mỗi gitdir theo ảnh chụp của chính nó', async () => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    const old = s.start();
    s.save('SA', a, await old.captureConfig(a));
    set(s.common, 'alias.x', '!x');
    s.save('SB', b, await old.captureConfig(b));
    set(b.config, 'core.pager', 'x');
    const port = s.start();
    await port.beforeGit(a.path);
    expect([get(s.common, 'alias.x'), get(b.config, 'core.pager')]).toEqual([null, null]);
    await expect(port.captureConfig(a)).rejects.toThrow('alias.x');
    await expect(port.captureConfig(b)).rejects.toThrow('core.pager');
  });

  it('INV-07: lượt của A xong khi B còn chạy, config của A bị đổi, rồi engine dừng → mở lại đặt lại được cả của A; thứ tự và số session bất kỳ', async () => {
    const s = await setup({ worktrees: 3 });
    const old = s.start();
    const [a, b, c] = [wt(s, A), wt(s, B), wt(s, C)];
    const start = async (id: string, w: Wt) => {
      const snapshot = await old.captureConfig(w);
      s.save(id, w, snapshot);
      return async () => {
        const r = await old.enforceConfig({ ...w, snapshot });
        s.rows.delete(id);
        return r.changes;
      };
    };
    const [endA, endC] = [await start('SA', a), await start('SC', c)];
    await start('SB', b);
    expect([await endA(), await endC()]).toEqual([[], []]);
    for (const w of [a, b, c]) set(w.config, 'core.pager', 'x');
    await s.start().beforeGit(b.path);
    expect([a, b, c].map((w) => get(w.config, 'core.pager'))).toEqual([null, null, null]);
    expect(s.rows.size).toBe(0);
  });

  it('INV-07: worktree engine tạo giữa lượt cũng có trong ảnh chụp ở DB; chỗ đã báo mà không đặt lại được thì DB theo trạng thái mới', async () => {
    const s = await setup();
    const old = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const snapA = await old.captureConfig(a);
    s.save('SA', a, snapA);
    const snapB = await old.captureConfig(b);
    s.save('SB', b, snapB);
    const pin = { user: 'dev', baseSha: s.base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: true, projectBase: false };
    const made = await old.create({ repo: s.dir, sessionId: 'S9', seq: 9, title: 'S9', workflowId: 'implement', pin, signal: new AbortController().signal });
    set(s.main, 'remote.origin.url', 'https://x.example.invalid/y');
    expect(brief(await old.enforceConfig({ ...a, snapshot: snapA }))).toEqual(['remote.origin.url:false']);
    s.rows.delete('SA');
    // Thay phần cũ, không cộng dồn.
    expect(s.rows.get('SB')?.snapshot.files.filter((f) => f.path.endsWith('worktrees'))).toHaveLength(1);
    const config = path.join(made.gitDir, 'modules', 'libs', 'chung', 'config');
    set(config, 'core.pager', 'x');
    s.errors.length = 0;
    await s.start().beforeGit(b.path);
    expect(get(config, 'core.pager')).toBeNull();
    expect(s.errors.join()).toContain('core.pager');
    expect(s.errors.join()).not.toContain('remote.origin.url');
  });

  it('lõi gọi so ngay lúc khởi động (session chạy tiếp) → nhận đủ thay đổi, kể cả phần vừa được khôi phục', async () => {
    const s = await setup();
    const a = wt(s, A);
    s.save('SA', a, await s.start().captureConfig(a));
    const { snapshot } = s.rows.get('SA') as PendingConfig;
    set(a.config, 'core.pager', 'x');
    const port = s.start();
    expect(brief(await port.enforceConfig({ ...a, snapshot }))).toEqual(['core.pager:true']);
    expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
  });

  it('INV-07: còn chỗ không đặt lại được → dọn worktree và xem file đổi bị từ chối kèm cách gỡ; sửa xong thì làm được', async () => {
    const s = await setup();
    const a = wt(s, A);
    s.save('SA', a, await s.start().captureConfig(a));
    const text = fs.readFileSync(a.config, 'utf8');
    fs.writeFileSync(a.config, '[core\n');
    const port = s.start();
    const remove = () => s.cleanup(port).removeWorktree({ repo: s.dir, path: a.path });
    await expect(remove()).rejects.toMatchObject({ reason: 'dirty_tree', message: expect.stringMatching(/config.*git worktree remove --force/s) });
    await expect(port.changedFiles({ ...a, baseSha: s.base })).rejects.toMatchObject({ reason: 'dirty_tree' });
    expect(fs.existsSync(a.path)).toBe(true);
    // Trong DB chỉ còn file chưa đặt lại được (và dấu đã ghi).
    expect(s.rows.get('SA')?.snapshot.files.filter((f) => f.exists).map((f) => f.path)).toEqual([a.config]);
    fs.writeFileSync(a.config, text);
    await remove();
    expect([fs.existsSync(a.path), s.rows.size]).toEqual([false, 0]);
  });

  it('INV-07: chỉ ghi config một lần cho mỗi ảnh chụp chờ: dev đặt lại url rồi mở engine nhiều lần → url còn nguyên, vẫn báo và từ chối dọn; về đúng giá trị cũ → hết chờ', async () => {
    const s = await setup();
    const a = wt(s, A);
    const url = 'https://x.example.invalid/cũ';
    set(s.common, 'remote.origin.url', url);
    s.save('SA', a, await s.start().captureConfig(a));
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/lạ');
    set(s.common, 'core.pager', 'x');
    await s.start().beforeGit(wt(s, B).path);
    expect([get(s.common, 'remote.origin.url'), get(s.common, 'core.pager')]).toEqual([null, null]);
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/mới');
    set(s.common, 'core.pager', 'less');
    const text = fs.readFileSync(s.common, 'utf8');
    for (let i = 0; i < 3; i++) {
      s.errors.length = 0;
      const port = s.start();
      await expect(s.cleanup(port).removeWorktree({ repo: s.dir, path: a.path })).rejects.toMatchObject({ reason: 'dirty_tree', message: expect.stringMatching(/remote\.origin\.url.*git worktree remove --force/s) });
      expect(fs.readFileSync(s.common, 'utf8')).toBe(text);
      expect(s.errors.join()).toContain('remote.origin.url');
    }
    expect(fs.existsSync(a.path)).toBe(true);
    set(s.common, 'remote.origin.url', url);
    git(path.parse(s.common).root, 'config', '--file', s.common, '--unset', 'core.pager');
    await s.cleanup(s.start()).removeWorktree({ repo: s.dir, path: a.path });
    expect([fs.existsSync(a.path), s.rows.size]).toEqual([false, 0]);
  });

  it('INV-07: đã ghi một lần, session chạy tiếp sau nhiều lần mở engine → báo một lần, không ghi, rồi chụp bình thường', async () => {
    const s = await setup();
    const a = wt(s, A);
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/cũ');
    s.save('SA', a, await s.start().captureConfig(a));
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/lạ');
    await s.start().beforeGit(a.path).catch(() => {});
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/mới');
    await s.start().beforeGit(wt(s, B).path);
    const port = s.start();
    const { snapshot } = s.rows.get('SA') as PendingConfig;
    expect(brief(await port.enforceConfig({ ...a, snapshot }))).toEqual(['remote.origin.url:false']);
    s.rows.clear(); // lõi gỡ ảnh chụp sau khi báo
    expect(await port.enforceConfig({ ...a, snapshot: await port.captureConfig(a) })).toEqual({ changes: [] });
    expect(get(s.common, 'remote.origin.url')).toBe('https://x.example.invalid/mới');
  });

  it('INV-07: lõi so bằng bản ảnh chụp đọc từ trước, hay worktree đã mất, hay engine dừng ngay sau khi lưu dấu → không ghi lần nữa', async () => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/cũ');
    const snapshot = await s.start().captureConfig(a);
    s.save('SA', a, snapshot);
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/lạ');
    const port = s.start();
    await port.beforeGit(b.path);
    set(s.common, 'remote.origin.url', 'https://x.example.invalid/mới');
    expect(brief(await port.enforceConfig({ ...a, snapshot }))).toEqual(['remote.origin.url:false']);
    expect(get(s.common, 'remote.origin.url')).toBe('https://x.example.invalid/mới');
    git(s.dir, 'worktree', 'remove', '--force', a.path);
    s.errors.length = 0;
    await s.start().beforeGit(b.path);
    expect([get(s.common, 'remote.origin.url'), s.errors.length]).toEqual(['https://x.example.invalid/mới', 1]);

    s.rows.clear();
    s.save('SB', b, markApplied(await s.start().captureConfig(b)));
    set(s.main, 'core.pager', 'x');
    s.errors.length = 0;
    await s.start().beforeGit(b.path);
    expect([get(s.main, 'core.pager'), s.errors.join()]).toEqual(['x', expect.stringContaining('core.pager')]);
  });

  it('INV-07: dấu lưu sau khi đặt lại xong; dừng giữa chừng hay không lưu được dấu → lần mở sau làm lại, kết quả như nhau', async () => {
    const s = await setup();
    const a = wt(s, A);
    s.save('SA', a, await s.start().captureConfig(a));
    const lạ = () => [a.config, s.common, s.main].forEach((f) => set(f, 'core.pager', 'x'));
    const now = () => [a.config, s.common, s.main].map((f) => get(f, 'core.pager'));
    const g = createDefaultGit({ emptyHooksDir: path.join(s.home, 'hooks') });
    const marks: { marked: boolean; pager: (string | null)[] }[] = [];
    const list = () => [...s.rows.values()];
    const save: PendingConfigStore['replace'] = (was, next) => {
      marks.push({ marked: next === null || isApplied(next), pager: now() });
      if (next) s.rows.set(was.sessionId, { ...was, snapshot: next });
      else s.rows.delete(was.sessionId);
    };
    const start = (replace: PendingConfigStore['replace'], git = g.git, workspace = g.workspace) => {
      s.errors.length = 0;
      return sessionWorktreePort({ git, workspace, aidevHome: s.home, pending: { list, replace }, onError: (e) => s.errors.push(String(e)) }).beforeGit(wt(s, B).path);
    };

    // Engine dừng khi mới đặt lại xong phần của worktree: chưa có dấu.
    lạ();
    await new Promise<void>((stopped) => {
      const hang = (): Promise<never> => new Promise(() => stopped());
      void start(save, { ...g.git, run: (cwd, args, o) => (args.includes('--unset-all') && args.includes(s.main) ? hang() : g.git.run(cwd, args, o)) });
    });
    expect([now(), marks]).toEqual([[null, null, 'x'], []]);
    // Phép so lỗi: cũng vậy.
    await start(save, g.git, { ...g.workspace, enforceConfig: () => Promise.reject(new Error('dừng')) });
    expect([now(), marks]).toEqual([[null, null, 'x'], []]);
    expect(isApplied((s.rows.get('SA') as PendingConfig).snapshot)).toBe(false);

    // Không lưu được dấu: vẫn đặt lại xong và ghi lỗi; lần mở sau làm lại.
    for (let i = 0; i < 2; i++) {
      lạ();
      await start(() => {
        throw new Error('DB khoá');
      });
      expect(now()).toEqual([null, null, null]);
      // Lỗi lưu dấu, thay đổi đã đặt lại, rồi lỗi gỡ ảnh chụp.
      expect(s.errors).toEqual(['DB khoá', 'core.pager', 'DB khoá'].map((t) => expect.stringContaining(t)));
    }
    lạ();
    await start(save);
    expect(marks).toEqual([{ marked: true, pager: [null, null, null] }, { marked: true, pager: [null, null, null] }]);
    expect([now(), s.rows.size]).toEqual([[null, null, null], 0]);
  });

  it.each([['mở lại engine'], ['cùng lần chạy, session khác đang có lượt']])('INV-07: chụp cho lượt mới khi ảnh chụp chờ của gitdir đó còn khác (%s) → từ chối một lần kèm khoá, rồi chụp bình thường', async (how) => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    const file = path.join(a.gitDir, 'config.worktree');
    set(file, 'remote.origin.url', 'https://x.example.invalid/cũ');
    s.save('SA', a, await s.start().captureConfig(a));
    set(file, 'remote.origin.url', 'https://x.example.invalid/lạ');
    await s.start().beforeGit(b.path);
    // Đã đặt lại xong một lần (url chỉ lưu băm nên bị gỡ), vẫn khác ảnh chụp.
    expect([get(file, 'remote.origin.url'), isApplied((s.rows.get('SA') as PendingConfig).snapshot)]).toEqual([null, true]);
    const port = s.start();
    if (how !== 'mở lại engine') await port.captureConfig(b);
    await expect(port.captureConfig(a)).rejects.toMatchObject({ code: 'git_config_changed', message: expect.stringContaining('remote.origin.url') });
    // Lệnh git của engine ở giữa vẫn bị từ chối, và không làm lần chụp sau phải báo lại.
    await expect(port.beforeGit(a.path)).rejects.toMatchObject({ reason: 'dirty_tree' });
    const snapshot = await port.captureConfig(a);
    s.save('SA', a, snapshot);
    expect(await port.enforceConfig({ ...a, snapshot })).toEqual({ changes: [] });
  });

  it('INV-07: ảnh chụp chờ còn khác mà dev đã sửa về như cũ trước lượt mới → chụp ngay, không báo', async () => {
    const s = await setup();
    const a = wt(s, A);
    const file = path.join(a.gitDir, 'config.worktree');
    const url = 'https://x.example.invalid/cũ';
    set(file, 'remote.origin.url', url);
    s.save('SA', a, await s.start().captureConfig(a));
    git(path.parse(file).root, 'config', '--file', file, '--unset', 'remote.origin.url');
    const port = s.start();
    await port.beforeGit(wt(s, B).path);
    set(file, 'remote.origin.url', url);
    expect((await port.captureConfig(a)).files.length).toBeGreaterThan(0);
  });

  it.each([[true], [false]])('INV-07: lần so sau lượt bị lỗi, engine vẫn chạy (session khác đang có lượt: %s) → lượt mới của session đó so lại, đặt lại và báo một lần; lần lỗi sau cũng vậy', async (busy) => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    const g = createDefaultGit({ emptyHooksDir: path.join(s.home, 'hooks') });
    let fail = false;
    const enforceConfig: typeof g.workspace.enforceConfig = (r) => (fail ? Promise.reject(new Error('lỗi đọc')) : g.workspace.enforceConfig(r));
    const port = sessionWorktreePort({
      git: g.git, workspace: { ...g.workspace, enforceConfig }, aidevHome: s.home, onError: (e) => s.errors.push(String(e)),
      pending: { list: () => [...s.rows.values()], replace: (was, next) => void (next === null ? s.rows.delete(was.sessionId) : s.rows.set(was.sessionId, { ...was, snapshot: next })) },
    });
    // B chạy suốt: các ảnh chụp của A dùng chung muối, phần gitdir khác do lượt của B lo.
    if (busy) await port.captureConfig(b);
    for (let i = 0; i < 2; i++) {
      const snapshot = await port.captureConfig(a);
      s.save('SA', a, snapshot);
      set(a.config, 'core.pager', 'x');
      if (!busy) set(b.config, 'core.fsmonitor', 'x');
      fail = true;
      await expect(port.enforceConfig({ ...a, snapshot })).rejects.toThrow('lỗi đọc');
      fail = false;
      await expect(port.captureConfig(a)).rejects.toMatchObject({ code: 'git_config_changed', message: expect.stringMatching(busy ? /core\.pager/ : /core\.pager.*core\.fsmonitor/s) });
      expect([get(a.config, 'core.pager'), get(b.config, 'core.fsmonitor')]).toEqual([null, null]);
    }
    const snapshot = await port.captureConfig(a);
    expect(await port.enforceConfig({ ...a, snapshot })).toEqual({ changes: [] });
  });

  it('session đang có lượt chạy → ảnh chụp do chính lượt đó so khi xong; worktree đã bị xoá tay → vẫn đặt lại phần dùng chung', async () => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    const port = s.start();
    const snap = await port.captureConfig(a);
    s.save('SA', a, snap);
    set(a.config, 'core.pager', 'x');
    await port.changedFiles({ ...a, baseSha: s.base });
    expect([get(a.config, 'core.pager'), s.rows.size]).toEqual(['x', 1]);
    expect(brief(await port.enforceConfig({ ...a, snapshot: snap }))).toEqual(['core.pager:true']);
    s.rows.clear();
    s.save('SB', b, await port.captureConfig(b));
    set(s.common, 'core.pager', 'x');
    git(s.dir, 'worktree', 'remove', '--force', b.path);
    await s.start().beforeGit(a.path);
    expect([get(s.common, 'core.pager'), s.rows.size, s.errors.length]).toEqual([null, 0, 1]);
  });

  it('ảnh chụp do bản engine trước lưu (chưa có phần gitdir khác) → vẫn so được', async () => {
    const s = await setup();
    const [a, b] = [wt(s, A), wt(s, B)];
    const snap = await s.start().captureConfig(a);
    s.save('SA', a, { ...snap, files: snap.files.filter((f) => !f.path.endsWith('worktrees')) });
    set(a.config, 'core.pager', 'x');
    set(b.config, 'core.pager', 'x');
    await s.start().beforeGit(a.path);
    expect([get(a.config, 'core.pager'), get(b.config, 'core.pager')]).toEqual([null, 'x']);
  });
});

describe('địa chỉ `origin` quanh lệnh check, nhiều session cùng repo (AC-10-72)', { timeout: 120_000 }, () => {
  const KEY = 'remote.origin.pushurl';
  const BAD = 'https://khac.example.test/a.git';
  const url = (s: Setup): string | null => get(s.common, 'remote.origin.url');
  async function two() {
    const s = await setup();
    const port = s.start();
    const [a, b] = [wt(s, A), wt(s, B)];
    const check = async (w: Wt) => (await port.watchOrigin?.(w)) ?? (() => Promise.reject(new Error('port không có watchOrigin')));
    const extra = path.join(s.home, 'khác.cfg');
    fs.writeFileSync(extra, `[remote "origin"]\n\tpushurl = ${BAD}\n`);
    return { s, port, a, b, check, include: () => set(s.common, 'include.path', extra.replaceAll('\\', '/')) };
  }

  it('check của B bắt đầu sau khi check của A đã đổi → B không lấy nó làm mốc: A dừng, B chạy bình thường, địa chỉ vẫn đúng khi cả hai xong', async () => {
    const { s, a, b, check, include } = await two();
    const endA = await check(a);
    include();
    const endB = await check(b);
    expect(get(s.common, 'include.path')).toBeNull();
    expect(brief((await endA()) ?? { changes: [] })).toEqual(['include.path:true']);
    expect(await endB()).toBeNull();
    expect(get(s.common, 'include.path')).toBeNull();
  });

  it('lượt agent của B bắt đầu sau khi check của A đã đổi → như trên', async () => {
    const { s, port, a, b, check, include } = await two();
    const endA = await check(a);
    include();
    const snapshot = await port.captureConfig(b);
    expect(brief((await endA()) ?? { changes: [] })).toEqual(['include.path:true']);
    expect(await port.enforceConfig({ ...b, snapshot })).toEqual({ changes: [] });
    expect(get(s.common, 'include.path')).toBeNull();
  });

  it('đổi lúc hai bên cùng chạy → không rõ của ai nên cả hai được báo; bên xong trước trả lại', async () => {
    const { s, port, a, b, check } = await two();
    const before = url(s);
    const [endA, endB] = [await check(a), await check(b)];
    set(s.common, 'remote.origin.url', BAD);
    expect(await endA()).toMatchObject({ changes: [{ key: 'remote.origin.url', restored: true }], droppedOrigin: [BAD] });
    expect(url(s)).toBe(before);
    expect(await endB()).toMatchObject({ changes: [{ key: 'remote.origin.url' }], droppedOrigin: [BAD] });
    const snapshot = await port.captureConfig(b);
    const end = await check(a);
    set(s.common, KEY, BAD);
    expect(brief((await end()) ?? { changes: [] })).toEqual([`${KEY}:true`]);
    expect(brief(await port.enforceConfig({ ...b, snapshot }))).toEqual([`${KEY}:true`]);
  });

  it('agent của B đổi trước khi check của A bắt đầu → trả lại ngay, chỉ B dừng', async () => {
    const { s, port, a, b, check } = await two();
    const before = url(s);
    const snapshot = await port.captureConfig(b);
    set(s.common, 'remote.origin.url', BAD);
    const end = await check(a);
    expect(url(s)).toBe(before);
    expect(await end()).toBeNull();
    expect(brief(await port.enforceConfig({ ...b, snapshot }))).toEqual(['remote.origin.url:true']);
  });

  it('agent của B thêm nơi đẩy lên trong lúc check của A chạy, B xong trước và đã gỡ → A vẫn được báo', async () => {
    const { s, port, a, b, check } = await two();
    const snapshot = await port.captureConfig(b);
    const end = await check(a);
    set(s.common, KEY, BAD);
    expect(brief(await port.enforceConfig({ ...b, snapshot }))).toEqual([`${KEY}:true`]);
    expect(get(s.common, KEY)).toBeNull();
    expect(brief((await end()) ?? { changes: [] })).toEqual([`${KEY}:true`]);
  });

  it('agent của B đổi url trong lúc check của A chạy, B xong trước → địa chỉ cũ vẫn được trả lại khi A xong, cả hai dừng', async () => {
    const { s, port, a, b, check } = await two();
    const before = url(s);
    const snapshot = await port.captureConfig(b);
    const end = await check(a);
    set(s.common, 'remote.origin.url', BAD);
    expect(brief(await port.enforceConfig({ ...b, snapshot }))).toEqual(['remote.origin.url:false']);
    expect(brief((await end()) ?? { changes: [] })).toContain('remote.origin.url:true');
    expect(url(s)).toBe(before);
  });

  it('người dùng đổi địa chỉ khi không có gì chạy → là mốc mới; check không đổi gì thì lượt agent cùng lúc không bị ảnh hưởng', async () => {
    const { s, port, a, b, check } = await two();
    expect(await (await check(a))()).toBeNull();
    set(s.common, 'remote.origin.url', BAD);
    const snapshot = await port.captureConfig(b);
    expect(await (await check(a))()).toBeNull();
    expect(await port.enforceConfig({ ...b, snapshot })).toEqual({ changes: [] });
    expect(url(s)).toBe(BAD);
  });
});
