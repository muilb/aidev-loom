// cleanTree: danh sách file phải đúng là của commit HEAD theo mã băm, không chỉ theo điều kho object đọc ra (02 §6.4, INV-07).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { type GitClient, cleanTree, worktreeGitDir } from '../src/index.ts';
import { assertCommitSafe } from '../src/clean.ts';
import { diffFromHead, provenHeadTree } from '../src/head-diff.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const { git, ws } = makeKit();
const FILES = { 'a.ts': 'a\n', 't/x.ts': 'tốt 1\n', 't/lib/y.ts': 'y\n' };
const OTHER = 'khác 1\n';

interface Tree {
  wt: string;
  gitDir: string;
  sub: string;
}
/** Worktree liên kết của `repo` (submodule đã khởi tạo nếu có). */
async function worktree(repo: string): Promise<Tree> {
  const wt = path.join(path.dirname(repo), 'worktree phiên');
  await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
  await git.run(wt, ['submodule', 'update', '--init', '-q']);
  return { wt, gitDir: await worktreeGitDir(git, repo, wt), sub: path.join(wt, 'sm') };
}
/** Repo và submodule `sm`, cùng nội dung `FILES`. */
async function setup(): Promise<Tree> {
  const root = tmp('clean object ');
  const lib = path.join(root, 'thư viện');
  await initRepo(git, lib, { ...FILES, 'lib.ts': 'lib\n' });
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, FILES);
  await git.run(repo, ['submodule', 'add', '-q', lib, 'sm']);
  await git.run(repo, ['commit', '-q', '-m', 'submodule']);
  return worktree(repo);
}

const raw = (dir: string, args: string[], input?: Buffer): Buffer => execFileSync('git', args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], ...(input ? { input } : {}) });
const store = async (dir: string): Promise<string> => path.join(path.resolve(dir, await git.out(dir, ['rev-parse', '--git-common-dir'])), 'objects');
const looseFile = (objects: string, oid: string): string => path.join(objects, oid.slice(0, 2), oid.slice(2));

/** Ghi `body` thành object rời mang tên `oid`, không kiểm mã băm. */
function putLoose(objects: string, oid: string, type: string, body: Buffer): void {
  const file = looseFile(objects, oid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body])));
}
/** Bung mọi pack thành object rời. */
function unpack(dir: string, objects: string): void {
  const packs = path.join(objects, 'pack');
  for (const name of fs.readdirSync(packs).filter((n) => n.endsWith('.pack'))) {
    const data = fs.readFileSync(path.join(packs, name));
    for (const ext of ['.pack', '.idx', '.rev']) fs.rmSync(path.join(packs, name.replace(/\.pack$/, ext)), { force: true });
    raw(dir, ['unpack-objects', '-q'], data);
  }
}
/** Đóng riêng `oid` vào một pack có mtime `time`, bỏ bản rời. */
function packOne(dir: string, objects: string, oid: string, time: Date): void {
  const name = raw(dir, ['pack-objects', '-q', path.join(objects, 'pack', `pack-${time.getTime()}`)], Buffer.from(`${oid}\n`)).toString().trim();
  fs.rmSync(looseFile(objects, oid));
  for (const ext of ['pack', 'idx']) fs.utimesSync(path.join(objects, 'pack', `pack-${time.getTime()}-${name}.${ext}`), time, time);
}

/** Thư mục `t` của HEAD: nội dung thật, và nội dung khác có `t/x.ts` = `OTHER` (blob của nó đã nằm trong kho). */
async function twoBodies(dir: string): Promise<{ objects: string; oid: string; real: Buffer; other: Buffer }> {
  const objects = await store(dir);
  unpack(dir, objects);
  const oid = await git.out(dir, ['rev-parse', 'HEAD:t']);
  const real = raw(dir, ['cat-file', 'tree', oid]);
  const from = Buffer.from(await git.out(dir, ['rev-parse', 'HEAD:t/x.ts']), 'hex');
  const to = raw(dir, ['hash-object', '-w', '--stdin'], Buffer.from(OTHER)).toString().trim();
  const other = Buffer.from(real);
  Buffer.from(to, 'hex').copy(other, real.indexOf(from));
  return { objects, oid, real, other };
}
/** Đặt cây và index theo điều kho object đang đọc ra. */
async function follow(dir: string): Promise<void> {
  write(dir, { 't/x.ts': OTHER });
  await git.run(dir, ['read-tree', 'HEAD']);
  await git.run(dir, ['update-index', '-q', '--refresh'], { okCodes: [0, 1] });
}

