// T-08-14: so cây với HEAD chia cho nhiều process git; kết quả phải bằng cách một process (`read-tree` + `status`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GitClient } from '../src/index.ts';
import { cleanTree, worktreeGitDir } from '../src/index.ts';
import { diffFromHead, hashWorkers, headTree, splitTree } from '../src/head-diff.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const { git, ws } = makeKit();
const FILES = 3200;
const rel = (i: number): string => `gói ${i % 7}/f${i}.txt`;

/** Cách cũ, một process: chuẩn đối chiếu. */
async function oracle(dir: string): Promise<string[]> {
  const env = { GIT_INDEX_FILE: path.join(tmp('oracle '), 'index') };
  await git.run(dir, ['read-tree', 'HEAD'], { env });
  const { stdout } = await git.run(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'], { env });
  return stdout.split('\0').filter((r) => r.length > 3).sort((a, b) => (a.slice(3) < b.slice(3) ? -1 : 1));
}
const diff = async (dir: string, g: GitClient = git): Promise<string[]> => diffFromHead(g, dir, await headTree(git, dir));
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

  it('INV-07: mọi bản ghi nằm trong đúng một phần; .gitattributes nằm trong mọi phần', () => {
    const files = Array.from({ length: 1000 }, (_, i) => rec(rel(i)));
    const attrs = [rec('.gitattributes'), rec('a/b/.gitattributes')];
    for (const parts of [1, 3, 8]) {
      const split = splitTree([...files, ...attrs].map((r) => `${r}\0`).join(''), parts).map((p) => p.split('\0').slice(0, -1));
      expect(split).toHaveLength(parts);
      expect(split.flatMap((p) => p.filter((r) => !attrs.includes(r))).sort()).toEqual([...files].sort());
      for (const p of split) {
        expect(p).toEqual(expect.arrayContaining(attrs));
        expect(p.length).toBeGreaterThan(attrs.length);
      }
    }
  });

  it('số process: ít file → 1; không quá số CPU, không quá 8', () => {
    expect([hashWorkers(0, 16), hashWorkers(1999, 16), hashWorkers(2000, 16), hashWorkers(50_000, 4), hashWorkers(50_000, 64)]).toEqual([1, 1, 2, 4, 8]);
  });
});

describe('diffFromHead (02 §6.4, F08 R1)', { timeout: 60_000 }, () => {
  it('INV-07: cây không đổi → rỗng (gồm file qua filter và blob CRLF với text=auto)', async () => {
    const { wt } = await worktree('không đổi');
    expect(await oracle(wt)).toEqual([]);
    expect(await diff(wt)).toEqual([]);
  });

  it('INV-07: file sửa giữ kích thước + mtime, xoá, thay bằng thư mục, thư mục cha thành junction, qua filter → bằng cách một process', async () => {
    const { wt } = await worktree('nhiều kiểu sửa');
    const same = [0, 700, 1500, 2300, FILES - 1].map((i) => rel(i));
    for (const p of same) {
      const full = path.join(wt, p);
      const st = fs.statSync(full);
      fs.writeFileSync(full, 'X'.repeat(st.size));
      fs.utimesSync(full, st.atime, st.mtime);
    }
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

  it('INV-07: git báo khác mà không liệt kê được file → vẫn coi là khác', async () => {
    const { wt } = await worktree('không liệt kê');
    fs.rmSync(path.join(wt, rel(5)));
    const mute: GitClient = { ...git, run: async (cwd, args, o) => (args.includes('diff-files') ? { ...(await git.run(cwd, args, o)), stdout: '' } : git.run(cwd, args, o)) };
    expect(await diff(wt, mute)).toHaveLength(1);
  });

  it('một process lỗi → ném lỗi (không coi là sạch), chờ các process khác xong, dọn thư mục tạm', async () => {
    const { wt } = await worktree('lỗi một phần');
    const before = leftovers();
    let running = 0;
    const flaky: GitClient = {
      ...git,
      run: async (cwd, args, o) => {
        if (args.includes('--index-info') && o?.env?.['GIT_INDEX_FILE']?.endsWith('index-0')) throw new Error('hỏng phần 0');
        running++;
        try {
          return await git.run(cwd, args, o);
        } finally {
          running--;
        }
      },
    };
    await expect(diff(wt, flaky)).rejects.toThrow('hỏng phần 0');
    expect(running).toBe(0);
    expect(leftovers().filter((n) => !before.includes(n))).toEqual([]);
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
