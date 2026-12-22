// T-14-13: `aidev-cli run` với workflow fixture có bước `decide` (`fixtures/workflows/triage.yaml`), đi mọi nhánh của quyết định Jev
// (tiêu chí thoát 4, phần quyết định). Lệnh CLI thật trên engine thật (git, DB, lõi, `service-decisions`), agent là provider giả.
// Nhánh trả lời dùng `decision-fake`; nhánh nói về request (khoá sai, thiếu khoá, tắt Jev) dùng adapter Jev thật với `fetch` bị thay,
// nên không test nào ra mạng. Việc của người (nhập thẻ, tắt Jev, chạy lại từ bước cũ) đi qua Engine API như UI.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngineClient, type ClientMessage, type DecisionProvider, type EngineClient } from '@aidev/contracts';
import { createProviders, defaultEngineGit, type Engine, fakeDecisionProvider, runningAgentStep, startEngine } from '@aidev/engine-host';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_AGENT_SETTINGS } from '../src/engine.ts';
import { EXIT_FAILED, EXIT_OK, runCli } from '../src/index.ts';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'workflows', 'triage.yaml');
const KEY = 'khoa-gia-cho-test';
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((f) => f());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function tmp(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
  return d;
}

/** Repo có remote cục bộ; mọi lệnh git có danh tính riêng (máy CI không có `user.name` toàn cục). */
function repo(): string {
  const root = tmp('aidev cli jev ');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'ignore' });
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(upstream);
  git(upstream, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(upstream, 'README.md'), 'x\n');
  git(upstream, 'add', '-A');
  git(upstream, 'commit', '-q', '-m', 'một');
  git(root, 'clone', '-q', upstream, 'work');
  return path.join(root, 'work');
}

/** Fixture + hai bản chỉ khác `on_uncertain`; `burst`: 24 câu theo `default` rồi `gate` theo `fail` = 25 lần hỏi mỗi lượt chạy. */
function workflows(): string {
  const dir = tmp('aidev wf ');
  const text = fs.readFileSync(FIXTURE, 'utf8');
  const variant = (id: string, on: string) =>
    fs.writeFileSync(path.join(dir, `${id}.yaml`), text.replace('id: triage\n', `id: ${id}\n`).replace('on_uncertain: human', `on_uncertain: ${on}`));
  fs.writeFileSync(path.join(dir, 'triage.yaml'), text);
  variant('triage-default', '{ default: feature }');
  variant('triage-fail', 'fail');
  const ask = (id: string, on_uncertain: unknown) =>
    ({ id, uses: 'decide', with: { state: '{{session.request}}', question: { type: 'noul', instructions: `Câu ${id}?` }, on_uncertain } });
  fs.writeFileSync(path.join(dir, 'burst.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'burst', title: 'Burst', input: { request: 'required' },
    steps: [...Array.from({ length: 24 }, (_, i) => ask(`q${i + 1}`, { default: 'no' })), ask('gate', 'fail')],
  }));
  return dir;
}

/** Client Engine API trong bộ nhớ, message đi qua structuredClone như `startCliEngine`. */
function clientOf(engine: Engine): EngineClient {
  const toServer = new Set<(m: unknown) => void>();
  const toClient = new Set<(m: unknown) => void>();
  const post = (set: Set<(m: unknown) => void>, m: unknown) => {
    const copy = structuredClone(m);
    queueMicrotask(() => set.forEach((h) => h(copy)));
  };
  const off = engine.connect({ send: (m) => post(toClient, m), onMessage: (h) => (toServer.add(h), () => void toServer.delete(h)) });
  const api = createEngineClient({ send: (m: ClientMessage) => post(toServer, m), onMessage: (h) => (toClient.add(h), () => void toClient.delete(h)) }, {});
  cleanups.push(() => (api.dispose(), off(), engine.close()));
  return api;
}

type Row = { source: string; cause: string | null; label: string | null; answer: string | null; error: string | null; status: number | null; model: string | null };