async function expectRefused({ wt, gitDir }: Tree, message: string, g: GitClient = git): Promise<void> {
  write(wt, { 'x.tmp': 'x' });
  const err = await cleanTree(g, { worktree: wt, gitDir, keepDirs: [] }).catch((e: unknown) => e);
  expect(err).toMatchObject({ reason: 'dirty_tree' });
  expect((err as Error).message).toContain(message);
  expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
}
async function expectClean({ wt, gitDir }: Tree, sparse?: string[]): Promise<void> {
  write(wt, { 'x.tmp': 'x' });
  await cleanTree(git, { worktree: wt, gitDir, keepDirs: [], ...(sparse ? { sparse } : {}) });
  expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
}
/** Hai lệnh git có thể gặp hai bản khác nhau của một object: client đổi bản (`swap`) đúng lúc lệnh `cmd` chạy ở `dir`. */
function swapping(dir: string, cmd: string, swap: (on: boolean) => void): GitClient {
  const run: GitClient['run'] = async (cwd, args, o) => {
    if (!args.includes(cmd) || cwd !== dir) return git.run(cwd, args, o);
    swap(true);
    try {
      return await git.run(cwd, args, o);
    } finally {
      swap(false);
    }
  };
  return { run, out: async (cwd, args, o) => (await run(cwd, args, o)).stdout.trim() };
}
const OLD = new Date('2020-01-01T00:00:00Z');
const NEW = new Date('2021-01-01T00:00:00Z');

