// T-14-11: Jev nối vào engine thật (router, project + ràng buộc nhóm từ git thật, DB trên đĩa). Mạng luôn bị thay bằng mock:
// `net.calls()` là số request rời máy. Bước `decide` của test hỏi qua `ctx.decide` (step thật ở T-14-08).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput, AuditKeyring, DecisionAsk, DecisionOutcome, DecisionProvider, StepResult } from '@aidev/contracts';
import { createNetworkMock, type NetworkAnswer, type NetworkRequest } from '@aidev/decision-fake';
import { createProviderRegistry, runtimeOf, type StepType } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDecisions, defaultEngineGit, type Engine, fakeDecisionProvider, jevKeyEnv, startEngine } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
/** Khoá giả dựng lúc chạy, không khớp mẫu secret nào của bộ che: lọt ra đâu là thấy ở đó. */
const KEY = ['khoa', 'gia', 'Zq8'.repeat(9)].join('.');
const KEY2 = `aiml.${KEY}`;
const QUESTION = { type: 'choice', instructions: 'What kind of change?', options: { bugfix: null, feature: null, docs: null } };
const DENY = 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n';

const engines: Engine[] = [];
const cleanups: (() => void)[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  cleanups.splice(0).forEach((f) => f());
  vi.unstubAllEnvs();
});

type Res<T> = { ok: boolean; output: T; error?: { code: string; reason?: string } };
type Ask = (a?: Partial<DecisionAsk>) => Promise<DecisionOutcome>;
type Run = (ask: Ask, ctx: Parameters<StepType['run']>[0]) => Promise<StepResult | undefined>;
const once: Run = async (ask) => (await ask(), undefined);

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const repo = (projectYaml: string): string => path.join(fixture('aidev jev ', projectYaml, (root) => {
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(path.join(upstream, '.aidev'), { recursive: true });
  git(upstream, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(upstream, '.aidev', 'project.yaml'), projectYaml);
  git(upstream, 'add', '-A');
  git(upstream, 'commit', '-q', '-m', 'một');
  git(root, 'clone', '-q', upstream, 'work');
}), 'work');

/** Jev trả lời mọi câu `choice`: `docs` với xác suất `p`. */
const jevReply = (model: string, p = 0.9) => (r: NetworkRequest): NetworkAnswer => {
  if (r.method === 'GET') return { status: 200, body: { data: [] } };
  const { questions } = JSON.parse(r.body ?? '{}') as { questions: Record<string, { criteria: Record<string, unknown> }> };
  const answers = Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, {
    type: 'choice', choice: 'docs', confidence: p, probabilities: Object.fromEntries(Object.keys(q.criteria).map((l) => [l, l === 'docs' ? p : (1 - p) / 3])),
  }]));
  return { status: 200, body: { model, answers, usage: { input_tokens: 300, output_tokens: 61 } } };
};

interface Opts {
  env?: Record<string, string>;
  route?: (r: NetworkRequest) => NetworkAnswer;
  projectYaml?: string;
  provider?: DecisionProvider;
  /** Bước `after` hỏng lần đầu → session `failed`, resume được. */
  failAfter?: boolean;
}

function mockNet(o: Opts) {
  const net = createNetworkMock({ route: o.route ?? jevReply('jev-1.14.0') });
  cleanups.push(net.install());
  vi.stubEnv('TYPESAFE_API_KEY', '');
  vi.stubEnv('AIMLAPI_API_KEY', '');
  for (const [k, v] of Object.entries(o.env ?? {})) vi.stubEnv(k, v);
  return net;
}

