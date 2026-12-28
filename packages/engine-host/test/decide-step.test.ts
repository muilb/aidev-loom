// Bước `decide` (T-14-08) trong engine thật: lõi, `service-decisions`, `service-review`, DB; provider giả, không mạng. Nhánh `when`
// theo `steps.triage.output.label` là bước `input` giả (chỉ passed).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type DecideOutput, DecideOutputSchema } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf, type StepType } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '@aidev/service-workflow-catalog';
import { builtInWorkflowsDir, defaultEngineGit, type Engine, fakeDecisionProvider, startEngine, yamlWorkflowSource } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

// Snapshot sắp khoá theo bảng chữ cái: thứ tự phương án của tác giả không giữ được tới lúc chạy.
const LABELS = ['bugfix', 'docs', 'feature', 'other'];
interface Opts {
  p?: number;
  mode?: 'on' | 'off';
  shadow?: boolean;
  onUncertain?: unknown;
  threshold?: number;
  /** Template của `with.state`. */
  state?: string;
  request?: string;
}

const repo = (): string => path.join(fixture('aidev decide ', '', (root) => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...a], { cwd, stdio: 'ignore' });
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(upstream);
  git(upstream, 'init', '-q', '-b', 'main');
  git(upstream, 'commit', '-q', '--allow-empty', '-m', 'một');
  git(root, 'clone', '-q', upstream, 'work');
}), 'work');

/** Chạy workflow `triage` (Jev giả trả `docs` với xác suất `p`) tới khi session dừng ở một trong các trạng thái. */
async function start(o: Opts = {}) {
  const home = tempHome();
  const errors: unknown[] = [];
  const git = defaultEngineGit(home, (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(workflowsDir, 'triage.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'triage', title: 'Triage', input: { request: 'required' },
    steps: [
      {
        id: 'triage', uses: 'decide',
        with: { state: o.state ?? '{{session.request}}', question: { type: 'choice', instructions: 'Kind?', options: { bugfix: null, feature: null, docs: null } }, threshold: o.threshold ?? 0.8, on_uncertain: o.onUncertain ?? 'human' },
      },
      ...LABELS.map((l) => ({ id: `do-${l}`, uses: 'input', when: `steps.triage.output.label == ${l}`, with: { question: 'x', schema: { a: { type: 'string' } } } })),
    ],
  }));
  const engine = startEngine({
    aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, providers: createProviderRegistry(), git: { ...git, gh: null },
    workflowsDir, hiddenWorkflows: [], onError: (e) => errors.push(e), decisionProvider: await fakeDecisionProvider({ byQuestion: { triage: { label: 'docs', p: o.p ?? 0.9 } } }),
  });
  engines.push(engine);
  const rt = runtimeOf(engine.services);
  if (!rt) throw new Error('chưa gắn runtime');
  const { steps } = rt;
  const pass: StepType = { id: 'input', parseConfig: (r) => r, defaults: { timeoutMin: 1, resumable: true, writes: false }, run: () => Promise.resolve({ status: 'passed', output: {} }) };
  rt.steps = { get: (id) => (id === 'input' ? pass : steps.get(id)) };
  const { db } = engine.services;
  let seq = 0;
  const ok = async <T>(name: string, input: unknown): Promise<T> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as unknown as { ok: boolean; output: T; error?: unknown };
    expect(r.error, name).toBeUndefined();
    return r.output;
  };
  const { project } = await ok<{ project: { id: string } }>('project.register', { path: repo() });
  await ok('project.update', { projectId: project.id, settings: { decisions: { mode: o.mode ?? 'on', shadow: o.shadow ?? false } } });
  const { session } = await ok<{ session: { id: string } }>('session.create', { workflowId: 'triage', projectId: project.id, request: o.request ?? 'sửa README' });
  const { id } = session;
  const until = (state: string) =>
    vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get(id)).toEqual({ state }), { timeout: 30_000, interval: 20 });
  return {
    id, errors, ok, until,
    /** Bước cuối của `triage`. */
    triage: () => db.prepare(`SELECT state, reason, output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'triage' ORDER BY rowid DESC LIMIT 1`).get<{ state: string; reason: string | null; o: string }>(id),
    ran: () => db.prepare(`SELECT step_id AS s FROM step_runs WHERE session_id = ? AND state = 'passed' AND step_id <> 'triage'`).all<{ s: string }>(id).map((x) => x.s),
    rows: () => db.prepare('SELECT id, source, cause, label, truncated FROM decisions ORDER BY id').all<{ id: string; truncated: number; source: string; cause: string | null; label: string | null }>(),
    card: () => {
      const a = db.prepare('SELECT id, kind, payload_json AS p FROM approvals').get<{ id: string; kind: string; p: string }>();
      return { id: a?.id ?? '', kind: a?.kind, ...(JSON.parse(a?.p ?? '{}') as { decisionId: string; options: { label: string; probability: number | null }[] }) };
    },
  };
}
const output = (r: { o: string } | undefined): DecideOutput => DecideOutputSchema.parse(JSON.parse(r?.o ?? 'null'));

