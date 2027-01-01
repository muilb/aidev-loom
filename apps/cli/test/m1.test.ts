// T-06-37 (kế hoạch Phase 2 §6 M1, Q8): kịch bản M1 của `implement` chạy headless — `aidev-cli run implement
// --fake-agent` (provider giả theo kịch bản) trên repo fixture có remote bare cục bộ + `gh` giả, không mạng:
//   1. plan → code ghi file → commit → check pass → duyệt (như UI, chỉ trong test) → policy tự chèn pass → PR trên remote bare;
//      chuỗi sha một mạch: commit = `checkedSha` của check = `checkedSha` của policy = sha đã push (INV-06, INV-08).
//   2. check trượt lần 1 → goto `code` có khối feedback (finding `check:unit`) → check pass → duyệt → PR; bộ đếm vòng lặp,
//      finding và `step_run_feedback` đúng, đóng engine rồi mở lại (như khởi động lại app) không reset bộ đếm (INV-18, một phần).
// CLI không duyệt được (Q5-F06-5, INV-10): test duyệt qua router như UI, rồi `aidev-cli resume` đi tiếp tới PR.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentRunInput, ProcessResult } from '@aidev/contracts';
import { type EngineGit, defaultEngineGit, parseFakeScript, runningAgentStep } from '@aidev/engine-host';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliEngine, EXIT_OK, EXIT_WAITING_APPROVAL, runCli, startCliEngine } from '../src/index.ts';

const PR_URL = 'https://github.example/o/r/pull/37';
const REQUEST = 'thêm ok.txt và đổi a thành 2';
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

/** Repo fixture (clone của remote bare `main`): check `unit` chỉ qua khi `ok.txt` đã commit. */
function fixture(): { root: string; repo: string; bare: string; mainSha: string } {
  const root = tmp('aidev m1 ');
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
  return { root, repo, bare, mainSha: git(repo, 'rev-parse', 'HEAD') };
}

/** `gh` giả (Q8): login `dev-a`, `pr create` in link PR; ghi lại đối số và body (stdin). */
function fakeGh() {
  const calls: { args: readonly string[]; stdin: string | undefined }[] = [];
  const ok = (stdout: string): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
  const gh: NonNullable<EngineGit['gh']> = {
    run(_cwd, args, opts) {
      calls.push({ args, stdin: opts?.stdin });
      if (args[0] === 'api') return Promise.resolve(ok('dev-a\n'));
      if (args[0] === 'pr' && args[1] === 'create') return Promise.resolve(ok(`${PR_URL}\n`));
      return Promise.resolve(ok(''));
    },
  };
  return { gh, calls };
}

const PLAN_TEXT = 'Plan: thêm ok.txt, đổi a thành 2';
const SCRIPT_PASS = `schema: aidev/fake-script@1
steps:
  plan: { text: "${PLAN_TEXT}" }
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  code:
    - text: "đã đổi a.ts và thêm ok.txt"
      files:
        a.ts: "export const a = 2;\\n"
        ok.txt: "ok\\n"
`;

/** Lần 1 của code quên `ok.txt` → check trượt → goto code có feedback → lần 2 thêm `ok.txt`. */
const SCRIPT_RETRY = `schema: aidev/fake-script@1
steps:
  plan: { text: "${PLAN_TEXT}" }
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  code:
    - text: "đã đổi a.ts"
      files: { a.ts: "export const a = 2;\\n" }
    - text: "thêm ok.txt theo finding"
      files: { ok.txt: "ok\\n" }
`;

function cliEnv(): Record<string, string> {
  return { AIDEV_HOME: tmp('aidev m1 home '), AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') };
}

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
}

/** Một lượt của provider giả: bước / attempt đang chạy và prompt agent nhận được. */
interface Turn {
  stepId: string;
  attempt: number;
  prompt: string;
}

/** Engine của CLI trong tiến trình test, git thật + `gh` giả; ghi lại prompt mỗi lượt agent giả. */
async function engine(env: Record<string, string>, script: string, gh = fakeGh()) {
  const real = defaultEngineGit(env['AIDEV_HOME'] ?? '', () => {});
  if (!real) throw new Error('không có git');
  const turns: Turn[] = [];
  const ref: { cli?: CliEngine } = {};
  const onFakeTurn = (input: AgentRunInput): void => {
    const at = ref.cli ? runningAgentStep(ref.cli.engine.services.db, input.cwd) : null;
    turns.push({ stepId: at?.stepId ?? '?', attempt: at?.attempt ?? 0, prompt: input.prompt });
  };
  const cli = await startCliEngine({ env, fakeAgent: true, fakeScript: parseFakeScript(script), onFakeTurn, git: { ...real, gh: gh.gh } });
  ref.cli = cli;
  open.push(cli);
  return { cli, gh, turns };
}