/** Thay step `decide` / `input` của engine: `decide` gọi `run`, `input` chỉ passed (hoặc hỏng một lần). */
function fakeSteps(engine: Engine, run: Run, outcomes: DecisionOutcome[], failAfter: boolean): void {
  const rt = runtimeOf(engine.services);
  if (!rt) throw new Error('chưa gắn runtime');
  let broken = failAfter;
  const defaults = { timeoutMin: 1, resumable: true, writes: false };
  const passed: StepResult = { status: 'passed', output: {} };
  const fakes: Record<string, StepType> = {
    decide: {
      id: 'decide', parseConfig: (raw) => raw, defaults,
      run: async (ctx) => (await run(async (a) => {
        const out = await ctx.decide.ask({
          point: 'step:triage', state: [{ title: 'Task', text: ctx.session.request ?? '' }], rule: { threshold: 0.8, labels: ['bugfix', 'feature', 'docs', 'other'] },
          question: { type: 'choice', instructions: QUESTION.instructions, criteria: QUESTION.options }, onUncertain: { default: 'feature' }, ...a,
        }, ctx.signal);
        outcomes.push(out);
        return out;
      }, ctx)) ?? passed,
    },
    input: {
      id: 'input', parseConfig: (raw) => raw, defaults,
      run: () => Promise.resolve(broken ? ((broken = false), { status: 'failed', reason: 'step_failed', findings: [] }) : passed),
    },
  };
  const { steps } = rt;
  rt.steps = { get: (id) => fakes[id] ?? steps.get(id) };
}

async function boot(run: Run = once, o: Opts = {}) {
  const net = mockNet(o);
  const home = tempHome();
  const errors: unknown[] = [];
  const real = defaultEngineGit(home, (e) => errors.push(e));
  if (!real) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(workflowsDir, 'triage.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'triage', title: 'Triage', input: { request: 'required' },
    steps: [
      { id: 'triage', uses: 'decide', with: { state: '{{session.request}}', question: QUESTION, on_uncertain: 'human' } },
      { id: 'after', uses: 'input', with: { question: 'x', schema: { a: { type: 'string' } } } },
    ],
  }));
  const engine = startEngine({
    aidevHome: home, keyring: RING, providers: createProviderRegistry(), git: { ...real, gh: null }, workflowsDir, hiddenWorkflows: [],
    onError: (e) => errors.push(e), ...(o.provider ? { decisionProvider: o.provider } : {}),
  });
  engines.push(engine);
  const { db } = engine.services;
  const outcomes: DecisionOutcome[] = [];
  const responses: unknown[] = [];
  fakeSteps(engine, run, outcomes, o.failAfter === true);

  let seq = 0;
  const call = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<Res<T>> => {
    const res = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as unknown as Res<T>;
    responses.push(res);
    return res;
  };
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await call<T>(kind, name, input);
    expect(r.error, name).toBeUndefined();
    return r.output;
  };
  const { project } = await ok<{ project: { id: string } }>('command', 'project.register', { path: repo(o.projectYaml ?? 'schema: aidev/project@1\n') });
  const jev = (mode: 'on' | 'off', shadow = false) => ok('command', 'project.update', { projectId: project.id, settings: { decisions: { mode, shadow } } });
  const ended = (id: string, states = ['succeeded', 'failed']) =>
    vi.waitFor(() => {
      const s = db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state ?? '';
      expect(states).toContain(s);
      return s;
    }, { timeout: 30_000, interval: 20 });
  return {
    engine, db, home, errors, net, outcomes, responses, call, ok, jev, ended, projectId: project.id,
    rows: () => db.prepare('SELECT * FROM decisions ORDER BY id').all<Record<string, unknown>>(),
    async session(states?: string[]) {
      const { session } = await ok<{ session: { id: string } }>('command', 'session.create', { workflowId: 'triage', projectId: project.id, request: 'sửa README' });
      await ended(session.id, states);
      return session.id;
    },
  };
}

/** Mọi byte trong thư mục (DB, WAL, log, file state). */
const dirText = (dir: string): string =>
  fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name)).toString('utf8')).join('\n');

