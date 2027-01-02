// T-06-39: agent giả đi mọi nhánh (phần agent) của workflow built-in `implement` — engine thật, git thật, remote bare cục bộ,
// `gh` giả, provider giả theo bước + lần gọi. Nhánh của decision thuộc F14, không ở đây. Hai biến thể của `implement`
// (cùng thư mục với prompt thật): `plan` có `output_schema` (nhánh `output_invalid`), `code` có `continue_session`; thêm một
// biến thể có hai bước ghi liền nhau, không commit ở giữa.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentErrorCode, AgentEvent, AgentRunInput, AuditKeyring, ProcessResult } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, defaultEngineGit, type Engine, runningAgentStep, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const T = 120_000;
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const PR_URL = 'https://github.example/o/r/pull/39';
const engines: Engine[] = [];
afterEach(() => {
  vi.useRealTimers();
  engines.splice(0).forEach((e) => e.close());
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/** Lượt của agent giả: file ghi trước khi trả lời, lỗi, treo, `structured`, token báo về. */
interface Plan {
  files?: Record<string, string>;
  fail?: AgentErrorCode;
  retryAfterMs?: number;
  hang?: boolean;
  structured?: unknown;
  tokens?: number;
}
/** `(bước, lần gọi thứ mấy của bước — tính cả lượt thử lại, input)`. */
type Script = (step: string, n: number, input: AgentRunInput) => Plan;
interface Turn { step: string; attempt: number; resume?: string; prompt: string }

const SCHEMA = 'output_schema: { type: object, properties: { ok: { type: boolean } }, required: [ok], additionalProperties: false }';

/** Bản sao `workflows/` của repo + ba biến thể của `implement`; check `unit` chỉ qua khi `ok.txt` đã commit. */
function world() {
  const root = tempHome('aidev t0639 ');
  const wf = path.join(root, 'wf');
  fs.cpSync(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) as string, wf, { recursive: true });
  const base = fs.readFileSync(path.join(wf, 'implement.yaml'), 'utf8');
  const variant = (id: string, from: string, to: string) => {
    expect(base).toContain(from);
    fs.writeFileSync(path.join(wf, `${id}.yaml`), base.replace('id: implement', `id: ${id}`).replace(from, to));
  };
  variant('implement-schema', 'prompt_file: prompts/plan.md }', `prompt_file: prompts/plan.md, ${SCHEMA} }`);
  variant('implement-continue', '      prompt_file: prompts/implement.md\n', '      prompt_file: prompts/implement.md\n      continue_session: true\n');
  variant('implement-hai-buoc', '  - id: commit\n', '  - id: code2\n    uses: agent\n    with: { role: implementer, profile: workspace-write, prompt: "bước hai" }\n  - id: commit\n');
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
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  return { root, wf, repo, bare, home };
}
type World = ReturnType<typeof world>;

const ok = (stdout: string): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });

