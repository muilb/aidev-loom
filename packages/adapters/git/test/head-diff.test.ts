// T-08-14: so cây với HEAD chia cho nhiều process git; kết quả phải bằng cách một process (`read-tree` + `status`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GitClient } from '../src/index.ts';
import { cleanTree, worktreeGitDir } from '../src/index.ts';
import { type HeadDiffOptions, diffFromHead, hashWorkers, headTree, skipLists, splittablePaths } from '../src/head-diff.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const { git, ws } = makeKit();
const FILES = 3200;
const rel = (i: number): string => `gói ${i % 7}/f${i}.txt`;

/** Cách cũ, một process: chuẩn đối chiếu. */
async function oracle(dir: string): Promise<string[]> {
  const env = { GIT_INDEX_FILE: path.join(tmp('oracle '), 'index') };
  await git.run(dir, ['read-tree', 'HEAD'], { env });
  const { stdout } = await git.run(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'], { env });
  return sorted(stdout.split('\0').filter((r) => r.length > 3));
}
const sorted = (lines: string[]): string[] => [...lines].sort((a, b) => (a.slice(3) < b.slice(3) ? -1 : 1));
const diff = async (dir: string, g: GitClient = git, o: HeadDiffOptions = {}): Promise<string[]> =>
  sorted(await diffFromHead(g, dir, { tree: (await headTree(git, dir)).out, ...o }));

type Run = GitClient['run'];
/** Client đếm lệnh `status` theo index: phần (`index-<k>`) và cả cây (`index`). */
function counting(before?: (...a: Parameters<Run>) => void): { g: GitClient; parts: () => number; whole: () => number } {
  const seen: string[] = [];
  const run: Run = async (cwd, args, o) => {
    before?.(cwd, args, o);
    if (args.includes('status')) seen.push(path.basename(o?.env?.['GIT_INDEX_FILE'] ?? ''));
    return git.run(cwd, args, o);
  };
  return { g: { ...git, run }, parts: () => seen.filter((n) => n.startsWith('index-')).length, whole: () => seen.filter((n) => n === 'index').length };
}
const many = os.availableParallelism() > 1;

/** Sửa file giữ nguyên kích thước và mtime (index thật không thấy khi `core.trustctime=false`). */
function stealth(file: string): void {
  const st = fs.statSync(file);
  fs.writeFileSync(file, 'X'.repeat(st.size));
  fs.utimesSync(file, st.atime, st.mtime);
}
const leftovers = (): string[] => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('aidev-clean-index-'));

let root: string;
let repo: string;
beforeAll(async () => {
  root = tmp('head diff ');
  repo = path.join(root, 'repo');
  await initRepo(git, repo, {
    ...Object.fromEntries(Array.from({ length: FILES }, (_, i) => [rel(i), `nội dung ${i}\n`])),
    'crlf.auto': 'một\r\nhai\r\n',
  });
  // CRLF đã nằm trong blob rồi mới bật text=auto: git chỉ giữ nguyên CRLF khi thấy blob đó trong index đang dùng.
  write(repo, { '.gitattributes': '*.auto text=auto\n*.hoa filter=hoa\n' });
  await git.run(repo, ['config', 'filter.hoa.clean', 'tr a-z A-Z']);
  write(repo, { 'a.hoa': 'chu thuong\n' });
  await git.run(repo, ['add', '.gitattributes', 'a.hoa']);
  await git.run(repo, ['commit', '-q', '-m', 'thuộc tính']);
}, 120_000);

async function worktree(name: string): Promise<{ wt: string; gitDir: string }> {
  const wt = path.join(root, name);
  await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
  return { wt, gitDir: await worktreeGitDir(git, repo, wt) };
}