describe('engine-host nối Jev (T-14-11)', () => {
  it('INV-12: project bật + có khoá → một request, bản ghi jev, file state; khoá không có trong DB, file, log, event, câu trả lời API', async () => {
    const e = await boot(once, { env: { TYPESAFE_API_KEY: KEY } });
    await e.jev('on');
    const id = await e.session();
    expect(e.net.calls('api.typesafe.ai')).toBe(1);
    expect(e.net.requests[0]?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(e.outcomes).toMatchObject([{ kind: 'decided', label: 'docs', source: 'jev' }]);
    const [row] = e.rows();
    expect(row).toMatchObject({ session_id: id, source: 'jev', provider: 'jev', profile: 'typesafe', model: 'jev-1.14.0', label: 'docs' });
    expect(fs.existsSync(path.join(e.home, String(row?.['state_path'])))).toBe(true);
    await e.ok('query', 'decisions.status', {});
    await e.ok('command', 'decision.test', { state: 'x', question: QUESTION });
    await e.ok('query', 'decisions.list', {});
    // T-03-17: "Xem state đã gửi" đọc đúng file engine vừa ghi.
    expect((await e.ok<ApiOutput<'decisions.get'>>('query', 'decisions.get', { id: row?.['id'] })).state).toContain('sửa README');
    await e.ok('query', 'settings.get', {});
    await e.ok('query', 'session.get', { sessionId: id });
    expect(e.net.calls()).toBe(3);
    expect(e.errors).toEqual([]);
    e.engine.close();
    expect(dirText(e.home)).toContain('jev-1.14.0');
    expect(JSON.stringify([e.responses, e.outcomes]) + dirText(e.home)).not.toContain(KEY);
  }, 60_000);

  it('INV-12: provider chép khoá vào body lỗi → khoá không vào bản ghi, API, file, event', async () => {
    const route = (r: NetworkRequest): NetworkAnswer => ({ status: 400, headers: { 'x-request-id': 'r1' }, body: { detail: { message: `bad ${r.headers['authorization']} ${KEY}` } } });
    const e = await boot(once, { env: { TYPESAFE_API_KEY: KEY }, route });
    await e.jev('on');
    await e.session();
    const t = await e.ok('command', 'decision.test', { state: 'x', question: { type: 'noul', instructions: 'Q?' } });
    expect(t).toMatchObject({ status: 'error', error: { code: 'invalid', status: 400, requestId: 'r1' } });
    const { items } = await e.ok<ApiOutput<'decisions.list'>>('query', 'decisions.list', {});
    expect(items).toMatchObject([{ cause: 'error', error: { code: 'invalid', status: 400, requestId: 'r1' } }]);
    e.engine.close();
    expect(JSON.stringify([e.responses, e.outcomes, e.errors.map(String)]) + dirText(e.home)).not.toContain(KEY);
  }, 60_000);

  it.each<[string, Opts, 'on' | 'off', string]>([
    ['AC-14-04 (engine): thiếu khoá', {}, 'on', 'error'],
    ['AC-14-06, INV-17: project tắt Jev', { env: { TYPESAFE_API_KEY: KEY } }, 'off', 'disabled'],
    ['INV-17: nhóm cấm (restrict.decisions: deny)', { env: { TYPESAFE_API_KEY: KEY }, projectYaml: DENY }, 'on', 'disabled'],
  ])('%s → không có request nào, bước đi on_uncertain, session không lỗi', async (_n, o, mode, cause) => {
    const e = await boot(once, o);
    if (o.projectYaml) {
      // Settings khoá không cho bật: ghi thẳng DB, như project đã bật Jev từ trước khi nhóm cấm.
      expect((await e.call('command', 'project.update', { projectId: e.projectId, settings: { decisions: { mode: 'on' } } })).ok).toBe(false);
      const row = e.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(e.projectId);
      const meta = JSON.parse(row?.s ?? '{}') as { settings: object };
      meta.settings = { ...meta.settings, decisions: { mode: 'on', shadow: false } };
      e.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), e.projectId);
    } else await e.jev(mode);
    const id = await e.session();
    expect(await e.ended(id)).toBe('succeeded');
    expect(e.outcomes).toMatchObject([{ kind: 'decided', label: 'feature', source: 'default', cause }]);
    expect(e.rows()).toMatchObject([{ source: 'default', cause, input_tokens: null }]);
    expect(e.net.calls()).toBe(0);
    // Xem trước báo đúng trạng thái đang áp (T-02-07).
    const preview = await e.ok('query', 'workflow.preview', { id: 'triage', projectId: e.projectId });
    expect(preview).toMatchObject({ decisions: mode === 'on' && !o.projectYaml ? 'on' : 'off' });
  }, 60_000);

  it('INV-17: snapshot không biết ràng buộc nhóm → coi như cấm, không gửi', async () => {
    const at: { db?: Awaited<ReturnType<typeof boot>>['db'] } = {};
    const point = (hash: string, id: string) => at.db?.prepare('UPDATE sessions SET workflow_snapshot = ? WHERE id = ?').run(hash, id);
    const e = await boot(async (ask, ctx) => {
      const { id } = ctx.session;
      const hash = at.db?.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(id)?.h ?? '';
      // Bản sao không có `policy_json` (ràng buộc nhóm), như snapshot cũ; trả lại snapshot thật sau khi hỏi.
      const cols = at.db?.prepare("SELECT name FROM pragma_table_info('workflow_snapshots')").all<{ name: string }>().map((c) => c.name) ?? [];
      const pick = cols.map((c) => (c === 'hash' ? "'cu'" : c === 'policy_json' ? 'NULL' : c)).join(', ');
      at.db?.prepare(`INSERT INTO workflow_snapshots (${cols.join(', ')}) SELECT ${pick} FROM workflow_snapshots WHERE hash = ?`).run(hash);
      point('cu', id);
      await ask();
      point(hash, id);
      return undefined;
    }, { env: { TYPESAFE_API_KEY: KEY } });
    at.db = e.db;
    await e.jev('on');
    await e.session();
    expect(e.outcomes).toMatchObject([{ source: 'default', cause: 'disabled' }]);
    expect(e.net.calls()).toBe(0);
  }, 60_000);

  it('INV-17: tắt Jev khi session đang chạy → lần hỏi sau không gửi; Xem trước báo shadow', async () => {
    let off: () => Promise<unknown> = () => Promise.resolve();
    const e = await boot(async (ask) => {
      await ask();
      await off();
      await ask({ state: [{ title: 'Task', text: 'câu khác' }] });
      return undefined;
    }, { env: { TYPESAFE_API_KEY: KEY } });
    off = () => e.jev('off');
    await e.jev('on', true);
    expect(await e.ok('query', 'workflow.preview', { id: 'triage', projectId: e.projectId })).toMatchObject({ decisions: 'shadow' });
    await e.jev('on');
    await e.session();
    expect(e.outcomes).toMatchObject([{ source: 'jev' }, { source: 'default', cause: 'disabled' }]);
    expect(e.net.calls()).toBe(1);
  }, 60_000);

  it('INV-16: hỏi người qua thẻ decision → input.submit ghi dòng human (recordHuman nối vào service-review)', async () => {
    const e = await boot(async (ask, ctx) => {
      const o = await ask({ onUncertain: 'human' });
      if (o.kind !== 'escalate_human') throw new Error('phải hỏi người');
      const options = ['bugfix', 'feature', 'docs', 'other'].map((label) => ({ label, probability: null }));
      return ctx.human.requestInput({ kind: 'decision', question: 'Loại nào?', schema: {}, payload: { decisionId: o.pendingId, point: 'step:triage', options } });
    }, { env: { TYPESAFE_API_KEY: KEY }, route: jevReply('jev-1.14.0', 0.5) });
    await e.jev('on');
    const id = await e.session(['waiting']);
    const approvalId = e.db.prepare('SELECT id FROM approvals').get<{ id: string }>()?.id;
    await e.ok('command', 'input.submit', { approvalId, values: { choice: 'bugfix' } });
    expect(await e.ended(id)).toBe('succeeded');
    expect(e.rows()).toMatchObject([{ source: 'jev', cause: 'uncertain', label: null }, { source: 'human', cause: null, label: 'bugfix' }]);
  }, 60_000);

  it('R3, R18: aimlapi trả tên model khác tên ghim → bản ghi giữ model thực tế, resume dùng memo; khoá TypeSafe không gửi sang host khác', async () => {
    const e = await boot(once, { env: { TYPESAFE_API_KEY: KEY, AIMLAPI_API_KEY: KEY2 }, failAfter: true });
    await e.ok('command', 'settings.update', { decisions: { profile: 'aimlapi', model: 'typesafe/jev-1.14' } });
    await e.jev('on');
    const id = await e.session();
    expect(e.net.requests.map((r) => [new URL(r.url).host, r.headers['authorization']])).toEqual([['api.aimlapi.com', `Bearer ${KEY2}`]]);
    expect(JSON.parse(e.net.requests[0]?.body ?? '')).toMatchObject({ model: 'typesafe/jev-1.14' });
    await e.ok('command', 'session.resume', { sessionId: id, fromStepId: 'triage' });
    expect(await e.ended(id, ['succeeded'])).toBe('succeeded');
    expect(e.net.calls()).toBe(1);
    expect(e.rows()).toMatchObject([{ source: 'jev', profile: 'aimlapi', model: 'jev-1.14.0' }, { source: 'memo', model: 'jev-1.14.0', label: 'docs' }]);
  }, 60_000);

  it('jevKeyEnv: aimlapi + tên mặc định của TypeSafe → biến của aimlapi; tên người dùng đặt giữ nguyên', () => {
    expect(jevKeyEnv({ profile: 'aimlapi', keyEnv: 'TYPESAFE_API_KEY' })).toBe('AIMLAPI_API_KEY');
    expect(jevKeyEnv({ profile: 'aimlapi', keyEnv: 'MY_KEY' })).toBe('MY_KEY');
    expect(jevKeyEnv({ profile: 'typesafe', keyEnv: 'TYPESAFE_API_KEY' })).toBe('TYPESAFE_API_KEY');
  });
});

