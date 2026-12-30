// T-08-09: cổng Self-test của engine-host (F08 R7) với git thật — worktree tạm tách rời ở HEAD của repo, tạo / gỡ trong khoá
// repo, không tạo branch; runner của `checksWiring` (ProcessRunner giả) làm sạch cây ghim `gitDir` của worktree tạm.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { CheckDef, ProcessResult, ProcessRunner, ShellRunRequest } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { SELF_TEST_PREFIX, checksWiring, defaultEngineGit, gitConfigReader, selfTestPort, sessionWorktreePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

const def = (name: string): CheckDef => ({ name, run: `npm run ${name}`, timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0 });

function repo(): string {
  const dir = path.join(tempHome('aidev selftest repo '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  return dir;
}

/** ProcessRunner giả: ghi lại cây + nội dung `a.txt` lúc "chạy"; lệnh `junk` để lại file rác trong cây. */
function fakeProcess() {
  const seen: { cmd: string; cwd: string; files: string[]; a: string }[] = [];
  const runner: ProcessRunner = {
    run: () => Promise.reject(new Error('không dùng')),
    runShell(req: ShellRunRequest): Promise<ProcessResult> {
      seen.push({ cmd: req.commandLine, cwd: req.cwd, files: fs.readdirSync(req.cwd).sort(), a: fs.readFileSync(path.join(req.cwd, 'a.txt'), 'utf8').trim() });
      if (req.commandLine.includes('junk')) fs.writeFileSync(path.join(req.cwd, 'rác.log'), 'x');
      return Promise.resolve({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
    },
  };
  return { runner, seen };
}

function setup() {
  const dir = repo();
  const home = tempHome('aidev selftest home ');
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const proc = fakeProcess();
  const worktrees = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const checks = checksWiring({ services: { db: {} as never }, aidevHome: home, config: gitConfigReader(g, () => {}), workspace: g.workspace, worktrees, processRunner: proc.runner });
  const port = selfTestPort({ git: g.git, mutex: g.mutex, workspace: g.workspace, aidevHome: home, checks });
  const worktreeList = () => git(dir, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '));
  return { dir, home, proc, port, worktreeList };
}

describe('engine-host Self-test (F08 R7; T-08-09)', () => {
  it('worktree tạm ở HEAD (không lấy thay đổi chưa commit của repo), không tạo branch, gỡ sạch sau khi chạy; output giữ ở <AIDEV_HOME>/self-test', async () => {
    const { dir, home, proc, port, worktreeList } = setup();
    fs.writeFileSync(path.join(dir, 'a.txt'), '2\n');
    git(dir, 'commit', '-q', '-am', 'hai');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'chưa commit\n');
    fs.writeFileSync(path.join(dir, 'mới.txt'), 'x');
    const head = await port.head(dir);
    expect(head).toBe(git(dir, 'rev-parse', 'HEAD'));
    const branches = git(dir, 'branch', '--list');
    let seenPath = '';
    const results = await port.withWorktree({ repo: dir, projectId: 'P1', sha: head ?? '' }, async (wt) => {
      seenPath = wt.path;
      expect(path.basename(wt.path).startsWith(SELF_TEST_PREFIX)).toBe(true);
      expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(head);
      expect(git(wt.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
      return [await wt.runner.run({ projectId: 'P1', sessionSeq: 0, worktree: wt.path, def: def('unit'), cacheDirs: [], sharedCache: {} })];
    });
    expect(proc.seen.map((s) => [s.cmd, s.a, s.files.includes('mới.txt')])).toEqual([['npm run unit', '2', false]]);
    expect(results[0]?.status).toBe('passed');
    expect(fs.existsSync(seenPath)).toBe(false);
    expect(worktreeList()).toHaveLength(1);
    expect(git(dir, 'branch', '--list')).toBe(branches);
    const out = results[0]?.outputPath ?? '';
    expect(fs.existsSync(out)).toBe(true);
    expect(path.relative(path.join(home, 'self-test', 'P1'), out).startsWith('..')).toBe(false);
  });

  it('INV-07: cây làm sạch trước mỗi check (hook ghim gitDir của worktree tạm) — rác của check trước không còn ở check sau', async () => {
    const { dir, proc, port } = setup();
    const head = (await port.head(dir)) ?? '';
    await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async (wt) => {
      for (const name of ['junk', 'unit']) await wt.runner.run({ projectId: 'P1', sessionSeq: 0, worktree: wt.path, def: def(name), cacheDirs: [], sharedCache: {} });
    });
    expect(proc.seen.map((s) => s.files.includes('rác.log'))).toEqual([false, false]);
  });

  it('fn lỗi → worktree tạm vẫn gỡ; worktree tạm sót lại (engine dừng giữa chừng) gỡ ở lần sau, worktree khác không đụng', async () => {
    const { dir, home, port, worktreeList } = setup();
    const head = (await port.head(dir)) ?? '';
    let first = '';
    await expect(port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async (wt) => {
      first = wt.path;
      throw new Error('hỏng');
    })).rejects.toThrow('hỏng');
    expect(fs.existsSync(first)).toBe(false);
    expect(worktreeList()).toHaveLength(1);

    const leftover = path.join(home, 'worktrees', `${SELF_TEST_PREFIX}cu`);
    const other = path.join(home, 'worktrees', 'S1');
    git(dir, 'worktree', 'add', '-q', '--detach', leftover, head);
    git(dir, 'worktree', 'add', '-q', '--detach', other, head);
    fs.writeFileSync(path.join(leftover, 'build.out'), 'x');
    await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async () => {
      expect(fs.existsSync(leftover)).toBe(false);
    });
    expect(fs.existsSync(other)).toBe(true);
    expect(worktreeList()).toHaveLength(2);
  });

  it('T-10-49: engine dừng lúc git đang ghi bản ghi của worktree tạm → lần sau gỡ cả bản ghi, thư mục và dấu', async () => {
    const { dir, home, port, worktreeList } = setup();
    const head = (await port.head(dir)) ?? '';
    const wt = path.join(home, 'worktrees', `${SELF_TEST_PREFIX}do`);
    git(dir, 'worktree', 'add', '-q', '--detach', wt, head);
    const file = path.join(dir, '.git', 'worktrees', path.basename(wt), 'commondir');
    fs.writeFileSync(file, '');
    fs.utimesSync(file, new Date(0), new Date(0));
    fs.writeFileSync(`${wt}.creating`, JSON.stringify({ repo: dir, path: wt, sessionId: path.basename(wt), branch: '', startSha: head }));
    await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async () => {});
    expect(fs.readdirSync(path.join(home, 'worktrees'))).toEqual([]);
    expect(worktreeList()).toHaveLength(1);
  });

  it('worktree tên self-test-… nằm ngoài <AIDEV_HOME>/worktrees (của dev) không bị coi là đồ sót, không bị xoá', async () => {
    const { dir, port, worktreeList } = setup();
    const head = (await port.head(dir)) ?? '';
    const devOwn = path.join(tempHome('aidev selftest dev '), `${SELF_TEST_PREFIX}x`);
    git(dir, 'worktree', 'add', '-q', '--detach', devOwn, head);
    fs.writeFileSync(path.join(devOwn, 'việc dở.txt'), 'x');
    await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async () => {});
    expect(fs.readFileSync(path.join(devOwn, 'việc dở.txt'), 'utf8')).toBe('x');
    expect(worktreeList()).toHaveLength(2);
  });

  it('hai lần Self-test chồng nhau trên cùng repo: lần sau không xoá worktree / output của lần đang chạy', async () => {
    const { dir, port, worktreeList } = setup();
    const head = (await port.head(dir)) ?? '';
    const run = (wt: { path: string; runner: { run: (r: never) => Promise<{ outputPath: string }> } }) =>
      wt.runner.run({ projectId: 'P1', sessionSeq: 0, worktree: wt.path, def: def('unit'), cacheDirs: [], sharedCache: {} } as never);
    let firstPath = '';
    let firstOut = '';
    await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async (first) => {
      firstPath = first.path;
      firstOut = (await run(first)).outputPath;
      const secondOut = await port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, async (second) => {
        expect(second.path).not.toBe(firstPath);
        return (await run(second)).outputPath;
      });
      expect(fs.existsSync(firstPath)).toBe(true);
      expect(git(firstPath, 'rev-parse', 'HEAD')).toBe(head);
      expect(fs.existsSync(firstOut)).toBe(true);
      expect(fs.existsSync(secondOut)).toBe(true);
      expect(worktreeList()).toHaveLength(2);
    });
    expect(fs.existsSync(firstPath)).toBe(false);
    expect(worktreeList()).toHaveLength(1);
  });

  it('chỉ giữ output của lần Self-test mới nhất của project', async () => {
    const { dir, port } = setup();
    const head = (await port.head(dir)) ?? '';
    const once = () => port.withWorktree({ repo: dir, projectId: 'P1', sha: head }, (wt) =>
      wt.runner.run({ projectId: 'P1', sessionSeq: 0, worktree: wt.path, def: def('unit'), cacheDirs: [], sharedCache: {} }));
    const a = await once();
    const b = await once();
    expect(fs.existsSync(a.outputPath)).toBe(false);
    expect(fs.existsSync(b.outputPath)).toBe(true);
  });

  it('repo chưa có commit → head null; sha không đầy đủ → từ chối, không tạo worktree', async () => {
    const { port, worktreeList, dir } = setup();
    const empty = path.join(tempHome('aidev selftest empty '), 'rỗng');
    fs.mkdirSync(empty);
    git(empty, 'init', '-q', '-b', 'main');
    expect(await port.head(empty)).toBeNull();
    await expect(port.withWorktree({ repo: dir, projectId: 'P1', sha: 'HEAD' }, async () => 1)).rejects.toThrow('sha');
    expect(worktreeList()).toHaveLength(1);
  });
});