describe('chia cây (T-08-14)', () => {
  const rec = (p: string): string => `100644 blob ${'a'.repeat(40)}\t${p}`;

  it('INV-07: mỗi đường dẫn được đúng một phần kiểm (thiếu trong đúng một danh sách bỏ qua)', () => {
    const paths = Array.from({ length: 1000 }, (_, i) => rel(i));
    for (const parts of [2, 3, 8]) {
      const lists = skipLists(paths, parts).map((l) => new Set(l));
      expect(lists).toHaveLength(parts);
      for (const p of paths) expect(lists.filter((l) => !l.has(p)), p).toHaveLength(1);
      for (const l of lists) expect(l.size).toBeLessThan(paths.length);
    }
  });

  it('INV-07: đường dẫn trùng chỉ tính một lần; đường dẫn git có thể hiểu khác, bản ghi cụt → không chia (mọi phần đều kiểm)', () => {
    const odd = ['a\\b.ts', 'caf\uFFFD', './a.ts', 'a/../b.ts', 'a//b.ts', 'a/.', ''];
    const tree = [...['a.ts', 'a.ts', '.x/..y.ts', 'có\ttab.ts'], ...odd].map((p) => `${rec(p)}\0`).join('');
    expect(splittablePaths(`ckages/cụt.ts\0${tree}`)).toEqual(['a.ts', '.x/..y.ts', 'có\ttab.ts']);
  });

  it('số process: ít file → 1; không quá số CPU, không quá 8', () => {
    expect([hashWorkers(0, 16), hashWorkers(1999, 16), hashWorkers(2000, 16), hashWorkers(50_000, 4), hashWorkers(50_000, 64)]).toEqual([1, 1, 2, 4, 8]);
  });
});