describe('cleanTree: nội dung object không đúng mã băm (02 §6.4)', { timeout: 60_000 }, () => {
  it.each([['gốc', 'rời'], ['gốc', 'pack'], ['submodule', 'rời'], ['submodule', 'pack']])('INV-07: tree ở %s, dạng %s → từ chối; trả lại nội dung thật → làm sạch được', async (where, form) => {
    const t = await setup();
    const dir = where === 'gốc' ? t.wt : t.sub;
    const { objects, oid, real, other } = await twoBodies(dir);
    putLoose(objects, oid, 'tree', other);
    if (form === 'pack') packOne(dir, objects, oid, NEW);
    await follow(dir);
    // Điều kiện của ca này: riêng git thì thấy cây đúng bằng HEAD.
    expect(await diffFromHead(git, dir)).toEqual([]);
    await expectRefused(t, 'không khớp mã băm');
    unpack(dir, objects);
    putLoose(objects, oid, 'tree', real);
    // Dựng lại index từ đầu: `reset` tin phần đệm tree trong index cũ.
    await git.run(dir, ['read-tree', '--empty']);
    await git.run(dir, ['reset', '-q', '--hard']);
    await expectClean(t);
  });

  it('INV-07: tree gốc của commit (không phải thư mục con) → từ chối', async () => {
    const t = await setup();
    const objects = await store(t.wt);
    const oid = await git.out(t.wt, ['rev-parse', 'HEAD^{tree}']);
    const real = raw(t.wt, ['cat-file', 'tree', oid]);
    write(t.wt, { 'a.ts': 'b\n' });
    await git.run(t.wt, ['add', 'a.ts']);
    putLoose(objects, oid, 'tree', raw(t.wt, ['cat-file', 'tree', await git.out(t.wt, ['write-tree'])]));
    await expectRefused(t, 'không khớp mã băm');
    // Danh sách tự nhất quán nhưng của cây khác cây mà commit ghi: không được nhận.
    putLoose(objects, oid, 'tree', real);
    expect(await provenHeadTree(git, t.wt, oid)).not.toBeNull();
    expect(await provenHeadTree(git, t.wt, await git.out(t.wt, ['write-tree']))).toBeNull();
  });

  it.each([['gốc'], ['submodule']])('INV-07: commit ở %s → từ chối', async (where) => {
    const t = await setup();
    const dir = where === 'gốc' ? t.wt : t.sub;
    const objects = await store(dir);
    unpack(dir, objects);
    const sha = await git.out(dir, ['rev-parse', 'HEAD']);
    const body = raw(dir, ['cat-file', 'commit', sha]).toString();
    write(dir, { 't/x.ts': OTHER });
    await git.run(dir, ['add', 't/x.ts']);
    const tree = await git.out(dir, ['write-tree']);
    putLoose(objects, sha, 'commit', Buffer.from(body.replace(/^tree [0-9a-f]+/, `tree ${tree}`)));
    await expectRefused(t, where === 'gốc' ? 'HEAD của worktree' : 'HEAD của submodule');
  });

  it.each([['pack', 'rời'], ['rời', 'pack'], ['pack cũ', 'pack mới'], ['pack mới', 'pack cũ']])('INV-07: hai bản của một tree, bản đúng ở %s, bản khác ở %s; cây theo bản khác → từ chối', async (good, bad) => {
    const t = await setup();
    const { objects, oid, real, other } = await twoBodies(t.wt);
    for (const [place, body] of [[good, real], [bad, other]] as const) {
      if (place === 'rời') continue;
      putLoose(objects, oid, 'tree', body);
      packOne(t.wt, objects, oid, place === 'pack cũ' ? OLD : NEW);
    }
    if (good === 'rời' || bad === 'rời') putLoose(objects, oid, 'tree', good === 'rời' ? real : other);
    await follow(t.wt);
    await expectRefused(t, '');
  });

  it('INV-07: index có mục mà commit không có, phần đệm tree trong index khớp HEAD nên `status` không báo → từ chối', async () => {
    const t = await setup();
    const { objects, oid, real, other } = await twoBodies(t.wt);
    const added = Buffer.concat([Buffer.from('100644 zz.ts\0'), other.subarray(-20)]);
    putLoose(objects, oid, 'tree', Buffer.concat([real, added]));
    await git.run(t.wt, ['read-tree', 'HEAD']);
    putLoose(objects, oid, 'tree', real);
    fs.writeFileSync(path.join(t.wt, 't', 'zz.ts'), raw(t.wt, ['cat-file', 'blob', added.subarray(-20).toString('hex')]));
    await git.run(t.wt, ['update-index', '-q', '--refresh']);
    expect(await git.out(t.wt, ['status', '--porcelain', '--untracked-files=no'])).toBe('');
    expect(await git.out(t.wt, ['ls-files', 't'])).toContain('zz.ts');
    await expectRefused(t, 'index của git');
  });

  it('INV-07: index tạm của lượt một process đọc ra bản khác của tree → từ chối', async () => {
    const t = await setup();
    const { objects, oid, real, other } = await twoBodies(t.wt);
    const file = path.join(t.wt, 't', 'x.ts');
    await git.run(t.wt, ['config', 'core.trustctime', 'false']);
    fs.utimesSync(file, OLD, OLD);
    await git.run(t.wt, ['update-index', '-q', '--refresh']);
    expect(fs.statSync(file).size).toBe(Buffer.byteLength(OTHER));
    fs.writeFileSync(file, OTHER);
    fs.utimesSync(file, OLD, OLD);
    await expectRefused(t, 'kho object', swapping(t.wt, 'read-tree', (on) => putLoose(objects, oid, 'tree', on ? other : real)));
    await expectRefused(t, 't/x.ts');
  });

  it('INV-07: commit bị cắt khi đọc; `cat-file --batch` lỗi → từ chối', async () => {
    const t = await setup();
    const cut: GitClient['run'] = async (cwd, args, o) => ({ ...(await git.run(cwd, args, o)), ...(args.includes('cat-file') ? { truncated: true } : {}) });
    await expectRefused(t, 'HEAD của worktree', { run: cut, out: async (cwd, args, o) => (await cut(cwd, args, o)).stdout.trim() });
    const { objects, oid } = await twoBodies(t.wt);
    fs.rmSync(looseFile(objects, oid));
    await expectRefused(t, 'không đọc được');
  });

  it('đường commit không đọc thêm: không băm lại tree', async () => {
    const t = await setup();
    const seen: string[] = [];
    const g: GitClient = { run: (cwd, args, o) => (seen.push(args.join(' ')), git.run(cwd, args, o)), out: (cwd, args, o) => (seen.push(args.join(' ')), git.out(cwd, args, o)) };
    await assertCommitSafe(g, t.wt, t.gitDir);
    expect(seen.filter((a) => a.includes('ls-tree -r -z'))).toHaveLength(2);
    expect(seen.filter((a) => a.includes('ls-tree -r -t') || a.includes('cat-file commit') || a.includes('--batch'))).toEqual([]);
  });
});