/** `provider` vắng = adapter Jev thật (mạng phải bị thay trước). */
async function boot(provider?: DecisionProvider) {
  const home = tmp('aidev cli home ');
  const errors: unknown[] = [];
  const git = defaultEngineGit(home, (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const late: { engine?: Engine } = {};
  /** Bước agent phải hỏng ở lượt kế tiếp (một lần). */
  const agent = { failNext: false };
  const providers = await createProviders({
    e2e: true, fakeOnly: true, resourcesPath: '', isPackaged: false,
    fakeScript: (input) => {
      const step = late.engine ? runningAgentStep(late.engine.services.db, input.cwd)?.stepId : undefined;
      if (agent.failNext) {
        agent.failNext = false;
        return [{ kind: 'event', event: { type: 'error', code: 'internal', message: 'hỏng giả', retryable: false } }];
      }
      return [{ kind: 'event', event: { type: 'done', sdkSessionId: 's', finalText: `agent chạy ${step}` } }];
    },
  });
  const engine = startEngine({
    aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, providers,
    git: { ...git, gh: null }, workflowsDir: workflows(), hiddenWorkflows: [], onError: (e) => errors.push(e), ...(provider ? { decisionProvider: provider } : {}),
  });
  late.engine = engine;
  const api = clientOf(engine);
  await api.call('settings.update', FAKE_AGENT_SETTINGS);
  const root = repo();
  const { project } = await api.call('project.register', { path: root });
  const { db } = engine.services;
  const cli = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(argv, api, { out: (l) => out.push(l), err: (l) => err.push(l), sleep: () => new Promise((r) => setTimeout(r, 20)) });
    expect(err.filter((l) => l.includes('"error"'))).toEqual([]);
    const last = JSON.parse(err.at(-1) ?? '{}') as { session: string; state: string; stateReason: string | null; waitingFor: string | null };
    return { code, out, ...last };
  };
  return {
    api, agent, errors, cli, root,
    run: (workflow: string) => cli('run', workflow, '--project', root, '--request', 'sửa README'),
    jev: (mode: 'on' | 'off', shadow = false) => api.call('project.update', { projectId: project.id, settings: { decisions: { mode, shadow } } }),
    rows: (id: string) => db.prepare(`SELECT source, cause, label, answer_json AS answer, error_code AS error, error_status AS status, model FROM decisions WHERE session_id = ? ORDER BY id`).all<Row>(id),
    /** Kiểu và cause của event quyết định trong session. */
    events: (id: string) => db.prepare(`SELECT type, json_extract(payload_json, '$.cause') AS cause FROM events WHERE session_id = ? AND type LIKE 'decision_%' ORDER BY id`).all<{ type: string; cause: string | null }>(id),
    /** Nhánh đã chạy: các bước agent `passed`. */
    ran: (id: string) => db.prepare(`SELECT step_id AS s FROM step_runs WHERE session_id = ? AND state = 'passed' AND step_id LIKE 'do-%'`).all<{ s: string }>(id).map((r) => r.s),
    card: (id: string) => db.prepare(`SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'`).get<{ id: string }>(id)?.id ?? '',
  };
}

/** `decision-fake` đổi được câu trả lời giữa các lần chạy, đếm số lần được hỏi. */
async function fakeJev() {
  const at = { fake: await fakeDecisionProvider() };
  const ask = vi.fn<DecisionProvider['ask']>((req, signal) => at.fake.ask(req, signal));
  return {
    provider: { manifest: at.fake.manifest, status: () => at.fake.status(), ask } satisfies DecisionProvider,
    ask,
    async says(p: number) {
      at.fake = await fakeDecisionProvider({ byQuestion: { kind: { label: 'docs', p } } });
      ask.mockClear();
    },
    /** Mọi lần hỏi đều lỗi: lượt vẫn tính vào ngân sách, và không có câu trả lời để memo. */
    async breaks() {
      at.fake = await fakeDecisionProvider({ script: Array.from({ length: 100 }, () => ({ error: 'internal' as const })) });
      ask.mockClear();
    },
  };
}

describe('aidev-cli run với bước decide (T-14-13)', () => {
  it('AC-14-01, AC-14-08 (kịch bản): jev, memo khi chạy lại, human, default, fail, shadow → đúng nhánh `when`, đúng mã thoát', async () => {
    const jev = await fakeJev();
    const e = await boot(jev.provider);
    await e.jev('on');

    // jev, rồi memo: nhánh docs hỏng giữa chừng, chạy lại từ bước `kind` không hỏi lại Jev.
    await jev.says(0.9);
    e.agent.failNext = true;
    const broken = await e.run('triage');
    expect(broken).toMatchObject({ code: EXIT_FAILED, state: 'failed' });
    expect(e.rows(broken.session)).toMatchObject([{ source: 'jev', cause: null, label: 'docs' }]);
    await e.api.call('session.resume', { sessionId: broken.session, fromStepId: 'kind' });
    const again = await e.cli('resume', broken.session);
    expect(again).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(again.out).toContain('agent chạy do-docs');
    expect(e.ran(broken.session)).toEqual(['do-docs']);
    expect(e.rows(broken.session)).toMatchObject([{ source: 'jev' }, { source: 'memo', cause: null, label: 'docs' }]);
    expect(jev.ask).toHaveBeenCalledTimes(1);

    // human: dưới ngưỡng → CLI dừng chờ nhập (không tự chọn); người chọn khác gợi ý → theo người.
    await jev.says(0.6);
    const waiting = await e.run('triage');
    expect(waiting).toMatchObject({ code: EXIT_OK, state: 'waiting', waitingFor: 'input' });
    expect(e.ran(waiting.session)).toEqual([]);
    await e.api.call('input.submit', { approvalId: e.card(waiting.session), values: { choice: 'bugfix' } });
    expect(await e.cli('resume', waiting.session)).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(waiting.session)).toEqual(['do-bugfix']);
    expect(e.rows(waiting.session)).toMatchObject([{ cause: 'uncertain', label: null }, { source: 'human', cause: null, label: 'bugfix' }]);
    expect(e.events(waiting.session)).toEqual([{ type: 'decision_escalated', cause: 'uncertain' }, { type: 'decision_made', cause: null }]);

    // default và fail với cùng câu trả lời không chắc.
    const byDefault = await e.run('triage-default');
    expect(byDefault).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(byDefault.session)).toEqual(['do-feature']);
    expect(e.rows(byDefault.session)).toMatchObject([{ source: 'default', cause: 'uncertain', label: 'feature' }]);
    const failed = await e.run('triage-fail');
    expect(failed).toMatchObject({ code: EXIT_FAILED, state: 'failed' });
    expect(e.ran(failed.session)).toEqual([]);
    expect(e.rows(failed.session)).toMatchObject([{ cause: 'uncertain', label: null }]);

    // shadow: Jev chắc chắn `docs`, vẫn được hỏi và ghi lại, nhưng đi theo on_uncertain.
    await jev.says(0.99);
    await e.jev('on', true);
    const shadow = await e.run('triage-default');
    expect(e.ran(shadow.session)).toEqual(['do-feature']);
    expect(jev.ask).toHaveBeenCalledTimes(1);
    const [row] = e.rows(shadow.session);
    expect(row).toMatchObject({ source: 'default', cause: 'shadow', label: 'feature' });
    expect(JSON.parse(row?.answer ?? 'null')).toMatchObject({ choice: 'docs' });
    expect(e.errors).toEqual([]);
  }, 120_000);

  it('AC-14-04, AC-14-06 (kịch bản), INV-17: adapter Jev thật: khoá sai → lỗi auth sau đúng 1 request; thiếu khoá, project tắt → 0 request; session vẫn xong', async () => {
    const net = vi.fn((_url: string, _init: { headers: Record<string, string> }) => Promise.resolve(new Response(JSON.stringify({ detail: 'Invalid API key' }), { status: 401 })));
    vi.stubGlobal('fetch', net);
    vi.stubEnv('TYPESAFE_API_KEY', KEY);
    const e = await boot();
    await e.jev('on');
    const auth = await e.run('triage-default');
    expect(auth).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(auth.session)).toEqual(['do-feature']);
    expect(e.rows(auth.session)).toMatchObject([{ source: 'default', cause: 'error', label: 'feature', error: 'auth', status: 401 }]);
    expect(net.mock.calls.map(([url, init]) => [new URL(url).host, init.headers['authorization']])).toEqual([['api.typesafe.ai', `Bearer ${KEY}`]]);

    net.mockClear();
    vi.stubEnv('TYPESAFE_API_KEY', '');
    const missing = await e.run('triage-default');
    expect(missing).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.rows(missing.session)).toMatchObject([{ source: 'default', cause: 'error', label: 'feature', error: 'auth', status: null }]);

    vi.stubEnv('TYPESAFE_API_KEY', KEY);
    await e.jev('off');
    const off = await e.run('triage-default');
    expect(off).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(off.session)).toEqual(['do-feature']);
    expect(e.rows(off.session)).toMatchObject([{ source: 'default', cause: 'disabled', label: 'feature', error: null }]);
    expect(net).not.toHaveBeenCalled();
  }, 120_000);

  it('AC-14-16 (kịch bản), INV-09: 50 lần gọi qua hai lượt chạy; lần thứ 51 → on_uncertain với cause budget, provider không bị gọi', async () => {
    const jev = await fakeJev();
    const e = await boot(jev.provider);
    await e.jev('on');
    await jev.breaks();
    const first = await e.run('burst');
    expect(first).toMatchObject({ code: EXIT_FAILED, state: 'failed' });
    await e.api.call('session.resume', { sessionId: first.session, fromStepId: 'q1' });
    await e.cli('resume', first.session);
    expect(jev.ask).toHaveBeenCalledTimes(50);
    // CLI chạy tiếp từ bước hỏng (`gate`): lần hỏi thứ 51.
    expect(await e.cli('resume', first.session)).toMatchObject({ code: EXIT_FAILED, state: 'failed' });
    expect(jev.ask).toHaveBeenCalledTimes(50);
    const rows = e.rows(first.session);
    expect(rows).toHaveLength(51);
    expect(rows.slice(0, 50).every((r) => r.cause === 'error')).toBe(true);
    expect(rows[50]).toMatchObject({ source: 'default', cause: 'budget', answer: null, error: null });
    expect(e.events(first.session).at(-1)).toEqual({ type: 'decision_escalated', cause: 'budget' });
  }, 120_000);
});