async function closeEngine(cli: CliEngine): Promise<void> {
  open.splice(open.indexOf(cli), 1);
  await cli.close();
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

const lastState = (err: string[]) =>
  JSON.parse(err.at(-1) ?? '{}') as { session: string; state: string; waitingFor: string | null; currentStepId: string | null; prUrl: string | null };

interface RunRow {
  id: string;
  stepId: string;
  attempt: number;
  state: string;
  cause: string;
  causeId: string | null;
  outputJson: string | null;
  checkedSha: string | null;
}

function stepRuns(cli: CliEngine, sessionId: string): RunRow[] {
  return cli.engine.services.db.prepare(
    `SELECT id, step_id AS stepId, attempt, state, cause, cause_step_run_id AS causeId, output_json AS outputJson, checked_sha AS checkedSha
       FROM step_runs WHERE session_id = ? ORDER BY rowid`,
  ).all<RunRow>(sessionId);
}

/** Step run cuối của bước (passed / failed), kèm output đã parse. */
function lastRun(rows: readonly RunRow[], stepId: string): RunRow & { output: Record<string, unknown> } {
  const r = rows.filter((x) => x.stepId === stepId && (x.state === 'passed' || x.state === 'failed')).at(-1);
  if (!r) throw new Error(`không có step run của ${stepId}`);
  return { ...r, output: JSON.parse(r.outputJson ?? '{}') as Record<string, unknown> };
}

const branchOf = (cli: CliEngine, sessionId: string): string => {
  const ws = cli.engine.services.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(sessionId)?.w ?? '{}';
  return (JSON.parse(ws) as { branch?: string }).branch ?? '';
};

const remoteRef = (p: { root: string; bare: string }, branch: string) => git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
const showRemote = (p: { root: string; bare: string }, rev: string) => git(p.root, '--git-dir', p.bare, 'show', rev);
const FEEDBACK_FRAME = '<data source="feedback">';

/** INV-06 / INV-08: sha commit cuối = `checkedSha` của check = của policy = sha push của PR; policy pass không vi phạm. */
function expectShaChain(rows: readonly RunRow[]): string {
  const sha = lastRun(rows, 'commit').output['sha'];
  expect(sha).toMatch(/^[0-9a-f]{40}$/);
  const test = lastRun(rows, 'test');
  expect(test).toMatchObject({ state: 'passed', checkedSha: sha });
  const policy = lastRun(rows, 'policy');
  expect(policy).toMatchObject({ state: 'passed', checkedSha: sha });
  expect(policy.output).toMatchObject({ checkedSha: sha, violations: [], overridden: false });
  expect(lastRun(rows, 'pr').output).toMatchObject({ kind: 'pr', url: PR_URL, pushedSha: sha });
  return String(sha);
}

describe('M1 (T-06-37): aidev-cli run implement --fake-agent tới PR trên remote bare + gh giả', () => {
  it('M1: plan → code ghi file → commit → check pass → duyệt → policy pass → PR trên remote bare; sha một mạch (INV-06)', async () => {
    const p = fixture();
    const { cli, gh, turns } = await engine(cliEnv(), SCRIPT_PASS);
    await trust(cli, p.repo);

    const r1 = io();
    expect(await runCli(['run', 'implement', '--project', p.repo, '--request', REQUEST, '--fake-agent'], cli.api, r1.io)).toBe(EXIT_WAITING_APPROVAL);
    expect(r1.err.filter((l) => l.includes('"error"'))).toEqual([]);
    const s = lastState(r1.err);
    expect(s).toMatchObject({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve', prUrl: null });
    expect(gh.calls.some((c) => c.args[0] === 'pr')).toBe(false);

    // Một thẻ duyệt duy nhất: `approve` (kind changes); `approve-plan` không chạy vì `params.approvePlan` mặc định false.
    await approve(cli, s.session);
    const r2 = io();
    expect(await runCli(['resume', s.session], cli.api, r2.io)).toBe(EXIT_OK);
    expect(lastState(r2.err)).toMatchObject({ state: 'succeeded', prUrl: PR_URL });
    expect(r2.out).toContain(`PR: ${PR_URL}`);
    const cards = cli.engine.services.db.prepare('SELECT kind, state, decision FROM approvals WHERE session_id = ?').all(s.session);
    expect(cards).toEqual([{ kind: 'changes', state: 'decided', decision: 'approve' }]);

    // Mọi bước chạy một lần và pass; `policy` do kernel tự chèn ngay trước `pr`.
    const view = (await cli.api.call('session.steps', { sessionId: s.session })).items;
    for (const id of ['plan', 'code', 'commit', 'test', 'approve', 'policy', 'pr', 'ghi-nho']) {
      expect(view.find((x) => x.stepId === id), id).toMatchObject({ state: 'passed', attempts: 1 });
    }
    expect(view.map((x) => x.stepId).slice(-3)).toEqual(['policy', 'pr', 'ghi-nho']);
    expect(view.find((x) => x.stepId === 'policy')?.auto).toBe(true);

    // Agent giả: plan nhận đề bài; code nhận đề bài + plan, chưa có khối feedback.
    expect(turns.map((t) => `${t.stepId}#${t.attempt}`)).toEqual(['plan#1', 'code#1', 'ghi-nho#1']);
    expect(turns[0]?.prompt).toContain(REQUEST);
    expect(turns[1]?.prompt).toContain(REQUEST);
    expect(turns[1]?.prompt).toContain(PLAN_TEXT);
    expect(turns[1]?.prompt).not.toContain(FEEDBACK_FRAME);

    const rows = stepRuns(cli, s.session);
    const sha = expectShaChain(rows);

    // Remote bare: branch của session trỏ đúng commit đã kiểm, một commit trên `main`, có file agent ghi.
    const branch = branchOf(cli, s.session);
    expect(branch).toMatch(/^aidev\/dev-a\//);
    expect(remoteRef(p, branch)).toBe(sha);
    expect(git(p.root, '--git-dir', p.bare, 'rev-parse', `${sha}^`)).toBe(p.mainSha);
    expect(showRemote(p, `${sha}:ok.txt`)).toBe('ok');
    expect(showRemote(p, `${sha}:a.ts`)).toBe('export const a = 2;');
    const detail = await cli.api.call('session.get', { sessionId: s.session });
    expect(git(p.root, '--git-dir', p.bare, 'log', '-1', '--format=%s', sha)).toBe(detail.title);
    expect(remoteRef(p, 'main')).toBe(p.mainSha);

    // `gh pr create` một lần, từ branch đã push vào `main` của remote, có body.
    const creates = gh.calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'create');
    expect(creates).toHaveLength(1);
    expect(creates[0]?.args).toEqual(expect.arrayContaining([`--head=${branch}`, '--base=main']));
    expect(creates[0]?.stdin?.trim()).not.toBe('');
  }, 180_000);

  it('M1, INV-18: check trượt lần 1 → goto code có feedback → check pass → duyệt → mở lại engine, resume → PR; bộ đếm không reset', async () => {
    const p = fixture();
    const env = cliEnv();
    const first = await engine(env, SCRIPT_RETRY);
    const { cli } = first;
    await trust(cli, p.repo);

    const r1 = io();
    expect(await runCli(['run', 'implement', '--project', p.repo, '--request', REQUEST, '--fake-agent'], cli.api, r1.io)).toBe(EXIT_WAITING_APPROVAL);
    const s = lastState(r1.err);
    expect(s).toMatchObject({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve' });
    expect(r1.err.join('\n')).toContain('bước code (agent): passed, lần 2 ↺ 1/3');
    const db = cli.engine.services.db;

    // Lần 1 của check trượt với finding `check:unit`; lần 2 pass nên finding `resolved` ở chính step run đó.
    const rows = stepRuns(cli, s.session);
    const tests = rows.filter((r) => r.stepId === 'test');
    expect(tests.map((r) => [r.attempt, r.state])).toEqual([[1, 'failed'], [2, 'passed']]);
    const findings = db.prepare(
      'SELECT id, source, state, file, line, severity, message, resolved_in_run AS resolvedIn FROM findings WHERE session_id = ?',
    ).all<{ id: string; source: string; state: string; file: string | null; line: number | null; severity: string; message: string; resolvedIn: string | null }>(s.session);
    expect(findings).toHaveLength(1);
    const finding = findings[0];
    expect(finding).toMatchObject({ source: 'check:unit', state: 'resolved', resolvedIn: tests[1]?.id });

    // Goto: code lần 2 do test lần 1 gây ra; feedback của nó đúng finding đó (cùng transaction với goto, INV-18).
    const codes = rows.filter((r) => r.stepId === 'code');
    expect(codes.map((r) => [r.attempt, r.state])).toEqual([[1, 'passed'], [2, 'passed']]);
    expect(codes[1]).toMatchObject({ cause: 'goto', causeId: tests[0]?.id });
    const fed = db.prepare('SELECT step_run_id AS run, finding_id AS finding FROM step_run_feedback').all();
    expect(fed).toEqual([{ run: codes[1]?.id, finding: finding?.id }]);
    expect(db.prepare('SELECT from_step_id AS f, to_step_id AS t, count FROM loop_counters WHERE session_id = ?').all(s.session))
      .toEqual([{ f: 'test', t: 'code', count: 1 }]);
    const loops = db.prepare("SELECT payload_json AS p FROM events WHERE session_id = ? AND type = 'loop_iteration'").all<{ p: string }>(s.session);
    expect(loops.map((e) => JSON.parse(e.p) as unknown)).toEqual([expect.objectContaining({ cause: 'goto', fromStep: 'test', toStep: 'code', count: 1, max: 3 })]);

    // Prompt: code lần 1 không có feedback; lần 2 có khối feedback chứa dòng của finding (đã thoát ký tự).
    expect(first.turns.map((t) => `${t.stepId}#${t.attempt}`)).toEqual(['plan#1', 'code#1', 'code#2']);
    expect(first.turns[1]?.prompt).not.toContain(FEEDBACK_FRAME);
    const prompt2 = first.turns[2]?.prompt ?? '';
    expect(prompt2).toContain(FEEDBACK_FRAME);
    expect(prompt2).toContain(REQUEST);
    const where = finding?.file == null ? '(chung)' : finding.line == null ? finding.file : `${finding.file}:${finding.line}`;
    const head = `${where} [${finding?.severity ?? ''}] ${(finding?.message ?? '').replace(/\r?\n/g, ' ').slice(0, 60)}`;
    expect(prompt2).toContain(head.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));

    // Duyệt, đóng engine (như tắt app) rồi mở engine mới cùng AIDEV_HOME: resume đi qua policy tới PR, không chạy lại agent nào; chỉ còn bước ghi nhớ.
    await approve(cli, s.session);
    await closeEngine(cli);
    const second = await engine(env, SCRIPT_RETRY);
    const r2 = io();
    expect(await runCli(['resume', s.session], second.cli.api, r2.io)).toBe(EXIT_OK);
    expect(lastState(r2.err)).toMatchObject({ state: 'succeeded', prUrl: PR_URL });
    expect(second.turns.map((t) => `${t.stepId}#${t.attempt}`)).toEqual(['ghi-nho#1']);
    const db2 = second.cli.engine.services.db;
    expect(db2.prepare('SELECT from_step_id AS f, to_step_id AS t, count FROM loop_counters WHERE session_id = ?').all(s.session))
      .toEqual([{ f: 'test', t: 'code', count: 1 }]);
    expect(db2.prepare('SELECT state FROM findings WHERE id = ?').get(finding?.id ?? '')).toEqual({ state: 'resolved' });

    // Remote bare: hai commit trên `main` (mỗi lần code một commit), commit đầu thiếu `ok.txt`, commit cuối đủ.
    const rows2 = stepRuns(second.cli, s.session);
    const sha = expectShaChain(rows2);
    const branch = branchOf(second.cli, s.session);
    expect(remoteRef(p, branch)).toBe(sha);
    expect(git(p.root, '--git-dir', p.bare, 'rev-list', '--count', `${p.mainSha}..${sha}`)).toBe('2');
    expect(() => showRemote(p, `${sha}^:ok.txt`)).toThrow();
    expect(showRemote(p, `${sha}^:a.ts`)).toBe('export const a = 2;');
    expect(showRemote(p, `${sha}:ok.txt`)).toBe('ok');
    const creates = second.gh.calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'create');
    expect(creates).toHaveLength(1);
    expect(creates[0]?.args).toEqual(expect.arrayContaining([`--head=${branch}`, '--base=main']));
  }, 240_000);
});
