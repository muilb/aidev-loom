// cleanTree: HEAD của từng cây phải là commit có thật, submodule ở đúng commit repo cha ghim, file không đọc được không
// coi là sạch (02 §6.4, INV-07).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type GitClient, cleanTree, worktreeGitDir } from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();

const library = once(async () => {
  const lib = path.join(tmp('clean head lib '), 'thư viện');
  await initRepo(git, lib, { 'lib.ts': 'tốt\n' });
  return lib;
});
const WT = 'worktree phiên';
const template = once(async () => {
  const root = tmp('clean head ');
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, { 'a.ts': 'a\n', 'thư mục/b c.ts': 'b\n' });
  await git.run(repo, ['submodule', 'add', '-q', await library(''), 'sm']);
  await git.run(repo, ['commit', '-q', '-m', 'submodule']);
  await git.run(repo, ['worktree', 'add', '-q', '--detach', path.join(root, WT), 'HEAD']);
  await git.run(path.join(root, WT), ['submodule', 'update', '--init', '-q']);
  return root;
});

/** Bản chép riêng của repo có submodule `sm`, worktree liên kết đã khởi tạo submodule. */
async function setup(): Promise<{ repo: string; wt: string; gitDir: string; sub: string; subGit: string }> {
  const root = copyTemplate(await template(''));
  const [repo, wt] = [path.join(root, 'repo'), path.join(root, WT)];
  const sub = path.join(wt, 'sm');
  await refresh(git, wt, sub);
  return { repo, wt, gitDir: await worktreeGitDir(git, repo, wt), sub, subGit: gitDirOf(sub) };
}

/** Commit nội dung khác trong `dir`; trả sha. */
async function commitOther(dir: string, file: string): Promise<string> {
  write(dir, { [file]: 'khác\n' });
  await git.run(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-a', '-m', 'khác']);
  return git.out(dir, ['rev-parse', 'HEAD']);
}

async function expectRefused(wt: string, gitDir: string, message: string): Promise<void> {
  write(wt, { 'x.tmp': 'x' });
  const err = await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] }).catch((e: unknown) => e);
  expect(err).toMatchObject({ reason: 'dirty_tree' });
  expect((err as Error).message).toContain(message);
  expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
}