describe('cleanTree: đối chứng, cây sạch vẫn làm sạch được (02 §6.4)', { timeout: 60_000 }, () => {
  /** Commit có cây `tree` thành HEAD của repo mới, rồi tạo worktree. */
  async function fromTree(make: (repo: string, blob: string) => string): Promise<Tree> {
    const repo = path.join(tmp('clean object cây '), 'repo');
    await initRepo(git, repo, FILES);
    const tree = make(repo, await git.out(repo, ['rev-parse', 'HEAD:a.ts']));
    await git.run(repo, ['update-ref', 'HEAD', await git.out(repo, ['commit-tree', '-m', 'cây', tree])]);
    return worktree(repo);
  }
  const mkTree = (repo: string, entries: [string, string, string][]): string => {
    const input = Buffer.concat(entries.flatMap(([mode, name, oid]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')]));
    return raw(repo, ['hash-object', '-t', 'tree', '--literally', '-w', '--stdin'], input).toString().trim();
  };

  it('repo có submodule, object rời, rồi đóng pack', async () => {
    const t = await setup();
    await expectClean(t);
    for (const dir of [t.wt, t.sub]) await git.run(dir, ['repack', '-a', '-d', '-q']);
    await expectClean(t);
  });

  it('repo shallow', async () => {
    const root = tmp('clean object shallow ');
    const src = path.join(root, 'nguồn');
    await initRepo(git, src, FILES);
    write(src, { 'a.ts': 'a2\n' });
    await git.run(src, ['commit', '-q', '-a', '-m', '2']);
    const repo = path.join(root, 'repo');
    await git.run(root, ['clone', '-q', '--depth', '1', `file://${src.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`, repo]);
    expect(await git.out(repo, ['rev-parse', '--is-shallow-repository'])).toBe('true');
    await expectClean(await worktree(repo));
  });

  it('repo SHA-256; nội dung tree sai mã băm vẫn bị từ chối', async () => {
    const repo = path.join(tmp('clean object sha256 '), 'repo');
    fs.mkdirSync(repo);
    await git.run(repo, ['init', '-q', '--object-format=sha256']);
    await initRepo(git, repo, FILES);
    const t = await worktree(repo);
    expect(await git.out(t.wt, ['rev-parse', 'HEAD'])).toHaveLength(64);
    await expectClean(t);
    const { objects, oid, other } = await twoBodies(t.wt);
    putLoose(objects, oid, 'tree', other);
    await follow(t.wt);
    await expectRefused(t, 'không khớp mã băm');
  });

  it('đường dẫn Unicode, mode 100755, symlink, `d-e` cạnh thư mục `d`', async () => {
    const repo = path.join(tmp('clean object mode '), 'repo');
    await initRepo(git, repo, { 'thư mục/tệp có dấu.ts': 'x\n', 'chạy.sh': '#!/bin/sh\n', d: 'd\n', 'd-e': 'e\n', 'd.f/g': 'g\n', 'd0': '0\n' });
    await git.run(repo, ['rm', '-q', '--cached', 'd']);
    fs.rmSync(path.join(repo, 'd'));
    write(repo, { 'd/x': 'x\n' });
    await git.run(repo, ['add', 'd']);
    await git.run(repo, ['update-index', '--chmod=+x', 'chạy.sh']);
    await git.run(repo, ['update-index', '--add', '--cacheinfo', `120000,${await git.out(repo, ['rev-parse', 'HEAD:d0'])},liên kết`]);
    await git.run(repo, ['commit', '-q', '-m', 'mode']);
    const t = await worktree(repo);
    expect(await git.out(t.wt, ['ls-tree', '-r', 'HEAD'])).toMatch(/^100755[\s\S]*^120000/m);
    await expectClean(t);
  });

  // Windows và macOS không cho tạo tên file có byte không phải UTF-8.
  it.runIf(process.platform === 'linux')('đường dẫn không phải UTF-8; hai tên chỉ khác byte đó', async () => {
    const t = await fromTree((repo, blob) => mkTree(repo, []) && raw(repo, ['mktree', '-z'], Buffer.from(['\xe9', '\xe8'].map((c) => `100644 blob ${blob}\tcaf${c}\0`).join(''), 'latin1')).toString().trim());
    expect(fs.readdirSync(t.wt).filter((n) => n.startsWith('caf'))).toHaveLength(2);
    await expectClean(t);
  });

  it('cây gốc rỗng; thư mục rỗng trong cây', async () => {
    await expectClean(await fromTree((repo) => mkTree(repo, [])));
    await expectClean(await fromTree((repo, blob) => mkTree(repo, [['100644', 'a.ts', blob], ['40000', 'rỗng', mkTree(repo, [])], ['100644', 'z.ts', blob]])));
  });

  it('tree cũ ghi mode không chuẩn (`040000`, `100664`) → sạch; nội dung sai mã băm → vẫn từ chối', async () => {
    let inner = '';
    let sub: [string, string, string][] = [];
    const t = await fromTree((repo, blob) => {
      sub = [['100664', 'x.ts', blob], ['040000', 'z', mkTree(repo, [['100644', 'y.ts', blob]])]];
      inner = mkTree(repo, sub);
      return mkTree(repo, [['100644', 'a.ts', blob], ['040000', 't', inner]]);
    });
    await expectClean(t);
    const objects = await store(t.wt);
    const other = raw(t.wt, ['hash-object', '-w', '--stdin'], Buffer.from(OTHER)).toString().trim();
    putLoose(objects, inner, 'tree', raw(t.wt, ['cat-file', 'tree', mkTree(t.wt, [['100664', 'x.ts', other], ...sub.slice(1)])]));
    await follow(t.wt);
    expect(await diffFromHead(git, t.wt)).toEqual([]);
    await expectRefused(t, 'không khớp mã băm');
  });

  it.each([[false], [true]])('worktree sparse (index dạng thưa: %s) → sạch; tree ngoài cone sai mã băm → từ chối', async (thin) => {
    const repo = path.join(tmp('clean object sparse '), 'repo');
    const startSha = await initRepo(git, repo, { ...FILES, 'trong/z.ts': 'z\n' });
    const wt = path.join(path.dirname(repo), 'wt');
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-obj', startSha, sparse: ['trong'] });
    if (thin) {
      await git.run(wt, ['sparse-checkout', 'reapply', '--cone', '--sparse-index']);
      expect(await git.out(wt, ['ls-files', '--stage', '--sparse'])).toMatch(/^040000 /m);
    }
    const t = { wt, gitDir, sub: '' };
    await expectClean(t, ['trong']);
    const { objects, oid, other } = await twoBodies(wt);
    putLoose(objects, oid, 'tree', other);
    await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse: ['trong'] })).rejects.toThrow('không khớp mã băm');
  });
});