describe('decision.test, decisions.status, decisions.list (T-14-11)', () => {
  it('R21: decision.test gửi đúng một request, state đã che, model ghim hoặc latest; không ghi bản ghi, event hay file', async () => {
    const e = await boot(once, { env: { TYPESAFE_API_KEY: KEY } });
    const events = () => e.db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n;
    const before = events();
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const a = await e.ok<{ probabilities: object }>('command', 'decision.test', { state: `dùng ${token}`, question: QUESTION, threshold: 0.85 });
    expect(a).toMatchObject({
      status: 'answered', model: 'jev-1.14.0', outcome: 'accept', label: 'docs', confidence: 0.9, score: null, usage: { inputTokens: 300, outputTokens: 61 }, truncated: false,
    });
    expect(Object.keys(a.probabilities).sort()).toEqual(['bugfix', 'docs', 'feature', 'other']);
    const b = await e.ok('command', 'decision.test', { state: 'x', question: { ...QUESTION, other: false }, threshold: 0.95, model: 'latest' });
    expect(b).toMatchObject({ status: 'answered', outcome: 'uncertain', label: null });
    const sent = e.net.requests.map((r) => JSON.parse(r.body ?? '') as { model: string; state: string; questions: { test: { criteria: object } } });
    expect(sent.map((s) => s.model)).toEqual(['jev-1.14.0', 'jev-latest']);
    expect(sent[0]?.state).not.toContain(token);
    expect(Object.keys(sent[1]?.questions.test.criteria ?? {}).sort()).toEqual(['bugfix', 'docs', 'feature']);
    expect(e.rows()).toEqual([]);
    expect(events()).toBe(before);
    expect(fs.existsSync(path.join(e.home, 'sessions'))).toBe(false);
  }, 60_000);

  it('decision.test: thiếu khoá → lỗi auth, không gửi gì; treo → timeout theo cài đặt', async () => {
    const none = await boot();
    expect(await none.ok('command', 'decision.test', { state: 'x', question: QUESTION })).toMatchObject({ status: 'error', error: { code: 'auth', status: null } });
    expect(none.net.calls()).toBe(0);
    const hang = await boot(once, { env: { TYPESAFE_API_KEY: KEY }, route: () => 'hang' });
    await hang.ok('command', 'settings.update', { decisions: { timeoutMs: 5000 } });
    const started = Date.now();
    expect(await hang.ok('command', 'decision.test', { state: 'x', question: QUESTION })).toMatchObject({ status: 'error', error: { code: 'timeout' } });
    expect(Date.now() - started).toBeLessThan(13_000); // 5 s đã đặt, không phải 15 s mặc định
  }, 60_000);

  it('INV-15: decision.test nhận nhãn ngoài tập phương án → lỗi internal, không trả nhãn đó', async () => {
    const { manifest } = await fakeDecisionProvider();
    const provider: DecisionProvider = {
      manifest, status: () => Promise.resolve({ state: 'ok' }),
      ask: () => Promise.resolve({
        model: 'm', answers: { test: { type: 'choice', choice: 'approve', probabilities: { approve: 1 }, confidence: 1 } }, usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 1,
      }),
    };
    const e = await boot(once, { provider });
    expect(await e.ok('command', 'decision.test', { state: 'x', question: QUESTION })).toMatchObject({ status: 'error', error: { code: 'internal' } });
  }, 60_000);

  it.each<[string, Opts, string, number]>([
    ['AC-14-04: chưa có khoá', {}, 'missing', 0],
    ['khoá sai', { env: { TYPESAFE_API_KEY: KEY }, route: () => ({ status: 401 }) }, 'invalid', 1],
    ['máy chủ lỗi', { env: { TYPESAFE_API_KEY: KEY }, route: () => ({ status: 503 }) }, 'unreachable', 1],
    ['mất mạng', { env: { TYPESAFE_API_KEY: KEY }, route: () => undefined }, 'unreachable', 1],
    ['khoá đúng', { env: { TYPESAFE_API_KEY: KEY } }, 'ok', 1],
  ])('decisions.status — %s; chỉ GET, không tốn token', async (_n, o, key, calls) => {
    const e = await boot(once, o);
    const s = await e.ok<ApiOutput<'decisions.status'>>('query', 'decisions.status', {});
    expect(s).toMatchObject({ provider: 'jev', profile: 'typesafe', keyEnv: 'TYPESAFE_API_KEY', model: 'jev-1.14.0', key, usageDay: { calls: 0 }, usageMonth: { calls: 0 } });
    expect(s.points).toHaveLength(9);
    expect(s.points[0]).toEqual({ point: 'approval.scope_drift', threshold: 0.7, mode: 'active', auto30d: 0, escalated30d: 0 });
    expect(e.net.requests.map((r) => r.method)).toEqual(Array(calls).fill('GET'));
  }, 60_000);

  it('INV-11: decisions.list phân trang mới nhất trước, lọc session / điểm; decisions.status cộng ngày, tháng và 30 ngày theo điểm', async () => {
    const e = await boot();
    const [s1, s2] = [await e.session(), await e.session()];
    e.db.prepare('DELETE FROM decisions').run();
    const now = e.engine.services.now();
    const d = new Date(now);
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const month = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const day = 86_400_000;
    type New = { s?: string; point?: string; at?: number; source?: string; cause?: string; latency?: number | null; code?: string; status?: number };
    const add = (n: number, r: New) =>
      e.db.prepare(`INSERT INTO decisions (id, session_id, point, question_hash, question_json, source, cause, latency_ms, input_tokens, output_tokens, error_code, error_status, created_at)
        VALUES (?, ?, ?, 'h', '{}', ?, ?, ?, 10, 2, ?, ?, ?)`)
        .run(`01JF000000000000000000000${n}`, r.s ?? s1, r.point ?? 'approval.scope_drift', r.source ?? 'jev', r.cause ?? null, r.latency === undefined ? 5 : r.latency, r.code ?? null, r.status ?? null, r.at ?? today);
    add(1, { at: month - 1 });
    add(2, {});
    add(3, { cause: 'uncertain', source: 'default' });
    add(4, { source: 'memo', latency: null });
    add(5, { source: 'human', latency: null });
    add(6, { cause: 'error', source: 'default', code: 'auth' }); // chưa có khoá: chưa gửi gì
    add(7, { cause: 'error', source: 'default', code: 'auth', status: 401, point: 'step:triage', s: s2 });
    add(8, { at: now - 31 * day, point: 'review.same_finding' });
    const s = await e.ok<ApiOutput<'decisions.status'>>('query', 'decisions.status', {});
    expect(s.usageDay).toEqual({ calls: 3, inputTokens: 30, outputTokens: 6 });
    expect(s.usageMonth).toEqual({ calls: 3, inputTokens: 30, outputTokens: 6 });
    const recent = month - 1 >= now - 30 * day ? 1 : 0;
    expect(s.points.find((p) => p.point === 'approval.scope_drift')).toMatchObject({ auto30d: 2 + recent, escalated30d: 2 });
    expect(s.points.find((p) => p.point === 'review.same_finding')).toMatchObject({ auto30d: 0, escalated30d: 0 });

    type Page = ApiOutput<'decisions.list'>;
    const last = (p: Page) => p.items.map((x) => x.id.slice(-1)).join('');
    const p1 = await e.ok<Page>('query', 'decisions.list', { limit: 5 });
    expect([last(p1), p1.nextCursor?.slice(-1)]).toEqual(['87654', '4']);
    const p2 = await e.ok<Page>('query', 'decisions.list', { limit: 5, cursor: p1.nextCursor });
    expect([last(p2), p2.nextCursor]).toEqual(['321', null]);
    expect(last(await e.ok<Page>('query', 'decisions.list', { sessionId: s2 }))).toBe('7');
    expect(last(await e.ok<Page>('query', 'decisions.list', { point: 'review.same_finding' }))).toBe('8');
    expect((await e.call('query', 'decisions.list', { limit: 501 })).error?.code).toBe('invalid_input');
  }, 60_000);
});