/** Engine trên `w.home` (DB file: mở lại được như khởi động lại app) với agent giả chạy `plan`. */
function start(w: World, plan: Script) {
  const errors: unknown[] = [];
  const turns: Turn[] = [];
  const count: Record<string, number> = {};
  const prCreates: (readonly string[])[] = [];
  let sessions = 0;
  const ref: { engine?: Engine } = {};
  const script = (input: AgentRunInput): FakeStep[] => {
    const at = ref.engine ? runningAgentStep(ref.engine.services.db, input.cwd) : null;
    const step = at?.stepId ?? '?';
    const n = (count[step] = (count[step] ?? 0) + 1);
    turns.push({ step, attempt: at?.attempt ?? 0, prompt: input.prompt, ...(input.resumeSessionId ? { resume: input.resumeSessionId } : {}) });
    // Bước ghi nhớ sau PR (T-15-41) không thuộc nhánh nào ở đây: không có gì đáng ghi.
    const p = step === 'ghi-nho' ? { structured: { notes: [] } } : plan(step, n, input);
    for (const [f, body] of Object.entries(p.files ?? {})) fs.writeFileSync(path.join(input.cwd, f), body);
    const call: AgentEvent = { type: 'usage', scope: 'call', input: p.tokens ?? 10, output: 0, cacheRead: 0, cacheWrite: 0 };
    if (p.fail) return [{ kind: 'event', event: call }, { kind: 'fail', code: p.fail, message: `giả: ${p.fail}`, ...(p.retryAfterMs ? { retryAfterMs: p.retryAfterMs } : {}) }];
    if (p.hang) return [{ kind: 'event', event: call }, { kind: 'hang' }];
    const sdk = input.resumeSessionId ?? `sdk-${++sessions}`;
    const events: AgentEvent[] = [
      { type: 'text', text: `${step} ${n}` }, call,
      { type: 'done', sdkSessionId: sdk, finalText: `${step} ${n}`, contextTokens: 1_000, ...(p.structured === undefined ? {} : { structured: p.structured }) },
    ];
    return events.map((event) => ({ kind: 'event', event }));
  };
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script }));
  const real = defaultEngineGit(w.home, (e) => errors.push(e));
  if (!real) throw new Error(`không có git: ${String(errors[0])}`);
  const gh = {
    run(_cwd: string, args: readonly string[]) {
      if (args[0] === 'pr' && args[1] === 'create') prCreates.push(args);
      return Promise.resolve(ok(args[0] === 'api' ? 'dev-a\n' : args[0] === 'pr' && args[1] === 'create' ? `${PR_URL}\n` : ''));
    },
  };
  const engine = startEngine({ aidevHome: w.home, keyring: RING, providers, git: { ...real, gh }, workflowsDir: w.wf, onError: (e) => errors.push(e) });
  ref.engine = engine;
  engines.push(engine);
  let seq = 0;
  const call = async <R = Record<string, unknown>>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output: R; error?: unknown };
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output;
  };
  const db = engine.services.db;
  const session = (id: string) => db.prepare('SELECT state AS s, state_reason AS r FROM sessions WHERE id = ?').get<{ s: string; r: string | null }>(id);
  const pending = (id: string) => db.prepare("SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'").get<{ id: string }>(id)?.id;
  /** Chờ session dừng: xong / fail (`failed:<lý do>`) hoặc chờ một thẻ duyệt khác thẻ `after`. */
  const settled = async (id: string, after?: string) => {
    const stop = () => {
      const s = session(id)?.s ?? '';
      return /succeeded|failed|cancelled/.test(s) || (s === 'waiting' && pending(id) !== undefined && pending(id) !== after);
    };
    await expect.poll(stop, { timeout: 60_000, interval: 50 }).toBe(true);
    const s = session(id);
    return s?.s === 'failed' ? `failed:${s.r ?? ''}` : (s?.s ?? '');
  };
  const runs = (id: string, step: string) => db.prepare('SELECT attempt, state, reason FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY rowid')
    .all<{ attempt: number; state: string; reason: string | null }>(id, step).map((r) => `${r.attempt}:${r.state}${r.reason ? `:${r.reason}` : ''}`);
  const cards = (id: string) => db.prepare('SELECT kind, state FROM approvals WHERE session_id = ? ORDER BY rowid').all<{ kind: string; state: string }>(id).map((c) => `${c.kind}:${c.state}`);
  /** Như UI: quyết định thẻ đang chờ rồi chờ bước kế tiếp dừng. */
  const decide = async (id: string, decision: 'approve' | 'request_changes', comment: string) => {
    const card = pending(id) ?? '';
    await call('command', 'approval.decide', { approvalId: card, decision, comment });
    return settled(id, card);
  };
  const approve = (id: string) => decide(id, 'approve', 'ok');
  const events = (id: string, type: string) => db.prepare('SELECT payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ p: string }>(id, type).map((e) => JSON.parse(e.p) as Record<string, unknown>);
  return { engine, errors, turns, prCreates, call, session, settled, runs, cards, approve, decide, events, of: (step: string) => turns.filter((t) => t.step === step) };
}
type Run = ReturnType<typeof start>;