it('INV-07: index.sparse=true, worktree sparse: `status` và `clean` không đọc lại tree ngoài cone → file lạ vẫn bị xoá', { timeout: 60_000 }, async () => {
  const repo = path.join(tmp('clean object thưa '), 'repo');
  const startSha = await initRepo(git, repo, { ...FILES, 'trong/z.ts': 'z\n' });
  const wt = path.join(path.dirname(repo), 'wt');
  const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-thin', startSha, sparse: ['trong'] });
  await git.run(wt, ['config', 'index.sparse', 'true']);
  const { objects, oid, real, other } = await twoBodies(wt);
  const more = Buffer.concat([real, Buffer.from('100644 zz.ts\0'), other.subarray(-20)]);
  for (const cmd of ['clean', 'status']) {
    write(wt, { 't/zz.ts': 'lạ\n', 'trong/z.ts': 'z\n' });
    const g = swapping(wt, cmd, (on) => putLoose(objects, oid, 'tree', on ? more : real));
    await cleanTree(g, { worktree: wt, gitDir, keepDirs: [], sparse: ['trong'] });
    expect(fs.existsSync(path.join(wt, 't', 'zz.ts')), cmd).toBe(false);
    expect(await git.out(wt, ['ls-files', '--sparse', '--stage']), cmd).not.toMatch(/^040000 /m);
  }
});

describe('cleanTree: file mang cờ skip-worktree không xem được trên đĩa (02 §6.4)', { timeout: 60_000 }, () => {
  async function sparseTree(): Promise<{ wt: string; req: Parameters<typeof cleanTree>[1] }> {
    const repo = path.join(tmp('clean object cờ '), 'repo');
    const startSha = await initRepo(git, repo, { ...FILES, 'trong/z.ts': 'z\n' });
    const wt = path.join(path.dirname(repo), 'wt');
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-flag', startSha, sparse: ['trong'] });
    return { wt, req: { worktree: wt, gitDir, keepDirs: [], sparse: ['trong'] } };
  }

  it('thư mục ngoài cone bị thay bằng file → file bên trong coi như vắng mặt, file lạ bị xoá', async () => {
    const { wt, req } = await sparseTree();
    write(wt, { t: 'nay là file\n' });
    await cleanTree(git, req);
    expect(fs.existsSync(path.join(wt, 't'))).toBe(false);
  });

  it('INV-07: thư mục ngoài cone không có quyền đọc → từ chối bằng dirty_tree', async (ctx) => {
    const { wt, req } = await sparseTree();
    const dir = path.join(wt, 't');
    write(wt, { 't/x.ts': OTHER });
    fs.chmodSync(dir, 0);
    try {
      let denied = false;
      try {
        fs.lstatSync(path.join(dir, 'x.ts'));
      } catch {
        denied = true;
      }
      // Windows và root bỏ qua quyền thư mục: không dựng được ca này.
      if (!denied) return ctx.skip();
      const err = await cleanTree(git, req).catch((e: unknown) => e);
      expect(err).toMatchObject({ reason: 'dirty_tree' });
      expect((err as Error).message).toContain('skip-worktree');
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});