describe('diffFromHead (02 §6.4, F08 R1)', { timeout: 60_000 }, () => {
  it('INV-07: cây không đổi → rỗng (gồm file qua filter và blob CRLF với text=auto)', async () => {
    const { wt } = await worktree('không đổi');
    expect(await oracle(wt)).toEqual([]);
    const c = counting();
    expect(await diff(wt, c.g)).toEqual([]);
    // Cây sạch: chỉ chạy theo phần, không so lại cả cây.
    if (many) expect([c.parts() > 1, c.whole()]).toEqual([true, 0]);
  });

  it('INV-07: file sửa giữ kích thước + mtime, xoá, thay bằng thư mục, thư mục cha thành junction, qua filter → bằng cách một process', async () => {
    const { wt } = await worktree('nhiều kiểu sửa');
    const same = [0, 700, 1500, 2300, FILES - 1].map((i) => rel(i));
    for (const p of same) stealth(path.join(wt, p));
    fs.rmSync(path.join(wt, rel(100)));
    fs.rmSync(path.join(wt, rel(101)));
    fs.mkdirSync(path.join(wt, rel(101)));
    write(wt, { 'a.hoa': 'chu khac !\n', 'crlf.auto': 'một\r\nba\r\n' });
    // Cả thư mục chuyển ra ngoài rồi trỏ junction về: nội dung đọc qua link vẫn đúng nhưng cây không còn là HEAD.
    const moved = path.join(tmp('head diff ngoài '), 'g6');
    fs.renameSync(path.join(wt, 'gói 6'), moved);
    fs.symlinkSync(moved, path.join(wt, 'gói 6'), 'junction');
    const got = await diff(wt);
    expect(got).toEqual(await oracle(wt));
    for (const p of [...same, rel(100), rel(101), 'a.hoa', 'crlf.auto', rel(6)]) expect(got.map((l) => l.slice(3)), p).toContain(p);
  });

  it('INV-07: file qua filter đổi trên đĩa nhưng ra cùng blob → vẫn sạch, như cách một process', async () => {
    const { wt } = await worktree('filter');
    write(wt, { 'a.hoa': 'CHU thuong\n' });
    expect(await oracle(wt)).toEqual([]);
    expect(await diff(wt)).toEqual([]);
  });

  it.each([['core.ignoreStat'], ['core.splitIndex']])('INV-07: agent đặt %s=true rồi sửa file giữ kích thước + mtime → dirty_tree', async (key) => {
    const { wt, gitDir } = await worktree(`cấu hình ${key}`);
    const full = path.join(wt, rel(1234));
    const old = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(full, old, old);
    // ctime không đặt lại được trên Linux; trên Windows git không thấy ghi đè qua ctime.
    await git.run(repo, ['config', 'core.trustctime', 'false']);
    await git.run(wt, ['update-index', '-q', '--refresh']);
    await git.run(repo, ['config', key, 'true']);
    try {
      const size = fs.statSync(full).size;
      fs.writeFileSync(full, 'X'.repeat(size));
      fs.utimesSync(full, old, old);
      write(wt, { 'x.tmp': 'x' });
      expect(await diff(wt)).toEqual([` M ${rel(1234)}`]);
      // Index tạm không ghi phần chung vào gitdir (kiểm trước `cleanTree`: `status` trên index thật thì có thể ghi).
      expect(fs.readdirSync(gitDir).filter((n) => n.startsWith('sharedindex.'))).toEqual([]);
      await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [] })).rejects.toMatchObject({ reason: 'dirty_tree' });
      expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
    } finally {
      await git.run(repo, ['config', '--unset', key]);
      await git.run(repo, ['config', '--unset', 'core.trustctime']);
    }
  });

  it('INV-07: danh sách chia thiếu file, có bản ghi trùng hay cụt → vẫn bắt được file sửa', async () => {
    const { wt } = await worktree('danh sách hỏng');
    const file = rel(9);
    stealth(path.join(wt, file));
    const recs = (await headTree(git, wt)).out.split('\0');
    const own = recs.find((r) => r.endsWith(`\t${file}`)) ?? '';
    const rest = recs.filter((r) => r !== own);
    for (const [name, list] of Object.entries({ thiếu: rest, trùng: [own, ...rest, own], cụt: [own.slice(60), ...rest] })) {
      expect(await diff(wt, git, { tree: list.join('\0') }), name).toEqual([` M ${file}`]);
    }
  });

  it('INV-07: ls-tree bị cắt mất phần đầu (output quá trần) → không dùng để chia; file sửa → dirty_tree, cây sạch → làm sạch được', async () => {
    const { wt, gitDir } = await worktree('ls-tree bị cắt');
    let cut = 0;
    const truncating: GitClient = {
      ...git,
      run: async (cwd, args, o) => {
        const res = await git.run(cwd, args, o);
        if (!args.includes('ls-tree')) return res;
        cut++;
        return { ...res, stdout: res.stdout.slice(res.stdout.length >> 1), truncated: true };
      },
    };
    expect(await headTree(truncating, wt)).toMatchObject({ complete: false });
    write(wt, { 'x.tmp': 'x' });
    await cleanTree(truncating, { worktree: wt, gitDir, keepDirs: [] });
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
    write(wt, { '.gitattributes': 'agent sửa' });
    await expect(cleanTree(truncating, { worktree: wt, gitDir, keepDirs: [] })).rejects.toMatchObject({ reason: 'dirty_tree' });
    expect(cut).toBeGreaterThan(2);
  });

  it('danh sách thay đổi bị cắt mà phần còn lại đều được bỏ qua → không coi là sạch', async () => {
    const { wt } = await worktree('status bị cắt');
    fs.rmSync(path.join(wt, rel(3)));
    const truncating: GitClient = { ...git, run: async (cwd, args, o) => ({ ...(await git.run(cwd, args, o)), ...(args.includes('status') ? { truncated: true } : {}) }) };
    expect(await diff(wt, truncating, { ignore: () => true })).toHaveLength(1);
  });

  it('INV-07: đường dẫn git từ chối (`git~1`, agent commit khi tắt core.protectNTFS) → lỗi, không bỏ sót file', async () => {
    const { wt, gitDir } = await worktree('protectNTFS');
    const p = 'src/git~1/run.js';
    try {
      await git.run(repo, ['config', 'core.protectNTFS', 'false']);
      await git.run(repo, ['config', 'core.trustctime', 'false']);
      write(wt, { [p]: 'tốt' });
      await git.run(wt, ['add', '-A']);
      await git.run(wt, ['commit', '-q', '-m', 'agent']);
      stealth(path.join(wt, p));
      await git.run(repo, ['config', 'core.protectNTFS', 'true']);
      expect((await headTree(git, wt)).out).toContain(p);
      await expect(diff(wt)).rejects.toThrow('invalid path');
      await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [] })).rejects.toThrow();
    } finally {
      await git.run(repo, ['config', '--unset', 'core.protectNTFS']);
      await git.run(repo, ['config', '--unset', 'core.trustctime']);
    }
  });

  it('một phần lỗi → chờ các phần khác xong rồi so lại cả cây bằng một process; dọn thư mục tạm', async () => {
    const { wt } = await worktree('lỗi một phần');
    const before = leftovers();
    let running = 0;
    const seenAtWhole: number[] = [];
    const flaky: GitClient = {
      ...git,
      run: async (cwd, args, o) => {
        const index = path.basename(o?.env?.['GIT_INDEX_FILE'] ?? '');
        if (args.includes('update-index') && index === 'index-0') {
          // Lỗi lúc phần khác đang chạy: nếu không chờ thì lần so cả cây bắt đầu quá sớm.
          while (running === 0) await new Promise((r) => setTimeout(r, 1));
          throw new Error('hỏng phần 0');
        }
        if (args.includes('status') && index === 'index') seenAtWhole.push(running);
        running++;
        try {
          return await git.run(cwd, args, o);
        } finally {
          running--;
        }
      },
    };
    expect(await diff(wt, flaky)).toEqual([]);
    stealth(path.join(wt, rel(0)));
    expect(await diff(wt, flaky)).toEqual([` M ${rel(0)}`]);
    expect(seenAtWhole).toEqual([0, 0]);
    expect(leftovers().filter((n) => !before.includes(n))).toEqual([]);
  });

  it('huỷ giữa chừng → ném lỗi, không coi là sạch', async () => {
    const { wt } = await worktree('huỷ');
    const ac = new AbortController();
    const c = counting((_cwd, args) => {
      if (args.includes('update-index')) ac.abort();
    });
    await expect(diff(wt, c.g, { signal: ac.signal })).rejects.toThrow();
  });

  it('filter đọc file khác từ index (`git show :…`) → cây sạch vẫn sạch, không phải so lại', async () => {
    const r = path.join(tmp('head diff filter index '), 'repo');
    await initRepo(git, r, { 'khoá.txt': 'K1\n', '.gitattributes': '*.enc filter=enc\n', ...Object.fromEntries(Array.from({ length: 2300 }, (_, i) => [`d/f${i}.txt`, `v${i}\n`])) });
    await git.run(r, ['config', 'filter.enc.clean', 'k=$(git show :khoá.txt) || exit 1; sed "s/^/$k:/"']);
    write(r, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`e/${i}.enc`, `p${i}\n`])));
    await git.run(r, ['add', '-A']);
    await git.run(r, ['commit', '-q', '-m', 'enc']);
    const c = counting();
    expect(await diff(r, c.g)).toEqual([]);
    if (many) expect(c.whole()).toBe(0);
    stealth(path.join(r, 'e/3.enc'));
    expect(await diff(r)).toEqual([' M e/3.enc']);
  });

  it('filter không chạy song song được (khoá độc quyền) → so lại một process, cây sạch vẫn sạch', async () => {
    const r = path.join(tmp('head diff filter khoá '), 'repo');
    // File `.enc` ở hai chỗ xa nhau để có thể rơi vào hai phần chạy cùng lúc.
    const enc = (d: string): Record<string, string> => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${d}/${i}.enc`, `v${i}\n`]));
    await initRepo(git, r, { ...Object.fromEntries(Array.from({ length: 2300 }, (_, i) => [`d/f${1000 + i}.txt`, `v${i}\n`])), '.gitattributes': '*.enc filter=enc\n' });
    const lock = path.join(r, '.git', 'khoá').replace(/\\/g, '/');
    await git.run(r, ['config', 'filter.enc.clean', `mkdir "${lock}" || exit 1; sleep 0.05; tr a-z A-Z; rmdir "${lock}"`]);
    write(r, { ...enc('a'), ...enc('d/f1063') });
    await git.run(r, ['add', '-A']);
    await git.run(r, ['commit', '-q', '-m', 'enc']);
    expect(await diff(r)).toEqual([]);
  });

  it('worktree sparse: tạo lại đúng nội dung file ngoài cone khi .gitattributes của nó không có trên đĩa → sạch', async () => {
    const r = path.join(tmp('head diff sparse '), 'repo');
    await initRepo(git, r, { 'trong/x.ts': 'x', 'ngoài/.gitattributes': '*.txt text\n', 'ngoài/y.txt': 'một\nhai\n' });
    const wt = path.join(path.dirname(r), 'wt');
    const { gitDir } = await ws.addWorktree({ repo: r, path: wt, branch: 'aidev/s6/sparse-attr', startSha: await git.out(r, ['rev-parse', 'HEAD']), sparse: ['trong'] });
    // CRLF trên đĩa, LF trong blob: chỉ bằng nhau nếu git đọc được `text` từ .gitattributes trong index tạm.
    write(wt, { 'ngoài/y.txt': 'một\r\nhai\r\n', 'x.tmp': 'x' });
    expect(await diff(wt)).toEqual([' D ngoài/.gitattributes']);
    await git.run(wt, ['update-index', '--no-skip-worktree', 'ngoài/y.txt']);
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse: ['trong'] });
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
  });

  it('INV-07: worktree sparse, agent tạo lại file ngoài cone, gỡ cờ rồi sửa giữ kích thước + mtime → dirty_tree', async () => {
    const r = path.join(tmp('head diff ngoài cone '), 'repo');
    await initRepo(git, r, { 'trong/x.ts': 'x', 'ngoài/y.ts': 'yyyy' });
    await git.run(r, ['config', 'core.trustctime', 'false']);
    const wt = path.join(path.dirname(r), 'wt');
    const { gitDir } = await ws.addWorktree({ repo: r, path: wt, branch: 'aidev/s6/sparse-stat', startSha: await git.out(r, ['rev-parse', 'HEAD']), sparse: ['trong'] });
    const old = new Date('2020-01-01T00:00:00Z');
    const file = path.join(wt, 'ngoài', 'y.ts');
    write(wt, { 'ngoài/y.ts': 'yyyy' });
    fs.utimesSync(file, old, old);
    await git.run(wt, ['update-index', '--no-skip-worktree', 'ngoài/y.ts']);
    await git.run(wt, ['update-index', '-q', '--refresh']);
    fs.writeFileSync(file, 'XXXX');
    fs.utimesSync(file, old, old);
    // Index thật không thấy gì (không cờ, stat khớp): chỉ bước so trên index tạm bắt được.
    expect(await git.out(wt, ['status', '--porcelain', '--untracked-files=no'])).toBe('');
    await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse: ['trong'] })).rejects.toThrow('ngoài/y.ts');
  });

  it('INV-07: worktree sparse nhiều phần: cây sạch chỉ so theo phần; sửa trong cone hay tạo file khác ngoài cone → dirty_tree', async () => {
    const wt = path.join(root, 'sparse lớn');
    const sparse = ['gói 1'];
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-lon', startSha: await git.out(repo, ['rev-parse', 'HEAD']), sparse });
    const c = counting();
    await cleanTree(c.g, { worktree: wt, gitDir, keepDirs: [], sparse });
    if (many) expect([c.parts() > 1, c.whole()]).toEqual([true, 0]);
    await git.run(wt, ['update-index', '--skip-worktree', rel(8)]);
    fs.rmSync(path.join(wt, rel(8)));
    await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse })).rejects.toThrow(rel(8));
    write(wt, { [rel(8)]: 'nội dung 8\n' });
    write(wt, { [rel(2)]: 'agent' });
    // Bước `status` trên index thật bắt trước (đường dẫn được git bọc nháy).
    await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [], sparse })).rejects.toThrow('/f2.txt');
    expect(await diff(wt, git, { ignore: (l) => l.startsWith(' D ') })).toEqual([` M ${rel(2)}`]);
  });

  // Windows và macOS không cho tạo tên file có byte không phải UTF-8.
  it.runIf(process.platform === 'linux')('đường dẫn không phải UTF-8 → vẫn so đúng', async () => {
    const r = path.join(tmp('head diff latin1 '), 'repo');
    await initRepo(git, r);
    const file = Buffer.concat([Buffer.from(`${r}/`), Buffer.from([0x63, 0x61, 0x66, 0xe9])]);
    fs.writeFileSync(file, 'a\n');
    await git.run(r, ['add', '-A']);
    await git.run(r, ['commit', '-q', '-m', 'latin1']);
    expect(await diff(r)).toEqual([]);
    fs.writeFileSync(file, 'b\n');
    expect(await diff(r)).toHaveLength(1);
  });

  it('HEAD chưa có commit → lỗi git, không coi là sạch', async () => {
    const r = tmp('head diff rỗng ');
    await git.run(r, ['init', '-q', '-b', 'main']);
    await expect(diff(r)).rejects.toThrow();
  });
});