/** Như UI: cấu hình vai trò về provider giả, đăng ký + tin cậy project, tạo session `implement`. */
async function begin(w: World, e: Run, extra: { workflowId?: string; params?: object; budget?: object } = {}): Promise<string> {
  const chain = { chain: [{ provider: 'fake', model: 'fake-large' }] };
  await e.call('command', 'settings.update', { agents: { roles: { planner: chain, implementer: chain, assistant: chain } } });
  const reg = await e.call<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('command', 'project.register', { path: w.repo });
  await e.call('command', 'project.trust', { projectId: reg.project.id, configSha: reg.trust.configSha, commandsHash: reg.trust.commandsHash });
  const { workflowId = 'implement', ...rest } = extra;
  const out = await e.call<{ session: { id: string } }>('command', 'session.create', { workflowId, projectId: reg.project.id, request: 'thêm ok.txt', base: { kind: 'local', branch: 'main' }, ...rest });
  return out.session.id;
}

const OK_FILES = { files: { 'ok.txt': 'ok\n' } };
/** plan trả lời bình thường; code theo `code(n)`. */
const byCode = (code: (n: number, input: AgentRunInput) => Plan): Script => (step, n, input) => (step === 'code' ? code(n, input) : {});

describe('implement — agent giả đi mọi nhánh phần agent (T-06-39)', () => {
  it('approvePlan bật: plan → thẻ duyệt plan → code → commit → check → thẻ duyệt thay đổi → policy → PR', { timeout: T }, async () => {
    const w = world();
    const e = start(w, byCode(() => OK_FILES));
    const id = await begin(w, e, { params: { approvePlan: true } });
    expect(await e.settled(id)).toBe('waiting');
    expect([e.cards(id), e.of('code')]).toEqual([['plan:pending'], []]);
    expect(await e.approve(id)).toBe('waiting');
    expect(e.cards(id)).toEqual(['plan:decided', 'changes:pending']);
    expect(await e.approve(id)).toBe('succeeded');
    for (const s of ['plan', 'approve-plan', 'code', 'commit', 'test', 'approve', 'policy', 'pr']) expect(e.runs(id, s), s).toEqual(['1:passed']);
    expect(e.prCreates).toHaveLength(1);
    // Branch của session lên remote bare đúng commit của bước commit.
    const db = e.engine.services.db;
    const branch = (JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(id)?.w ?? '{}') as { branch: string }).branch;
    const sha = (JSON.parse(db.prepare("SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'commit'").get<{ o: string }>(id)?.o ?? '{}') as { sha: string }).sha;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(git(w.root, 'ls-remote', w.bare, `refs/heads/${branch}`).split(/\s+/)[0]).toBe(sha);
  });

  it('AC-06-05, approvePlan tắt + lỗi tạm thời: transient 2 lần rồi rate_limited → cùng step run, 4 lượt đều có dòng ở agent_turns, chờ theo retryAfter; không thẻ duyệt plan', { timeout: T }, async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const w = world();
    const plan: Plan[] = [{ fail: 'transient' }, { fail: 'transient' }, { fail: 'rate_limited', retryAfterMs: 40 }, OK_FILES];
    const e = start(w, byCode((n) => plan[n - 1] ?? {}));
    const id = await begin(w, e);
    // Chờ thử lại 10 s, 30 s (F06 R5) rồi theo retryAfter: tua đồng hồ giả tới lượt thứ tư của code (lượt qua).
    await expect.poll(() => (vi.advanceTimersByTime(5_000), e.of('code').length), { timeout: 30_000, interval: 100 }).toBe(4);
    expect(await e.settled(id)).toBe('waiting');
    expect(e.cards(id)).toEqual(['changes:pending']);
    expect(e.runs(id, 'approve-plan')).toEqual(['1:skipped']);
    expect(e.runs(id, 'code')).toEqual(['1:passed']);
    expect(e.of('code').map((t) => t.attempt)).toEqual([1, 1, 1, 1]);
    const rows = e.engine.services.db.prepare("SELECT t.error_code AS e FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.step_id = 'code' ORDER BY t.rowid").all<{ e: string | null }>();
    expect(rows.map((r) => r.e)).toEqual(['transient', 'transient', 'rate_limited', null]);
    expect(e.events(id, 'agent_rate_limited')).toEqual([expect.objectContaining({ provider: 'fake', waitMs: 40 })]);
  });

  it('no_changes: lượt code không đổi file → session failed no_changes; resume → code ghi file → đi tiếp tới thẻ duyệt', { timeout: T }, async () => {
    const w = world();
    const e = start(w, byCode((n) => (n === 1 ? {} : OK_FILES)));
    const id = await begin(w, e);
    expect(await e.settled(id)).toBe('failed:step_failed');
    expect(e.runs(id, 'commit')).toEqual([]);
    await e.call('command', 'session.resume', { sessionId: id });
    expect(await e.settled(id)).toBe('waiting');
    expect(e.runs(id, 'code')).toEqual(['1:failed:no_changes', '2:passed']);
  });

  it('INV-18: check trượt 4 lần → hết max_attempts 3 (lần đầu không tính) → session failed; code chạy 4 lần, bộ đếm 3', { timeout: T }, async () => {
    const w = world();
    const e = start(w, byCode((n) => ({ files: { 'a.ts': `export const a = ${n + 1};\n` } })));
    const id = await begin(w, e);
    expect(await e.settled(id)).toBe('failed:step_failed');
    expect(e.runs(id, 'test')).toEqual([1, 2, 3, 4].map((n) => `${n}:failed:step_failed`));
    expect(e.runs(id, 'code')).toEqual([1, 2, 3, 4].map((n) => `${n}:passed`));
    expect(e.events(id, 'loop_iteration').map((x) => x['count'])).toEqual([1, 2, 3]);
    expect(e.engine.services.db.prepare('SELECT count FROM loop_counters WHERE session_id = ?').all(id)).toEqual([{ count: 3 }]);
    // Từ lần code thứ hai có khối feedback (finding của check).
    expect(e.of('code').map((t) => t.prompt.includes('<data source="feedback">'))).toEqual([false, true, true, true]);
    expect(e.cards(id)).toEqual([]);
  });

  it('output_invalid: plan có output_schema, structured sai 2 lượt (lượt sửa tiếp phiên cũ) → failed output_invalid, không tới code', { timeout: T }, async () => {
    const w = world();
    const e = start(w, (step) => (step === 'plan' ? { structured: { ok: 'sai' } } : OK_FILES));
    const id = await begin(w, e, { workflowId: 'implement-schema' });
    expect(await e.settled(id)).toBe('failed:step_failed');
    expect(e.of('plan').map((t) => t.resume)).toEqual([undefined, 'sdk-1']);
    expect([e.runs(id, 'plan'), e.of('code')]).toEqual([['1:failed:output_invalid'], []]);
  });

  it('INV-09: budget_exceeded giữa lượt code → failed resumable; resume tăng budget → chạy lại code, đi tiếp', { timeout: T }, async () => {
    const w = world();
    const e = start(w, byCode((n) => (n === 1 ? { tokens: 50_000 } : OK_FILES)));
    const id = await begin(w, e, { budget: { tokens: 20_000 } });
    expect(await e.settled(id)).toBe('failed:budget_exceeded');
    expect(e.runs(id, 'code')).toEqual(['1:failed:budget_exceeded']);
    await e.call('command', 'session.resume', { sessionId: id, budget: { tokens: 200_000 } });
    expect(await e.settled(id)).toBe('waiting');
    expect(e.runs(id, 'code')).toEqual(['1:failed:budget_exceeded', '2:passed']);
    expect(e.events(id, 'budget_changed')).toEqual([expect.objectContaining({ to: expect.objectContaining({ tokens: 200_000 }) })]);
  });

  it('INV-04: crash giữa lượt code (đóng engine) → mở lại: failed interrupted; resume chạy lại code theo snapshot, đi tiếp', { timeout: T }, async () => {
    const w = world();
    const first = start(w, byCode(() => ({ hang: true })));
    const id = await begin(w, first);
    await expect.poll(() => first.of('code').length, { timeout: 60_000 }).toBe(1);
    engines.splice(engines.indexOf(first.engine), 1);
    first.engine.close();
    await new Promise((r) => setTimeout(r, 500)); // lượt bị huỷ của engine cũ dừng hẳn trước khi mở engine mới
    // Sửa prompt của workflow sau khi tạo session: lần chạy lại vẫn dùng bản trong snapshot.
    fs.appendFileSync(path.join(w.wf, 'prompts', 'implement.md'), '\nDÒNG MỚI SAU SNAPSHOT\n');
    const second = start(w, byCode(() => OK_FILES));
    expect(await second.settled(id)).toBe('failed:interrupted');
    await second.call('command', 'session.resume', { sessionId: id });
    expect(await second.settled(id)).toBe('waiting');
    expect(second.runs(id, 'code')).toEqual(['1:failed:interrupted', '2:passed']);
    expect(second.of('code')).toHaveLength(1);
    expect(second.of('code')[0]?.prompt).not.toContain('DÒNG MỚI SAU SNAPSHOT');
    expect(second.of('plan')).toEqual([]);
  });

  /** Đóng engine khi lượt thứ `n` của `step` đang treo rồi mở lại với `code` mới, resume; trả engine mới. */
  async function crashAt(w: World, first: Run, id: string, n: number, code: () => Plan, step = 'code'): Promise<Run> {
    await expect.poll(() => first.of(step).length, { timeout: 60_000 }).toBe(n);
    engines.splice(engines.indexOf(first.engine), 1);
    first.engine.close();
    await new Promise((r) => setTimeout(r, 500));
    const second = start(w, (s) => (s === step ? code() : {}));
    expect(await second.settled(id)).toBe('failed:interrupted');
    await second.call('command', 'session.resume', { sessionId: id });
    return second;
  }

  it('AC-06-38: crash khi lượt code đã ghi file → resume: agent nhận khối việc dở, rà lại không sửa gì → bước qua, commit và check chạy trên file đó', { timeout: T }, async () => {
    const w = world();
    const first = start(w, byCode(() => ({ ...OK_FILES, hang: true })));
    const id = await begin(w, first);
    const second = await crashAt(w, first, id, 1, () => ({}));
    expect(await second.settled(id)).toBe('waiting');
    expect(second.runs(id, 'code')).toEqual(['1:failed:interrupted', '2:passed']);
    expect(second.runs(id, 'test')).toEqual(['1:passed']);
    expect(second.of('code')[0]?.prompt).toContain('<data source="unfinished">\nok.txt\n</data>');
    const out = second.engine.services.db.prepare("SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'code' AND attempt = 2").get<{ o: string }>(id)?.o ?? '{}';
    expect((JSON.parse(out) as { filesChanged: string[] }).filesChanged).toEqual(['ok.txt']);
  });

  it('AC-06-38: vòng sửa bị ngắt khi chưa ghi gì, vòng trước đã commit → resume mà agent không sửa gì vẫn no_changes', { timeout: T }, async () => {
    const w = world();
    const first = start(w, byCode((n) => (n === 1 ? { files: { 'a.ts': 'export const a = 2;\n' } } : { hang: true })));
    const id = await begin(w, first);
    const second = await crashAt(w, first, id, 2, () => ({}));
    expect(await second.settled(id)).toBe('failed:step_failed');
    expect(second.runs(id, 'code')).toEqual(['1:passed', '2:failed:interrupted', '3:failed:no_changes']);
    expect(second.of('code')[0]?.prompt).not.toContain('source="unfinished"');
  });

  /** `implement-hai-buoc`: `code` xong (chưa commit), engine đóng giữa lượt đầu của `code2`; mở lại, agent không sửa gì thêm. */
  async function crashSecondWrite(first: Plan) {
    const w = world();
    const e = start(w, (step) => (step === 'code' ? OK_FILES : step === 'code2' ? { ...first, hang: true } : {}));
    const id = await begin(w, e, { workflowId: 'implement-hai-buoc' });
    return { id, e: await crashAt(w, e, id, 1, () => ({}), 'code2') };
  }

  it('AC-06-38 (T-06-59): hai bước ghi liền nhau chưa commit, bước sau bị ngắt khi chưa ghi gì → resume mà agent không sửa gì vẫn no_changes', { timeout: T }, async () => {
    const { id, e } = await crashSecondWrite({});
    expect(await e.settled(id)).toBe('failed:step_failed');
    expect(e.runs(id, 'code2')).toEqual(['1:failed:interrupted', '2:failed:no_changes']);
    expect(e.of('code2')[0]?.prompt).not.toContain('source="unfinished"');
  });

  it('AC-06-38 (T-06-59): hai bước ghi liền nhau chưa commit, bước sau bị ngắt khi ghi dở → resume chỉ tính file của bước sau', { timeout: T }, async () => {
    const { id, e } = await crashSecondWrite({ files: { 'hai.txt': 'x\n' } });
    expect(await e.settled(id)).toBe('waiting');
    expect(e.of('code2')[0]?.prompt).toContain('<data source="unfinished">\nhai.txt\n</data>');
    const out = e.engine.services.db.prepare("SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'code2' AND attempt = 2").get<{ o: string }>(id)?.o ?? '{}';
    expect((JSON.parse(out) as { filesChanged: string[] }).filesChanged).toEqual(['hai.txt']);
  });

  it('continue_session: check trượt → code tiếp phiên cũ → session_not_found → phiên mới kèm bàn giao → check qua', { timeout: T }, async () => {
    const w = world();
    const plan = (n: number): Plan => (n === 1 ? { files: { 'a.ts': 'export const a = 2;\n' } } : n === 2 ? { fail: 'session_not_found' } : OK_FILES);
    const e = start(w, byCode(plan));
    const id = await begin(w, e, { workflowId: 'implement-continue' });
    expect(await e.settled(id)).toBe('waiting');
    const code = e.of('code');
    expect(code.map((t) => [t.attempt, t.resume])).toEqual([[1, undefined], [2, 'sdk-2'], [2, undefined]]);
    expect(code[2]?.prompt).toContain('<data source="handoff">');
    expect(e.events(id, 'agent_handoff').map((x) => x['reason'])).toEqual(['session_not_found']);
    expect(e.runs(id, 'test')).toEqual(['1:failed:step_failed', '2:passed']);
  });

  /** Mỗi lượt code ghi một bản khác, để lần sửa nào cũng có commit. */
  const nth = byCode((n) => ({ files: { 'ok.txt': `bản ${n}\n` } }));

  it('T-09-19: yêu cầu sửa thay đổi 3 lần → mỗi lần agent nhận đúng nhận xét, commit và check chạy lại; duyệt → một PR ở commit cuối', { timeout: T }, async () => {
    const w = world();
    const e = start(w, nth);
    const id = await begin(w, e);
    expect(await e.settled(id)).toBe('waiting');
    for (const n of [1, 2, 3]) {
      expect(await e.decide(id, 'request_changes', `NHẬN XÉT ${n}`)).toBe('waiting');
      const prompts = e.of('code').map((t) => t.prompt);
      expect([prompts.length, prompts.at(-1)?.includes(`NHẬN XÉT ${n}`), prompts.at(-1)?.includes(`NHẬN XÉT ${n - 1}`)]).toEqual([n + 1, true, false]);
    }
    expect(e.prCreates).toEqual([]);
    expect(await e.approve(id)).toBe('succeeded');
    for (const s of ['code', 'commit', 'test']) expect(e.runs(id, s), s).toEqual([1, 2, 3, 4].map((n) => `${n}:passed`));
    expect([e.runs(id, 'plan'), e.runs(id, 'pr'), e.prCreates.length]).toEqual([['1:passed'], ['1:passed'], 1]);
    const branch = git(w.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n').find((r) => r !== 'refs/heads/main') ?? '';
    expect(git(w.bare, 'show', `${branch}:ok.txt`)).toBe('bản 4');
  });

  it('T-09-19: yêu cầu sửa lần thứ 4 → session dừng, chạy tiếp được: từ `code` kèm ghi chú, hoặc từ bước duyệt để duyệt bản hiện tại', { timeout: T }, async () => {
    const w = world();
    const e = start(w, nth);
    const id = await begin(w, e);
    await e.settled(id);
    for (const n of [1, 2, 3]) await e.decide(id, 'request_changes', `NHẬN XÉT ${n}`);
    expect(await e.decide(id, 'request_changes', 'NHẬN XÉT 4')).toBe('failed:step_failed');
    expect([e.of('code').length, e.prCreates.length]).toEqual([4, 0]);
    // Đúng những gì màn session dựa vào để báo "hết lượt yêu cầu sửa".
    const stop = async () => {
      const s = await e.call<{ currentStepId: string; resumable: boolean }>('query', 'session.get', { sessionId: id });
      const { items } = await e.call<{ items: { stepId: string; uses: string; state: string }[] }>('query', 'session.steps', { sessionId: id });
      return [s.currentStepId, s.resumable, items.find((i) => i.stepId === 'approve')];
    };
    expect(await stop()).toEqual(['approve', true, expect.objectContaining({ uses: 'approval', state: 'failed' })]);
    await e.call('command', 'session.resume', { sessionId: id, fromStepId: 'code', note: 'GHI CHÚ SỬA TIẾP' });
    expect(await e.settled(id)).toBe('waiting');
    expect(e.of('code').at(-1)?.prompt).toContain('GHI CHÚ SỬA TIẾP');
    // Lượt yêu cầu sửa không được tính lại từ đầu.
    expect(await e.decide(id, 'request_changes', 'NHẬN XÉT 5')).toBe('failed:step_failed');
    await e.call('command', 'session.resume', { sessionId: id });
    expect(await e.settled(id)).toBe('waiting');
    expect([await e.approve(id), e.of('code').length, e.prCreates.length]).toEqual(['succeeded', 5, 1]);
  });

  it('T-09-19 (INV-04): session tạo bằng `implement` bản cũ vẫn chạy bản cũ sau khi app có bản mới; bản mới có mã khác nên thẻ đã nhận phải nhận lại', { timeout: T }, async () => {
    const w = world();
    const file = path.join(w.wf, 'implement.yaml');
    const now = fs.readFileSync(file, 'utf8');
    const before = now.replace(', on_changes: code }', ' }').replace(/^ {2}- id: ghi-nho\n(?: {4}.*\n?)+/m, '');
    expect(before).not.toContain('- id: ghi-nho');
    fs.writeFileSync(file, before);
    const preview = async (e: Run) => (await e.call<{ workflow: { hash: string } }>('query', 'workflow.preview', { id: 'implement' })).workflow.hash;
    const first = start(w, nth);
    const id = await begin(w, first);
    expect(await first.settled(id)).toBe('waiting');
    const old = await preview(first);
    engines.splice(engines.indexOf(first.engine), 1);
    first.engine.close();
    fs.writeFileSync(file, now);
    const second = start(w, nth);
    expect(await preview(second)).not.toBe(old);
    const card = second.engine.services.db.prepare('SELECT payload_json AS p FROM approvals WHERE session_id = ?').get<{ p: string }>(id)?.p ?? '{}';
    expect(JSON.parse(card)).toMatchObject({ onChanges: null });
    expect([await second.approve(id), second.prCreates.length]).toEqual(['succeeded', 1]);
    // T-15-41: session tạo từ trước không tự có thêm bước ghi nhớ.
    expect([second.runs(id, 'ghi-nho'), second.of('ghi-nho')]).toEqual([[], []]);
  });
});