describe('dọn file state lúc khởi động, provider giả (T-14-11)', () => {
  it('engine khởi động dọn file mồ côi có từ trước ở nền; file mới hơn mốc giữ lại', async () => {
    const home = tempHome();
    const dir = path.join(home, 'sessions', 's1', 'decisions');
    fs.mkdirSync(dir, { recursive: true });
    const file = (name: string, ageMs: number) => {
      const f = path.join(dir, name);
      fs.writeFileSync(f, '{}');
      fs.utimesSync(f, new Date(Date.now() - ageMs), new Date(Date.now() - ageMs));
      return f;
    };
    const old = file('old.json', 60_000);
    const fresh = file('fresh.json', -60_000);
    // Đồng hồ của engine lệch không làm xoá nhầm: mốc cùng đồng hồ với mtime.
    engines.push(startEngine({ aidevHome: home, keyring: null, dbFile: ':memory:', now: () => Date.now() + 3_600_000 }));
    expect(fs.existsSync(old)).toBe(true);
    await vi.waitFor(() => expect(fs.existsSync(old)).toBe(false), { timeout: 10_000 });
    expect(fs.existsSync(fresh)).toBe(true);
  });

  it('dọn lỗi → onError, không ném; lỗi sau khi engine đã tắt thì bỏ qua', async () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, 'sessions', 's1', 'decisions'), { recursive: true });
    fs.writeFileSync(path.join(home, 'sessions', 's1', 'decisions', 'a.json'), '{}');
    const engine = startEngine({ aidevHome: tempHome(), keyring: null, dbFile: ':memory:' });
    engines.push(engine);
    const errors: unknown[] = [];
    const provider = await fakeDecisionProvider();
    const prepare = () => {
      throw new Error('DB hỏng');
    };
    const start = () => createDecisions({ services: { ...engine.services, db: { prepare } as never }, aidevHome: home, diagnostics: {}, provider, onError: (x) => errors.push(x) }).start();
    start()();
    await new Promise((r) => setTimeout(r, 200));
    expect(errors).toEqual([]);
    start();
    await vi.waitFor(() => expect(errors.map(String)).toEqual(['Error: DB hỏng']), { timeout: 10_000 });
  });

  it('decisionProvider: fakeDecisionProvider() thay Jev thật → không có request nào dù có khoá', async () => {
    const provider = await fakeDecisionProvider({ byQuestion: { triage: { label: 'bugfix', p: 0.9 }, test: { label: 'docs', p: 0.9 } } });
    const e = await boot(once, { env: { TYPESAFE_API_KEY: KEY }, provider });
    await e.jev('on');
    await e.session();
    expect(e.outcomes).toMatchObject([{ label: 'bugfix', source: 'jev' }]);
    for (const model of ['pinned', 'latest']) {
      expect(await e.ok('command', 'decision.test', { state: 'x', question: QUESTION, model })).toMatchObject({ status: 'answered', label: 'docs' });
    }
    expect(await e.ok('query', 'decisions.status', {})).toMatchObject({ provider: 'fake', key: 'ok' });
    expect(e.net.calls()).toBe(0);
  }, 60_000);
});
