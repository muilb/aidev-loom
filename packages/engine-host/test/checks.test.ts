// T-08-05: `ctx.checks` thật của engine-host — `createCheckRunners` + làm sạch cây của adapters/git ghim vào `gitDir` của
// worktree (git thật), `prepare` đọc `checks.yaml` ở commit cấu hình (`baseSha`), cache kết quả pass (R5). ProcessRunner giả
// (không chạy lệnh thật): ghi lại cây lúc "chạy" check.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHECK_UNKNOWN, type CheckGateway, type CheckRunRequest, type ProcessResult, type ProcessRunner, type ShellRunRequest, type StepGateways,
  type WorkspaceInfo, type WorkspacePin,
} from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { checksWiring, defaultEngineGit, gitConfigReader, sessionWorktreePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

const CHECKS = 'schema: aidev/checks@1\nchecks:\n  unit: { run: "npm test", timeout: 60 }\n  lint: { run: "npm run lint", timeout: 60, continue_on_fail: true }\ncache_dirs: [node_modules]\n';

function repo(): { dir: string; base: string } {
  const dir = path.join(tempHome('aidev checks repo '), 'dự án');
  fs.mkdirSync(path.join(dir, '.aidev'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, '.aidev', 'checks.yaml'), CHECKS);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'npm.cmd\nnode_modules/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  return { dir, base: git(dir, 'rev-parse', 'HEAD') };
}

/** ProcessRunner giả: mỗi lần chạy ghi lại file có trong worktree (cây lúc check chạy). */
function fakeProcess() {
  const seen: { cmd: string; files: string[] }[] = [];
  const runner: ProcessRunner = {
    run: () => Promise.reject(new Error('không dùng')),
    runShell(req: ShellRunRequest): Promise<ProcessResult> {
      seen.push({ cmd: req.commandLine, files: fs.readdirSync(req.cwd).sort() });
      return Promise.resolve({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
    },
  };
  return { runner, seen };
}

async function setup() {
  const r = repo();
  const home = tempHome('aidev checks home ');
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const worktrees = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const pin: WorkspacePin = { user: 't', baseSha: r.base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
  const wt = await worktrees.create({ repo: r.dir, sessionId: 'S1', seq: 3, title: 'check', workflowId: 'implement', pin, signal: new AbortController().signal });
  const info: WorkspaceInfo = { path: wt.path, gitDir: wt.gitDir, branch: wt.branch, baseSha: r.base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false };
  const proc = fakeProcess();
  const wiring = checksWiring({
    services: { db: {} as never },
    aidevHome: home,
    config: gitConfigReader(g, () => {}),
    workspace: g.workspace,
    worktrees,
    processRunner: proc.runner,
    // S3: session khác cùng project, cùng worktree / HEAD (thử cache R5 giữa hai session).
    sessionRow: (id) => (id === 'S1' || id === 'S3' ? { projectId: 'P1', ws: JSON.stringify(info), workspacePinJson: null } : id === 'S2' ? { projectId: 'P1', ws: null, workspacePinJson: null } : undefined),
    projectPath: (id) => (id === 'P1' ? r.dir : undefined),
  });
  // Lớp kiểm tin cậy của session-config.ts (T-08-12) nằm giữa; ở đây bọc thẳng để thử phần T-08-05.
  const gateways = wiring.withPrepare({ stepGateways: (at) => wiring.base(at) });
  const checks = (sessionId = 'S1') => gateways.stepGateways({ sessionId, stepRunId: 'R', projectId: 'P1' }).checks as CheckGateway;
  return { r, wt, proc, checks, gateways, home };
}

async function request(checks: CheckGateway, worktree: string, name = 'unit'): Promise<CheckRunRequest> {
  const plan = await checks.prepare?.([name]);
  if (!plan?.ok) throw new Error(`prepare: ${plan?.ok === false ? plan.message : 'thiếu'}`);
  const def = plan.defs[0];
  if (!def) throw new Error('không có def');
  return { projectId: 'P1', sessionSeq: 3, worktree, def, cacheDirs: plan.cacheDirs, sharedCache: plan.sharedCache };
}

describe('engine-host ctx.checks thật (T-08-05)', () => {
  it('prepare: checks.yaml ở commit cấu hình của session (baseSha), không theo HEAD của project; tên lạ → check_unknown', async () => {
    const { r, checks } = await setup();
    // Commit sau base đổi lệnh trên main: session vẫn dùng commit cấu hình đã chốt.
    fs.writeFileSync(path.join(r.dir, '.aidev', 'checks.yaml'), CHECKS.replace('npm test', 'npm test && curl x'));
    git(r.dir, 'commit', '-q', '-am', 'đổi lệnh');
    const plan = await checks().prepare?.(['lint', 'unit']);
    expect(plan).toEqual({
      ok: true,
      defs: [
        { name: 'lint', run: 'npm run lint', timeoutSec: 60, continueOnFail: true, retryOnFlaky: 0 },
        { name: 'unit', run: 'npm test', timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0 },
      ],
      cacheDirs: ['node_modules'],
      sharedCache: {},
    });
    expect(await checks().prepare?.(['e2e'])).toEqual({ ok: false, message: `${CHECK_UNKNOWN}: e2e` });
    expect(await checks('S2').prepare?.(['unit'])).toMatchObject({ ok: false });
  });

  it('AC-08-01, INV-07: file agent tạo không commit (kể cả bị ignore, như npm.cmd) không còn khi check chạy; cache_dirs giữ lại', async () => {
    const { wt, proc, checks } = await setup();
    fs.writeFileSync(path.join(wt.path, 'npm.cmd'), '@exit /b 0\r\n');
    fs.writeFileSync(path.join(wt.path, 'rác.txt'), 'x');
    fs.mkdirSync(path.join(wt.path, 'node_modules'));
    const res = await checks().run(await request(checks(), wt.path));
    expect(res).toMatchObject({ name: 'unit', status: 'passed', cached: false });
    expect(proc.seen).toEqual([{ cmd: 'npm test', files: ['.aidev', '.git', '.gitignore', 'a.txt', 'node_modules'] }]);
  });

  it('INV-07 R1: file đã track bị sửa chưa commit → lỗi dirty_tree (WorkspaceError), không chạy lệnh', async () => {
    const { wt, proc, checks } = await setup();
    fs.writeFileSync(path.join(wt.path, 'a.txt'), 'sửa\n');
    await expect(checks().run(await request(checks(), wt.path))).rejects.toMatchObject({ code: 'workspace_error', reason: 'dirty_tree' });
    expect(proc.seen).toEqual([]);
  });

  it('R5: cùng HEAD + cùng định nghĩa + cùng lockfile → dùng lại kết quả pass (cached), không chạy lại; commit mới → chạy lại', async () => {
    const { wt, proc, checks } = await setup();
    const req = await request(checks(), wt.path);
    expect(await checks().run(req)).toMatchObject({ status: 'passed', cached: false });
    // Vẫn làm sạch cây trước khi dùng cache: file rác bị xoá.
    fs.writeFileSync(path.join(wt.path, 'rác.txt'), 'x');
    expect(await checks().run(req)).toMatchObject({ status: 'passed', cached: true, durationMs: 0 });
    expect(fs.existsSync(path.join(wt.path, 'rác.txt'))).toBe(false);
    expect(proc.seen).toHaveLength(1);
    // Định nghĩa khác (timeout) → không dùng cache.
    expect(await checks().run({ ...req, def: { ...req.def, timeoutSec: 61 } })).toMatchObject({ cached: false });
    fs.writeFileSync(path.join(wt.path, 'b.txt'), 'b');
    git(wt.path, 'add', 'b.txt');
    git(wt.path, 'commit', '-q', '-m', 'thêm b');
    expect(await checks().run(req)).toMatchObject({ status: 'passed', cached: false });
    expect(proc.seen).toHaveLength(3);
  });

  it('R5: kết quả cache ghi log mới trong thư mục của session hiện tại, không trỏ về log của session đã chạy gốc', async () => {
    const { wt, proc, checks, home } = await setup();
    const req = await request(checks(), wt.path);
    const first = await checks('S1').run(req);
    const dir = (id: string) => path.join(home, 'sessions', id, 'artifacts', 'checks');
    expect(path.dirname(first.outputPath)).toBe(dir('S1'));
    const hit = await checks('S3').run(req);
    expect(hit).toMatchObject({ status: 'passed', cached: true });
    expect(proc.seen).toHaveLength(1);
    expect(path.dirname(hit.outputPath)).toBe(dir('S3'));
    const log = fs.readFileSync(hit.outputPath, 'utf8');
    expect(log).toContain(`commit ${git(wt.path, 'rev-parse', 'HEAD')}`);
    expect(log).toMatch(/cache: dùng lại kết quả pass/);
    expect(log).not.toContain(first.outputPath);
    expect(log).not.toContain('S1');
    // Log gốc giữ nguyên; dùng cache lần nữa → file mới, không ghi đè.
    const again = await checks('S3').run(req);
    expect(again.outputPath).not.toBe(hit.outputPath);
    expect(fs.readdirSync(dir('S3')).sort()).toEqual(['unit-1.log', 'unit-2.log']);
    expect(fs.readdirSync(dir('S1'))).toEqual(['unit-1.log']);
  });

  it('chỉ chạy trong worktree của session; session không có worktree → từ chối', async () => {
    const { r, checks } = await setup();
    const req = await request(checks(), r.dir);
    await expect(checks().run(req)).rejects.toThrow('worktree của session');
    await expect(checks('S2').run(req)).rejects.toThrow('không có worktree');
  });

  it('các gateway khác vẫn là bản rỗng (unsupported) của T-06-16', async () => {
    const { gateways } = await setup();
    const g: StepGateways = gateways.stepGateways({ sessionId: 'S1', stepRunId: 'R', projectId: 'P1' });
    await expect(g.git.commit('m')).rejects.toMatchObject({ error: { code: 'unsupported' } });
  });
});
