// Jev theo project (T-12-23, F12 R19) trong engine thật: `project.update` qua router, ràng buộc nhóm từ git thật, bước `decide` và
// `input` thật; provider giả, không mạng. Tắt Jev giữa chừng và thiếu ràng buộc trong snapshot: `decisions-wiring.test.ts`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DecisionProvider } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultEngineGit, type Engine, fakeDecisionProvider, startEngine } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Res<T> = { ok: boolean; output: T; error?: { code: string; reason?: string; fieldErrors?: Record<string, string> } };
type Uncertain = 'human' | 'fail' | { default: string };

const PLAIN = 'schema: aidev/project@1\n';

/** Repo có `origin/main` với `.aidev/project.yaml`. */
const repo = (projectYaml: string): string => path.join(fixture('aidev prj ', projectYaml, (root) => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...a], { cwd, stdio: 'ignore' });
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(path.join(upstream, '.aidev'), { recursive: true });
  git(upstream, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(upstream, '.aidev', 'project.yaml'), projectYaml);
  git(upstream, 'add', '-A');
  git(upstream, 'commit', '-q', '-m', 'một');
  git(root, 'clone', '-q', upstream, 'work');
}), 'work');

/** Workflow `w-<n>`: `pause` (người nhập, để đổi cài đặt giữa chừng) → `kind` (`decide`, Jev trả `docs` 0.95). */
async function boot(uncertain: Uncertain[], projectYaml = PLAIN) {
  const home = tempHome();
  const errors: unknown[] = [];
  const git = defaultEngineGit(home, (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  uncertain.forEach((on_uncertain, i) => fs.writeFileSync(path.join(workflowsDir, `w-${i}.yaml`), JSON.stringify({
    schema: 'aidev/workflow@1', id: `w-${i}`, title: `W${i}`, input: { request: 'required' },
    steps: [
      { id: 'pause', uses: 'input', with: { question: 'Tiếp?', schema: { a: { type: 'string' } } } },
      { id: 'kind', uses: 'decide', with: { state: '{{session.request}}', question: { type: 'choice', instructions: 'Kind?', options: { feature: null, docs: null } }, on_uncertain } },
    ],
  })));
  const fake = await fakeDecisionProvider({ byQuestion: { kind: { label: 'docs', p: 0.95 } } });
  const asked = vi.fn<DecisionProvider['ask']>((req, signal) => fake.ask(req, signal));
  const engine = startEngine({
    aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, providers: createProviderRegistry(),
    git: { ...git, gh: null }, workflowsDir, hiddenWorkflows: [], onError: (e) => errors.push(e),
    decisionProvider: { manifest: fake.manifest, status: () => fake.status(), ask: asked },
  });
  engines.push(engine);
  const { db } = engine.services;
  let seq = 0;
  const call = async <T>(name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as unknown as Res<T>;
  const ok = async <T>(name: string, input: unknown): Promise<T> => {
    const r = await call<T>(name, input);
    expect(r.error, name).toBeUndefined();
    return r.output;
  };
  const { project } = await ok<{ project: { id: string } }>('project.register', { path: repo(projectYaml) });
  const update = (decisions: object) => call<{ project: { settings: { decisions: object } } }>('project.update', { projectId: project.id, settings: { decisions } });
  const until = (id: string, state: string) =>
    vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get(id)).toEqual({ state }), { timeout: 30_000, interval: 20 });
  const create = (wf = 0) => call<{ session: { id: string } }>('session.create', { workflowId: `w-${wf}`, projectId: project.id, request: 'sửa README' });
  return {
    db, errors, asked, update, until, create, projectId: project.id,
    /** Tạo session, dừng ở `pause`. */
    async paused(wf = 0) {
      const { id } = (await create(wf)).output.session;
      await until(id, 'waiting');
      return id;
    },
    /** Trả lời `pause`, chờ session tới `state`. */
    async go(id: string, state = 'succeeded') {
      const a = db.prepare(`SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'`).get<{ id: string }>(id);
      await ok('input.submit', { approvalId: a?.id, values: { a: 'x' } });
      await vi.waitFor(() => expect(db.prepare(`SELECT COUNT(*) AS n FROM decisions WHERE session_id = ?`).get(id)).toEqual({ n: 1 }), { timeout: 30_000, interval: 20 });
      await until(id, state);
    },
    row: (id: string) => db.prepare('SELECT source, cause, label, answer_json AS answer FROM decisions WHERE session_id = ?').all<{ source: string; cause: string | null; label: string | null; answer: string | null }>(id),
    kind: (id: string) => db.prepare(`SELECT state, reason, output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'kind'`).get<{ state: string; reason: string | null; o: string | null }>(id),
    changes: () => db.prepare(`SELECT payload_json AS p FROM events WHERE type = 'settings_changed' ORDER BY id`).all<{ p: string }>().map((r) => JSON.parse(r.p) as unknown),
  };
}

const ON = { mode: 'on', shadow: false };
const SHADOW = { mode: 'on', shadow: true };

describe('Jev theo project (T-12-23)', () => {
  it('AC-12-15 (engine): bật, đổi shadow, tắt → mỗi lần một settings_changed ghi giá trị cũ / mới; đặt lại đúng giá trị cũ → không có event', async () => {
    const e = await boot(['human']);
    for (const d of [ON, SHADOW, SHADOW, { mode: 'off' }]) expect((await e.update(d)).ok).toBe(true);
    const key = { projectId: e.projectId, key: 'project.decisions' };
    expect(e.changes()).toEqual([
      { ...key, before: { mode: 'off', shadow: false }, after: ON },
      { ...key, before: ON, after: SHADOW },
      { ...key, before: SHADOW, after: { mode: 'off', shadow: true } },
    ]);
  }, 60_000);

  it.each([
    ['nhóm cấm (restrict.decisions: deny)', `${PLAIN}restrict:\n  decisions: deny\n`, 'team_restricted', true],
    ['ràng buộc nhóm không đọc được (major lạ) → coi như cấm', 'schema: aidev/project@9\nrestrict:\n  decisions: deny\n', 'team_config_invalid', false],
  ])('AC-12-15 (engine): %s → từ chối bật tại trường, không ghi, không event, không hỏi Jev', async (_n, yaml, reason, creates) => {
    const e = await boot([{ default: 'feature' }], yaml);
    expect(await e.update({ mode: 'on' })).toMatchObject({ ok: false, error: { code: 'invalid_input', reason, fieldErrors: { 'settings.decisions.mode': reason } } });
    expect(e.changes()).toEqual([]);
    // Dòng đã bật từ trước khi nhóm cấm (ghi thẳng DB): chạy cũng không được hỏi Jev.
    e.db.prepare(`UPDATE projects SET settings_json = json_set(settings_json, '$.settings.decisions', json('{"mode":"on","shadow":false}')) WHERE id = ?`).run(e.projectId);
    const made = await e.create();
    expect(made.ok).toBe(creates);
    if (made.ok) {
      const { id } = made.output.session;
      await e.until(id, 'waiting');
      await e.go(id);
      expect(e.row(id)).toMatchObject([{ source: 'default', cause: 'disabled', label: 'feature', answer: null }]);
    }
    expect(e.asked).not.toHaveBeenCalled();
  }, 60_000);

  it('AC-12-16: decisions.shadow → Jev vẫn được hỏi và có bản ghi, nhưng mọi decide đi theo on_uncertain (default / fail / human)', async () => {
    const e = await boot([{ default: 'feature' }, 'fail', 'human']);
    await e.update(SHADOW);
    const ids = [await e.paused(0), await e.paused(1)];
    await e.go(ids[0] ?? '');
    await e.go(ids[1] ?? '', 'failed');
    const human = await e.paused(2);
    await e.go(human, 'waiting');
    expect(e.asked).toHaveBeenCalledTimes(3);
    expect(e.kind(ids[0] ?? '')).toMatchObject({ state: 'passed' });
    expect(JSON.parse(e.kind(ids[0] ?? '')?.o ?? '{}')).toMatchObject({ label: 'feature', source: 'default', probability: null });
    expect(e.kind(ids[1] ?? '')).toMatchObject({ state: 'failed', reason: 'decision_uncertain' });
    expect(e.db.prepare(`SELECT kind FROM approvals WHERE session_id = ? AND state = 'pending'`).get(human)).toEqual({ kind: 'decision' });
    for (const [id, label] of [[ids[0], 'feature'], [ids[1], null], [human, null]] as const) {
      const [row, ...more] = e.row(id ?? '');
      expect(more).toEqual([]);
      expect(row).toMatchObject({ cause: 'shadow', label });
      expect(JSON.parse(row?.answer ?? 'null')).toMatchObject({ choice: 'docs', confidence: 0.95 });
    }
    expect(e.errors).toEqual([]);
  }, 60_000);

  it('AC-12-16, 02 §3.10: shadow vào snapshot: tắt shadow giữa chừng không làm session cũ nghe Jev; bật shadow thì có hiệu lực ngay', async () => {
    const e = await boot([{ default: 'feature' }]);
    const run = async (before: object, after: object) => {
      await e.update(before);
      const id = await e.paused();
      await e.update(after);
      await e.go(id);
      return { id, row: e.row(id)[0] };
    };
    const off = await run(SHADOW, ON);
    expect(off.row).toMatchObject({ source: 'default', cause: 'shadow', label: 'feature' });
    // Session tạo sau khi tắt shadow: Jev quyết.
    const plain = await run(ON, ON);
    expect(plain.row).toMatchObject({ source: 'jev', cause: null, label: 'docs' });
    expect((await run(ON, SHADOW)).row).toMatchObject({ source: 'default', cause: 'shadow', label: 'feature' });
    // Khe chỉ có trong snapshot của session shadow.
    const slot = (id: string) => readSnapshot(e.db, e.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(id)?.h ?? '').slots.decisions;
    expect([slot(off.id), slot(plain.id)]).toEqual([{ shadow: true }, undefined]);
  }, 60_000);
});
