// T-06-36 (kế hoạch Phase 2 §6 M1): `aidev-cli run implement` headless với `--fake-script` (provider-fake theo bước +
// attempt, file ghi), repo fixture có remote bare cục bộ + `gh` giả (không mạng). CLI in tiến độ từng bước, dừng ở
// `waiting(approval)` với mã thoát riêng (không có lệnh duyệt / tin cậy, Q5-F06-5, INV-10); test duyệt và tin cậy qua
// router như UI (chỉ trong test), rồi `aidev-cli resume` tới PR.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProcessResult } from '@aidev/contracts';
import { type EngineGit, defaultEngineGit, parseFakeScript } from '@aidev/engine-host';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliEngine, EXIT_INPUT, EXIT_OK, EXIT_WAITING_APPROVAL, parseCliArgs, runCli, startCliEngine } from '../src/index.ts';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
const PR_URL = 'https://github.example/o/r/pull/36';
const dirs: string[] = [];
const open: CliEngine[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const tmp = (prefix: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/** Repo fixture (clone của remote bare): check `unit` qua khi `ok.txt` đã commit. */
function fixture(): { root: string; repo: string; bare: string } {
  const root = tmp('aidev cli impl ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  const bare = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  return { root, repo, bare };
}

/** `gh` giả: login `dev-a`, `pr create` in link PR; ghi lại đối số. */
function fakeGh() {
  const calls: (readonly string[])[] = [];
  const ok = (stdout: string): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
  const gh: NonNullable<EngineGit['gh']> = {
    run(_cwd, args) {
      calls.push(args);
      if (args[0] === 'api') return Promise.resolve(ok('dev-a\n'));
      if (args[0] === 'pr' && args[1] === 'create') return Promise.resolve(ok(`${PR_URL}\n`));
      return Promise.resolve(ok(''));
    },
  };
  return { gh, calls };
}

const SCRIPT_PASS = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan: thêm ok.txt, sửa a.ts"
  code:
    - text: "đã sửa a.ts và thêm ok.txt"
      files:
        a.ts: "export const a = 2;\\n"
        ok.txt: "ok\\n"
`;

/** Lần 1 của code quên `ok.txt` → check trượt → goto code (feedback) → lần 2 thêm `ok.txt`. */
const SCRIPT_RETRY = `schema: aidev/fake-script@1
steps:
  plan: { text: "Plan" }
  code:
    - text: "sửa a.ts"
      files: { a.ts: "export const a = 2;\\n" }
    - text: "thêm ok.txt theo finding"
      files: { ok.txt: "ok\\n" }
`;

function cliEnv(): Record<string, string> {
  return { AIDEV_HOME: tmp('aidev cli home '), AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') };
}

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
}

/** Engine của CLI trong tiến trình test, git thật + `gh` giả. */
async function engine(env: Record<string, string>, script: string, gh = fakeGh()) {
  const real = defaultEngineGit(env['AIDEV_HOME'] ?? '', () => {});
  if (!real) throw new Error('không có git');
  const cli = await startCliEngine({ env, fakeAgent: true, fakeScript: parseFakeScript(script), git: { ...real, gh: gh.gh } });
  open.push(cli);
  return { cli, gh };
}

/** Như UI (chỉ trong test): đăng ký + tin cậy lệnh `.aidev/` của project. */
async function trust(cli: CliEngine, repo: string): Promise<void> {
  const reg = await cli.api.call('project.register', { path: repo });
  const { configSha, commandsHash } = reg.trust as { configSha: string; commandsHash: string };
  await cli.api.call('project.trust', { projectId: reg.project.id, configSha, commandsHash });
}

/** Như UI (chỉ trong test): duyệt thẻ approval đang chờ của session qua router. */
async function approve(cli: CliEngine, sessionId: string): Promise<void> {
  const card = cli.engine.services.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'").get<{ id: string }>(sessionId);
  expect(card).toBeDefined();
  await cli.api.call('approval.decide', { approvalId: card?.id ?? '', decision: 'approve', comment: 'ok' });
}

const last = (err: string[]) => JSON.parse(err.at(-1) ?? '{}') as { session: string; state: string; waitingFor: string | null; currentStepId: string | null; prUrl: string | null };
const remoteRef = (root: string, bare: string, branch: string) => git(root, 'ls-remote', bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';

describe('aidev-cli run implement — headless với --fake-script (T-06-36, M1)', () => {
  it('M1, T-06-36: plan → code ghi file → commit → check pass → dừng ở approve (mã 3 + hướng dẫn) → duyệt như UI → resume → policy → PR trên remote bare', async () => {
    const p = fixture();
    const env = cliEnv();
    const { cli, gh } = await engine(env, SCRIPT_PASS);
    await trust(cli, p.repo);
    const r1 = io();
    const code = await runCli(['run', 'implement', '--project', p.repo, '--request', 'thêm ok.txt'], cli.api, r1.io);
    expect(r1.err.filter((l) => l.includes('"error"'))).toEqual([]);
    expect(code).toBe(EXIT_WAITING_APPROVAL);
    const s = last(r1.err);
    expect(s).toMatchObject({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve', prUrl: null });
    // Tiến độ từng bước; approve-plan bỏ qua (params.approvePlan mặc định false).
    const lines = r1.err.join('\n');
    for (const step of ['plan (agent)', 'code (agent)', 'commit (git.commit)', 'test (check)', 'approve (approval)']) expect(lines).toContain(`bước ${step}`);
    expect(lines).toContain('bước test (check): passed, lần 1');
    expect(lines).toMatch(/chờ duyệt ở bước approve.*chạy trong app aidev/);
    expect(r1.out).toEqual(['Plan: thêm ok.txt, sửa a.ts', 'đã sửa a.ts và thêm ok.txt']);
    expect(gh.calls.some((c) => c[0] === 'pr')).toBe(false);

    await approve(cli, s.session);
    const r2 = io();
    expect(await runCli(['resume', s.session], cli.api, r2.io)).toBe(EXIT_OK);
    expect(last(r2.err)).toMatchObject({ state: 'succeeded', prUrl: PR_URL });
    expect(r2.out).toContain(`PR: ${PR_URL}`);
    expect(r2.err.join('\n')).toContain('bước policy (policy, tự chèn): passed');
    expect(r2.err.join('\n')).toContain('bước pr (git.pr): passed');
    // Commit của worktree lên remote bare đúng branch, có file agent ghi.
    const ws = cli.engine.services.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(s.session)?.w ?? '{}';
    const branch = (JSON.parse(ws) as { branch?: string }).branch ?? '';
    expect(branch).toMatch(/^aidev\/dev-a\//);
    const pushed = remoteRef(p.root, p.bare, branch);
    expect(pushed).toMatch(/^[0-9a-f]{40}$/);
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:ok.txt`)).toBe('ok');
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:a.ts`)).toBe('export const a = 2;');
  }, 180_000);

  it('M1, T-06-36: check trượt lần 1 → goto code (attempt 2 theo kịch bản) → check pass → chờ duyệt; resume khi còn chờ → vẫn mã 3', async () => {
    const p = fixture();
    const { cli } = await engine(cliEnv(), SCRIPT_RETRY);
    await trust(cli, p.repo);
    const r = io();
    expect(await runCli(['run', 'implement', '--project', p.repo, '--request', 'sửa'], cli.api, r.io)).toBe(EXIT_WAITING_APPROVAL);
    const s = last(r.err);
    const steps = (await cli.api.call('session.steps', { sessionId: s.session })).items;
    expect(steps.find((x) => x.stepId === 'code')).toMatchObject({ state: 'passed', attempts: 2, loop: { count: 1, max: 3 } });
    expect(steps.find((x) => x.stepId === 'test')).toMatchObject({ state: 'passed', attempts: 2 });
    expect(r.err.join('\n')).toContain('bước code (agent): passed, lần 2 ↺ 1/3');
    expect(r.out).toEqual(['Plan', 'sửa a.ts', 'thêm ok.txt theo finding']);
    // Không có quyết định mới → resume không đi qua được thẻ duyệt.
    const again = io();
    expect(await runCli(['resume', s.session], cli.api, again.io)).toBe(EXIT_WAITING_APPROVAL);
    expect(last(again.err)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
  }, 180_000);

  it('Q5-F06-5, INV-10: CLI không có lệnh duyệt / tin cậy; project chưa tin cậy → trust_required + hướng dẫn, không tạo session', async () => {
    for (const argv of [['approve', 'x'], ['approval.decide', 'x', 'approve'], ['trust', 'x'], ['project.trust'], ['workflow.trust', 'fix']]) {
      expect(() => parseCliArgs(argv), argv.join(' ')).toThrow(/không hỗ trợ/);
    }
    const p = fixture();
    const { cli } = await engine(cliEnv(), SCRIPT_PASS);
    const t = io();
    expect(await runCli(['approve', 'x'], cli.api, t.io)).toBe(EXIT_INPUT);
    const r = io();
    expect(await runCli(['run', 'implement', '--project', p.repo, '--request', 'x'], cli.api, r.io)).not.toBe(EXIT_OK);
    expect(r.err.join('\n')).toContain('CLI không có lệnh tin cậy');
    expect(JSON.parse(r.err.at(-1) ?? '{}')).toMatchObject({ error: 'trust_required' });
    expect(cli.engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n).toBe(0);
  }, 120_000);
});

function runMain(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  // Không mạng: `gh` của máy (nếu có) không có token / cấu hình → `gh api user` lỗi tại chỗ, namespace lấy từ email.
  const drop = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST']);
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !drop.has(k.toUpperCase())));
  const childEnv = { ...base, ...env, GH_CONFIG_DIR: tmp('aidev gh ') };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

describe('aidev-cli — tiến trình thật: run implement --fake-script, rồi resume ở tiến trình khác (T-06-36)', () => {
  it('M1, T-06-36: tiến trình 1 dừng ở approve (exit 3); duyệt như UI trong test; tiến trình CLI sau `resume` cùng AIDEV_HOME → succeeded + PR', async () => {
    const p = fixture();
    const env = cliEnv();
    const scriptFile = path.join(tmp('aidev script '), 'kịch bản.yaml');
    fs.writeFileSync(scriptFile, SCRIPT_PASS);
    // Tin cậy như UI (chỉ trong test), trên cùng AIDEV_HOME của CLI; đóng trước khi tiến trình CLI mở DB.
    const pre = await engine(env, SCRIPT_PASS);
    await trust(pre.cli, p.repo);
    await pre.cli.close();
    open.splice(open.indexOf(pre.cli), 1);

    const r1 = await runMain(['run', 'implement', '--project', p.repo, '--request', 'thêm ok.txt', '--fake-script', scriptFile, '--timeout', '120'], env);
    expect(r1.err).not.toMatch(/"error"/);
    expect(r1.code).toBe(EXIT_WAITING_APPROVAL);
    expect(r1.out.trim().split('\n')).toEqual(['Plan: thêm ok.txt, sửa a.ts', 'đã sửa a.ts và thêm ok.txt']);
    expect(r1.err).toContain('bước test (check): passed, lần 1');
    const s = JSON.parse(r1.err.trim().split('\n').at(-1) ?? '{}') as { session: string; waitingFor: string };
    expect(s.waitingFor).toBe('approval');

    // Duyệt qua router (như UI) trong tiến trình test rồi đóng engine trước khi CLI resume.
    const mid = await engine(env, SCRIPT_PASS);
    await approve(mid.cli, s.session);
    const r2 = io();
    expect(await runCli(['resume', s.session], mid.cli.api, r2.io)).toBe(EXIT_OK);
    expect(last(r2.err)).toMatchObject({ state: 'succeeded', prUrl: PR_URL });

    // Tiến trình CLI mới trên session đã xong: in lại kết quả, mã 0.
    await mid.cli.close();
    open.splice(open.indexOf(mid.cli), 1);
    const r3 = await runMain(['resume', s.session], env);
    expect(r3.code).toBe(EXIT_OK);
    expect(JSON.parse(r3.err.trim().split('\n').at(-1) ?? '{}')).toMatchObject({ state: 'succeeded' });
  }, 240_000);
});