describe('bước decide trong engine (T-14-08)', () => {
  it('AC-14-01 (step), R16: Jev chắc → rẽ đúng nhánh `when`, không hỏi người', async () => {
    const e = await start();
    await e.until('succeeded');
    expect(e.ran()).toEqual(['do-docs']);
    expect(output(e.triage())).toMatchObject({ label: 'docs', probability: 0.9, source: 'jev', decisionId: e.rows()[0]?.id });
    expect(e.card().id).toBe('');
    expect(e.errors).toEqual([]);
  }, 60_000);

  it('AC-14-01 (step), INV-16: không chắc → thẻ có xác suất gợi ý; người chọn → output R16, rẽ theo nhãn người chọn, đúng một dòng human', async () => {
    const e = await start({ p: 0.6 });
    await e.until('waiting');
    expect(e.ran()).toEqual([]);
    const card = e.card();
    expect(card).toMatchObject({ kind: 'decision', decisionId: e.rows()[0]?.id });
    expect(card.options.map((x) => x.label)).toEqual(LABELS);
    expect(card.options.find((x) => x.label === 'docs')?.probability).toBe(0.6);
    await e.ok('input.submit', { approvalId: card.id, values: { choice: 'bugfix' } });
    await e.until('succeeded');
    expect(e.ran()).toEqual(['do-bugfix']);
    const rows = e.rows();
    expect(rows).toMatchObject([{ cause: 'uncertain', label: null }, { source: 'human', cause: null, label: 'bugfix' }]);
    const probabilities = Object.fromEntries(card.options.map((x) => [x.label, x.probability]));
    expect(output(e.triage())).toEqual({ label: 'bugfix', probability: probabilities['bugfix'], probabilities, source: 'human', decisionId: rows[1]?.id });
  }, 60_000);

  it.each<[string, Opts]>([['R22: shadow', { shadow: true }], ['AC-14-06: project tắt Jev', { mode: 'off' }]])('%s → thẻ và output không có xác suất', async (_n, o) => {
    const e = await start(o);
    await e.until('waiting');
    const card = e.card();
    expect(card.options).toEqual(LABELS.map((label) => ({ label, probability: null })));
    await e.ok('input.submit', { approvalId: card.id, values: { choice: 'feature' } });
    await e.until('succeeded');
    expect(e.ran()).toEqual(['do-feature']);
    expect(output(e.triage())).toMatchObject({ label: 'feature', probability: null, probabilities: {}, source: 'human' });
  }, 60_000);

  it('AC-14-22: state dài hơn 64 KiB sau khi điền nội dung → cắt rồi hỏi Jev, bước không config_error (T-14-18)', async () => {
    const e = await start({ state: '{{session.request}} '.repeat(4), request: 'Sửa lỗi. '.repeat(2200) });
    await e.until('succeeded');
    expect(e.rows()).toMatchObject([{ source: 'jev', label: 'docs', truncated: 1 }]);
    expect(e.ran()).toEqual(['do-docs']);
    expect(e.errors).toEqual([]);
  }, 60_000);

  it('AC-14-03 (step): on_uncertain fail → failed decision_uncertain; default → nhãn mặc định, rẽ theo nhãn đó', async () => {
    const f = await start({ p: 0.6, onUncertain: 'fail' });
    await f.until('failed');
    expect(f.triage()).toMatchObject({ state: 'failed', reason: 'decision_uncertain' });
    expect(f.ran()).toEqual([]);
    const d = await start({ p: 0.6, onUncertain: { default: 'feature' } });
    await d.until('succeeded');
    expect(d.ran()).toEqual(['do-feature']);
    expect(output(d.triage())).toMatchObject({ label: 'feature', source: 'default' });
  }, 60_000);

  it('AC-14-09: threshold 0.5 → Xem trước và session.create từ chối, chỉ đúng trường, không tạo session; nhãn sai trong when → cảnh báo ở log', async () => {
    const workflowsDir = tempHome('aidev wf ');
    const write = (id: string, threshold: number, label: string) => fs.writeFileSync(path.join(workflowsDir, `${id}.yaml`), JSON.stringify({
      schema: 'aidev/workflow@1', id, title: id,
      steps: [
        { id: 'triage', uses: 'decide', with: { state: 'x', question: { type: 'noul', instructions: 'Kind?' }, threshold, on_uncertain: 'human' } },
        { id: 'go', uses: 'input', when: `steps.triage.output.label == ${label}`, with: { question: 'x', schema: { a: { type: 'string' } } } },
      ],
    }));
    write('low', 0.5, 'yes');
    write('typo', 0.8, 'yess');
    const errors: string[] = [];
    const engine = startEngine({
      aidevHome: tempHome(), keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, providers: createProviderRegistry(), git: null,
      workflowsDir, hiddenWorkflows: [], onError: (e) => errors.push(String(e)), decisionProvider: await fakeDecisionProvider({}),
    });
    engines.push(engine);
    const send = (kind: 'query' | 'command', name: string, input: unknown) => engine.dispatch({ apiVersion: 1, id: name, kind, name, input } as never);
    const refused = { ok: false, error: { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.threshold': expect.any(String) as string } } };
    expect(await send('query', 'workflow.preview', { id: 'low' })).toMatchObject(refused);
    expect(await send('command', 'session.create', { workflowId: 'low', request: 'x' })).toMatchObject(refused);
    expect(await send('command', 'session.create', { workflowId: 'khong-co', request: 'x' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(engine.services.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(await send('query', 'workflow.preview', { id: 'typo' })).toMatchObject({ ok: true });
    expect(errors).toEqual([
      expect.stringContaining('low.yaml bị bỏ qua: steps.0.with.threshold: '),
      expect.stringContaining('typo.yaml, cảnh báo: bước go: when so với nhãn "yess" không có trong bước decide triage'),
    ]);
  }, 60_000);

  it('AC-14-09: mọi workflow built-in của repo nạp được, không lỗi, không cảnh báo', () => {
    const said: string[] = [];
    const say = (...a: string[]) => void said.push(a.join(' '));
    const files = yamlWorkflowSource(builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) ?? '', (e) => say(String(e))).builtIns();
    expect(loadCatalog(files, (f, r) => say(f, r), say).size).toBe(files.length);
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(said).toEqual([]);
  });
});