describe('cleanTree: HEAD thật của từng cây (02 §6.4)', { timeout: 60_000 }, () => {
  it.each([[null], ['refs/tags/HEAD'], ['refs/heads/HEAD']])('INV-07: HEAD của submodule không trỏ tới commit nào (ref trùng tên: %s) → từ chối, cả khi làm sạch lẫn commit', async (ref) => {
    const { wt, gitDir, sub, subGit } = await setup();
    const sha = await commitOther(sub, 'lib.ts');
    if (ref !== null) await git.run(sub, ['update-ref', ref, sha]);
    fs.writeFileSync(path.join(subGit, 'HEAD'), 'ref: refs/heads/không-có\n');
    await expectRefused(wt, gitDir, 'HEAD của submodule');
    write(wt, { 'a.ts': 'sửa\n' });
    await expect(ws.commitAll({ worktree: wt, message: 'x', gitDir })).rejects.toMatchObject({ reason: 'dirty_tree' });
  });

  it('T-08-22: các lệnh đọc chạy cùng lúc; một lệnh lỗi thì chờ các lệnh kia xong rồi mới báo, HEAD hỏng vẫn báo trước', async () => {
    const { wt, gitDir } = await setup();
    let running = 0;
    let most = 0;
    const slow: GitClient = {
      ...git,
      run: async (dir, args, opts) => {
        most = Math.max(most, ++running);
        try {
          // Lệnh đọc index lỗi ngay, trong khi các lệnh khác còn chạy.
          if (args.includes('ls-files') && args.includes('--stage')) throw new Error('index hỏng');
          return await git.run(dir, args, opts);
        } finally {
          running--;
        }
      },
    };
    const clean = (): Promise<unknown> => cleanTree(slow, { worktree: wt, gitDir, keepDirs: [] }).then(() => 'sạch', (e: unknown) => [(e as Error).message, running]);
    write(wt, { 'x.tmp': 'x' });
    expect(await clean()).toEqual(['index hỏng', 0]);
    expect(most).toBeGreaterThanOrEqual(3);
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/không-có\n');
    expect(await clean()).toEqual([expect.stringContaining('HEAD của worktree không trỏ tới commit nào'), 0]);
    expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
  });

  it('INV-07: submodule ở commit khác commit repo cha ghim, config bảo git bỏ qua submodule → từ chối', async () => {
    const { repo, wt, gitDir, sub } = await setup();
    await commitOther(sub, 'lib.ts');
    await git.run(repo, ['config', 'submodule.sm.ignore', 'all']);
    await expectRefused(wt, gitDir, 'không ở commit mà repo cha ghim');
    // Commit thì được: gitlink mới là thay đổi bình thường của session.
    expect((await ws.commitAll({ worktree: wt, message: 'nâng submodule', gitDir })).sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('INV-07: HEAD của gốc không trỏ tới commit nào, có ref trùng tên → từ chối', async () => {
    const { wt, gitDir } = await setup();
    await git.run(wt, ['update-ref', 'refs/tags/HEAD', await commitOther(wt, 'a.ts')]);
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/không-có\n');
    await expectRefused(wt, gitDir, 'HEAD của worktree');
  });

  it('INV-07: HEAD của gốc là object tree, không phải commit → từ chối', async () => {
    const { wt, gitDir } = await setup();
    write(wt, { 'a.ts': 'khác\n' });
    await git.run(wt, ['add', 'a.ts']);
    fs.writeFileSync(path.join(gitDir, 'HEAD'), `${await git.out(wt, ['write-tree'])}\n`);
    await expectRefused(wt, gitDir, 'HEAD của worktree');
  });

  it('đối chứng: submodule ở đúng commit, HEAD là branch hay detached, có thêm ref tên HEAD → làm sạch bình thường', async () => {
    const { wt, gitDir, sub } = await setup();
    await git.run(sub, ['update-ref', 'refs/tags/HEAD', 'HEAD']);
    for (const branch of [false, true]) {
      if (branch) {
        await git.run(sub, ['update-ref', 'refs/heads/nhánh', 'HEAD']);
        await git.run(sub, ['symbolic-ref', 'HEAD', 'refs/heads/nhánh']);
      }
      write(sub, { 'x.tmp': 'x' });
      await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
      expect(fs.existsSync(path.join(sub, 'x.tmp')), String(branch)).toBe(false);
    }
  });
});

describe('cleanTree: không cây con nào bị bỏ sót (02 §6.4)', { timeout: 60_000 }, () => {
  it.each([['xoá'], ['link treo']])('INV-07: submodule mất .git (%s) mà thư mục còn file → từ chối; chưa khởi tạo (thư mục rỗng) → làm sạch được', async (how) => {
    const { wt, gitDir, sub } = await setup();
    fs.rmSync(path.join(sub, '.git'));
    if (how === 'link treo') fs.symlinkSync(path.join(wt, 'không-có'), path.join(sub, '.git'), 'junction');
    write(sub, { 'lib.ts': 'khác\n', 'mới.ts': 'x\n' });
    await expectRefused(wt, gitDir, 'sm');
    fs.rmSync(sub, { recursive: true });
    fs.mkdirSync(sub);
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
  });

  it('thay submodule bằng file, hay thay thư mục cha bằng file → commit được như thay đổi thường, rồi làm sạch được', async () => {
    const { repo, wt, gitDir, sub } = await setup();
    await git.run(wt, ['mv', 'sm', 'thư mục/sm']);
    await git.run(wt, ['commit', '-q', '-m', 'chuyển sm']);
    const other = path.join(path.dirname(repo), 'wt 2');
    await git.run(repo, ['worktree', 'add', '-q', '--detach', other, 'HEAD']);
    fs.rmSync(path.join(wt, 'thư mục'), { recursive: true });
    fs.rmSync(path.join(other, 'sm'), { recursive: true });
    write(wt, { 'thư mục': 'nay là file\n' });
    write(other, { sm: 'nay là file\n' });
    expect(fs.existsSync(sub)).toBe(false);
    for (const [dir, gd] of [[wt, gitDir], [other, await worktreeGitDir(git, repo, other)]] as const) {
      await expect(cleanTree(git, { worktree: dir, gitDir: gd, keepDirs: [] })).rejects.toMatchObject({ reason: 'dirty_tree' });
      expect((await ws.commitAll({ worktree: dir, message: 'thay bằng file', gitDir: gd })).sha).toMatch(/^[0-9a-f]{40}$/);
      await cleanTree(git, { worktree: dir, gitDir: gd, keepDirs: [] });
    }
  });

  // Windows và macOS không cho tạo tên có byte không phải UTF-8.
  it.runIf(process.platform === 'linux')('INV-07: gitlink có tên không phải UTF-8, thư mục còn file → từ chối', async () => {
    const { wt, gitDir, sub } = await setup();
    const name = Buffer.concat([Buffer.from(`${wt}/lib`), Buffer.from([0xff])]);
    fs.renameSync(Buffer.from(sub), name);
    const sha = await git.out(wt, ['rev-parse', 'HEAD:sm']);
    fs.writeFileSync(path.join(wt, 'x.sh'), `git rm -q --cached sm && git update-index --add --cacheinfo "160000,${sha},$(printf 'lib\\377')" && rm "$(printf 'lib\\377')/.git" x.sh\n`);
    execFileSync('sh', ['x.sh'], { cwd: wt });
    await git.run(wt, ['commit', '-q', '-m', 'đổi tên']);
    await expectRefused(wt, gitDir, 'submodule không có .git');
  });

  it('INV-07: submodule lồng: file mới đã add ở cấp 2, config cấp 1 bảo bỏ qua nó → từ chối; mất .git ở cấp 2 → từ chối', async () => {
    const root = tmp('clean lồng ');
    const inner = path.join(root, 'trong');
    await initRepo(git, inner, { 'i.ts': 'i\n' });
    const outer = path.join(root, 'ngoài');
    await initRepo(git, outer, { 'o.ts': 'o\n' });
    await git.run(outer, ['submodule', 'add', '-q', inner, 'in']);
    await git.run(outer, ['commit', '-q', '-m', 'in']);
    const repo = path.join(root, 'repo');
    await initRepo(git, repo, { 'a.ts': 'a\n' });
    await git.run(repo, ['submodule', 'add', '-q', outer, 'sm']);
    await git.run(repo, ['commit', '-q', '-m', 'sm']);
    const wt = path.join(root, 'wt');
    await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
    await git.run(wt, ['submodule', 'update', '--init', '--recursive', '-q']);
    const gitDir = await worktreeGitDir(git, repo, wt);
    await cleanTree(git, { worktree: wt, gitDir, keepDirs: [] });
    const deep = path.join(wt, 'sm', 'in');
    await git.run(path.join(wt, 'sm'), ['config', 'submodule.in.ignore', 'all']);
    write(deep, { 'mới.ts': 'x\n' });
    await git.run(deep, ['add', 'mới.ts']);
    await expectRefused(wt, gitDir, 'chưa commit');
    await git.run(deep, ['reset', '-q', '--hard']);
    fs.rmSync(path.join(deep, '.git'));
    await expectRefused(wt, gitDir, 'không có .git');
  });

  it.each([['ls-files', '--stage'], ['ls-tree', '-r'], ['ls-files', '-v']])('INV-07: %s %s quá trần output (chỉ còn phần cuối) → lỗi, không kiểm trên danh sách thiếu', async (cmd, flag) => {
    const { wt, gitDir } = await setup();
    const limits: (number | undefined)[] = [];
    const run: GitClient['run'] = async (cwd, args, o) => {
      const hit = args.includes(cmd) && args.includes(flag);
      if (hit) limits.push(o?.maxOutputBytes);
      return { ...(await git.run(cwd, args, o)), ...(hit ? { stdout: '', truncated: true } : {}) };
    };
    const cut: GitClient = { run, out: async (cwd, args, o) => (await run(cwd, args, o)).stdout.trim() };
    await expect(cleanTree(cut, { worktree: wt, gitDir, keepDirs: [] })).rejects.toMatchObject({ reason: 'git_failed' });
    // Trần mặc định của runner (10 MB) quá nhỏ cho repo lớn: phải nâng, không thì repo sạch bị chặn oan.
    expect(limits[0]).toBeGreaterThanOrEqual(100 * 1024 * 1024);
  });
});

describe('cleanTree: file git không đọc được (02 §6.4)', { timeout: 60_000 }, () => {
  /** Client giả lập `status` in `stderr`, và (nếu có) `update-index` báo thêm `refresh`. */
  const noisy = (stderr: string, refresh?: string): GitClient => {
    const run: GitClient['run'] = async (cwd, args, o) => {
      const res = await git.run(cwd, args, o);
      if (args.includes('status') && o?.env?.['GIT_INDEX_FILE']) return { ...res, stderr };
      if (args.includes('--really-refresh') && refresh !== undefined) return { ...res, exitCode: 1, stdout: `${refresh}${res.stdout}` };
      return res;
    };
    return { run, out: async (cwd, args, o) => (await run(cwd, args, o)).stdout.trim() };
  };

  it('INV-07: status chỉ in lỗi ra stderr, --really-refresh báo file đó → từ chối', async () => {
    const { wt, gitDir } = await setup();
    const g = noisy('error: thư mục/b c.ts: Permission denied\n', 'thư mục/b c.ts: needs update\n');
    await expect(cleanTree(g, { worktree: wt, gitDir, keepDirs: [] })).rejects.toThrow('thư mục/b c.ts');
  });

  it('stderr chỉ là cảnh báo (filter, CRLF) → vẫn làm sạch được', async () => {
    const { wt, gitDir } = await setup();
    await cleanTree(noisy('warning: chuyện vặt\n'), { worktree: wt, gitDir, keepDirs: [] });
  });

  it('stderr là cảnh báo, worktree sparse thiếu file ngoài cone → vẫn làm sạch được; file trong cone không đọc được → từ chối', async () => {
    const { repo } = await setup();
    const wt = path.join(path.dirname(repo), 'wt sparse');
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-unread', startSha: await git.out(repo, ['rev-parse', 'HEAD']), sparse: ['sm'] });
    expect(fs.existsSync(path.join(wt, 'thư mục'))).toBe(false);
    const req = { worktree: wt, gitDir, keepDirs: [], sparse: ['sm'] };
    await cleanTree(noisy('warning: chuyện vặt\n'), req);
    await expect(cleanTree(noisy('error: a.ts\n', 'a.ts: needs update\n'), req)).rejects.toThrow('a.ts');
  });

  it('INV-07: tên file có xuống dòng ghép thành tên hai file ngoài cone → vẫn từ chối', async () => {
    const { repo } = await setup();
    write(repo, { 'out/a': 'a', 'out/b': 'b' });
    await git.run(repo, ['add', 'out']);
    await git.run(repo, ['commit', '-q', '-m', 'out']);
    const wt = path.join(path.dirname(repo), 'wt xuống dòng');
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse-nl', startSha: await git.out(repo, ['rev-parse', 'HEAD']), sparse: ['sm'] });
    const g = noisy('error: đọc file\n', 'out/a: needs update\nout/b: needs update\n');
    await expect(cleanTree(g, { worktree: wt, gitDir, keepDirs: [], sparse: ['sm'] })).rejects.toMatchObject({ reason: 'dirty_tree' });
  });

  it('INV-07: thư mục không có quyền đọc (git thật) → từ chối', async (ctx) => {
    const { wt, gitDir } = await setup();
    const dir = path.join(wt, 'thư mục');
    fs.chmodSync(dir, 0);
    try {
      let denied = false;
      try {
        fs.lstatSync(path.join(dir, 'b c.ts'));
      } catch {
        denied = true;
      }
      // Windows và root bỏ qua quyền thư mục: không dựng được ca này.
      if (!denied) return ctx.skip('máy này không chặn được bằng quyền thư mục');
      await expect(cleanTree(git, { worktree: wt, gitDir, keepDirs: [] })).rejects.toMatchObject({ reason: 'dirty_tree' });
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});