// T-14-14 (tiêu chí thoát 5) THẬT: adapter Jev thật gọi mạng thật với `TYPESAFE_API_KEY` của Owner (Owner tự đặt trong terminal,
// agent không nhập khoá). Chỉ chạy khi AIDEV_REAL=1:
//   AIDEV_REAL=1 npx vitest run test/decide.test.ts -t "T-14-14" --pool=threads --maxWorkers=1
// Không in khoá, state hay câu trả lời thô ra log; chỉ so nhãn, nguồn, model và số request.
const REAL_KEY = process.env['TYPESAFE_API_KEY'] ?? '';
const DOCS_REQUEST = 'Update the README: fix a typo in the installation section. Documentation only, no code changes.';

describe.skipIf(process.env['AIDEV_REAL'] !== '1')('T-14-14 thật: Jev thật với workflow fixture', () => {
  it('khoá thật → decide rẽ đúng nhánh, model jev-1.14.0; khoá sai → 401; shadow; tắt Jev / bỏ khoá → 0 request', async () => {
    expect(REAL_KEY.length, 'TYPESAFE_API_KEY trống hoặc quá ngắn (dán khoá bị hụt?)').toBeGreaterThanOrEqual(20);
    const realFetch = globalThis.fetch;
    const net = vi.fn((...a: Parameters<typeof fetch>) => realFetch(...a));
    vi.stubGlobal('fetch', net);
    vi.stubEnv('TYPESAFE_API_KEY', REAL_KEY);
    const e = await boot();
    await e.jev('on');
    const docs = (workflow: string) => e.cli('run', workflow, '--project', e.root, '--request', DOCS_REQUEST);

    // Khoá thật: Jev chắc chắn → nhánh docs, bản ghi có model ghim.
    const real = await docs('triage');
    // In nguồn / lỗi / status của quyết định (không có khoá) để biết vì sao không xong.
    const diag = e.rows(real.session).map(({ source, cause, label, error, status, model }) => ({ source, cause, label, error, status, model }));
    expect({ state: real.state, decisions: diag }).toMatchObject({ state: 'succeeded' });
    expect(real.code).toBe(EXIT_OK);
    expect(e.ran(real.session)).toEqual(['do-docs']);
    expect(e.rows(real.session)).toMatchObject([{ source: 'jev', cause: null, label: 'docs', error: null, model: 'jev-1.14.0' }]);
    expect(net.mock.calls.map(([u]) => new URL(String(u)).host)).toEqual(['api.typesafe.ai']);

    // Khoá sai: 401 thật sau đúng 1 request, đi nhánh dự phòng.
    net.mockClear();
    vi.stubEnv('TYPESAFE_API_KEY', 'khoa-sai-t-14-14');
    const wrong = await docs('triage-default');
    expect(wrong).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(wrong.session)).toEqual(['do-feature']);
    expect(e.rows(wrong.session)).toMatchObject([{ source: 'default', cause: 'error', label: 'feature', error: 'auth', status: 401 }]);
    expect(net).toHaveBeenCalledTimes(1);

    // Shadow: Jev thật vẫn được hỏi và ghi câu trả lời, nhưng session đi theo on_uncertain.
    net.mockClear();
    vi.stubEnv('TYPESAFE_API_KEY', REAL_KEY);
    await e.jev('on', true);
    const shadow = await docs('triage-default');
    expect(shadow).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.ran(shadow.session)).toEqual(['do-feature']);
    const [row] = e.rows(shadow.session);
    expect(row).toMatchObject({ source: 'default', cause: 'shadow', label: 'feature', model: 'jev-1.14.0' });
    expect(JSON.parse(row?.answer ?? 'null')).toMatchObject({ choice: 'docs' });
    expect(net).toHaveBeenCalledTimes(1);

    // Tắt Jev cho project: 0 request.
    net.mockClear();
    await e.jev('off');
    const off = await docs('triage-default');
    expect(off).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.rows(off.session)).toMatchObject([{ source: 'default', cause: 'disabled', label: 'feature', error: null }]);

    // Bật lại nhưng bỏ khoá: 0 request.
    await e.jev('on');
    vi.stubEnv('TYPESAFE_API_KEY', '');
    const missing = await docs('triage-default');
    expect(missing).toMatchObject({ code: EXIT_OK, state: 'succeeded' });
    expect(e.rows(missing.session)).toMatchObject([{ source: 'default', cause: 'error', label: 'feature', error: 'auth', status: null }]);
    expect(net).not.toHaveBeenCalled();
    expect(e.errors).toEqual([]);
  }, 300_000);
});
