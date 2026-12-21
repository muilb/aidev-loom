// T-13-13 (F13 AC-13-08, INV-16): trong engine thật, đọc lại từ DB sau khi một session đi qua mọi nguồn quyết định: mỗi dòng
// `decisions` có đúng một event (`payload.decisionId`), không event nào thừa, và phần Jev của `usage.report` khớp bảng `decisions`.
// Ghi cùng transaction với kết quả bước: `decision-records.test.ts` và `kernel/test/decider.test.ts`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DECISION_SOURCES, type DecisionProvider, type UsageReport } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultEngineGit, type Engine, fakeDecisionProvider, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Res = { ok: boolean; output: unknown; error?: unknown };
type Row = { id: string; session: string; point: string; source: string; cause: string | null; label: string | null; model: string | null; tokens: number | null; latency: number | null };
type Ev = { type: string; actor: string; session: string; decisionId: string; point: string; cause?: string; label?: string; source?: string; model?: string | null };

/** Repo có `origin/main`; danh tính git riêng (máy CI không có `user.name` toàn cục). */
function repo(): string {
  const root = tempHome('aidev inv16 ');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'ignore' });
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(path.join(upstream, '.aidev'), { recursive: true });
  git(upstream, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(upstream, '.aidev', 'project.yaml'), 'schema: aidev/project@1\n');
  git(upstream, 'add', '-A');
  git(upstream, 'commit', '-q', '-m', 'một');
  git(root, 'clone', '-q', upstream, 'work');
  return path.join(root, 'work');
}

const decide = (id: string, on_uncertain: unknown) =>
  ({ id, uses: 'decide', with: { state: '{{session.request}}', question: { type: 'choice', instructions: `Kind of ${id}?`, options: { feature: null, docs: null } }, on_uncertain } });

async function boot() {
  const home = tempHome();
  const errors: unknown[] = [];
  const git = defaultEngineGit(home, (e) => errors.push(e));
  if (!git) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(workflowsDir, 'all.yaml'), JSON.stringify({
    schema: 'aidev/workflow@1', id: 'all', title: 'All', input: { request: 'required' },
    steps: [decide('sure', 'fail'), decide('unsure', { default: 'feature' }), decide('broken', { default: 'feature' }), decide('person', 'human'), decide('last', 'fail')],
  }));
  const unsure = { label: 'docs', p: 0.5 };
  const fake = await fakeDecisionProvider({ byQuestion: { sure: { label: 'docs', p: 0.95 }, unsure, person: unsure, last: unsure } });
  const failing = await fakeDecisionProvider({ auth: 'invalid' });
  const engine = startEngine({
    aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, providers: createProviderRegistry(),
    git: { ...git, gh: null }, workflowsDir, hiddenWorkflows: [], onError: (e) => errors.push(e),
    decisionProvider: {
      manifest: fake.manifest, status: () => fake.status(),
      async ask(req, signal) {
        const key = Object.keys(req.questions)[0] ?? '';
        // Mỗi câu một số token khác nhau: báo cáo lẫn điểm này sang điểm kia thì lệch.
        return { ...(await (key === 'broken' ? failing : fake).ask(req, signal)), usage: { inputTokens: 100 + key.charCodeAt(0), outputTokens: 7 } };
      },
    } satisfies DecisionProvider,
  });
  engines.push(engine);
  const { db } = engine.services;
  let seq = 0;
  const send = async <T>(kind: 'command' | 'query', name: string, input: unknown): Promise<T> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as unknown as Res;
    expect(r.error, name).toBeUndefined();
    return r.output as T;
  };
  const { project } = await send<{ project: { id: string } }>('command', 'project.register', { path: repo() });
  return {
    db, errors, send, projectId: project.id,
    jev: (mode: 'on' | 'off') => send('command', 'project.update', { projectId: project.id, settings: { decisions: { mode, shadow: false } } }),
    until: (id: string, state: string) =>
      vi.waitFor(() => expect(db.prepare('SELECT state FROM sessions WHERE id = ?').get(id)).toEqual({ state }), { timeout: 30_000, interval: 20 }),
    /** Người trả lời thẻ của `person`. */
    async answer(id: string) {
      const card = db.prepare(`SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'`).get<{ id: string }>(id);
      await send('command', 'input.submit', { approvalId: card?.id, values: { choice: 'docs' } });
    },
    rows: () => db.prepare(`SELECT id, session_id AS session, point, source, cause, label, model, input_tokens AS tokens, latency_ms AS latency FROM decisions ORDER BY id`).all<Row>(),
    events: () => db.prepare(`SELECT type, actor, session_id AS session, payload_json AS p FROM events WHERE type LIKE 'decision\\_%' ESCAPE '\\' ORDER BY id`)
      .all<{ type: string; actor: string; session: string; p: string }>().map(({ p, ...e }) => ({ ...e, ...(JSON.parse(p) as Omit<Ev, 'type' | 'actor' | 'session'>) })),
  };
}
type Booted = Awaited<ReturnType<typeof boot>>;

/** Đúng một event cho mỗi dòng, cùng nội dung; không event nào trỏ tới dòng không có. */
function expectOneEventEach(e: Booted): void {
  const events: Ev[] = e.events();
  const rows = e.rows();
  expect(events.map((x) => x.decisionId).sort()).toEqual(rows.map((r) => r.id));
  for (const r of rows) {
    const { id: decisionId, session, point, source, cause, label, model } = r;
    expect(events.find((x) => x.decisionId === decisionId)).toMatchObject(cause === null
      ? { type: 'decision_made', actor: source === 'human' ? 'user' : 'system', session, point, label, source, model }
      : { type: 'decision_escalated', actor: 'system', session, point, cause });
  }
}

/** Phần Jev của báo cáo, tính lại từ từng dòng (không dùng câu SQL của báo cáo). */
function byPoint(rows: readonly Row[]) {
  return [...new Set(rows.map((r) => r.point))].sort().map((point) => {
    const of = rows.filter((r) => r.point === point);
    return {
      point, calls: of.length, inputTokens: of.reduce((n, r) => n + (r.tokens ?? 0), 0),
      sources: Object.fromEntries(DECISION_SOURCES.map((s) => [s, of.filter((r) => r.source === s).length])),
    };
  });
}

describe('INV-16 trong engine thật (T-13-13)', () => {
  it('AC-13-08, INV-16: jev, default, lỗi, human, memo, tắt Jev → mỗi dòng decisions đúng một event; phần Jev của usage.report khớp bảng', async () => {
    const e = await boot();
    await e.jev('on');
    const { session } = await e.send<{ session: { id: string } }>('command', 'session.create', { workflowId: 'all', projectId: e.projectId, request: 'sửa README' });
    const seen = () => e.rows().map((r) => [r.point.replace('step:', ''), r.source, r.cause, r.label]);
    await e.until(session.id, 'waiting');
    await e.answer(session.id);
    await e.until(session.id, 'failed');
    const first = [
      ['sure', 'jev', null, 'docs'], ['unsure', 'default', 'uncertain', 'feature'], ['broken', 'default', 'error', 'feature'],
      ['person', 'jev', 'uncertain', null], ['person', 'human', null, 'docs'], ['last', 'jev', 'uncertain', null],
    ];
    expect(seen()).toEqual(first);
    expectOneEventEach(e);

    // Chạy lại từ đầu: câu đã trả lời lấy từ memo, vẫn là một quyết định mới với event riêng.
    const resume = () => e.send('command', 'session.resume', { sessionId: session.id, fromStepId: 'sure' });
    await resume();
    await e.until(session.id, 'waiting');
    await e.answer(session.id);
    await e.until(session.id, 'failed');
    const second = [
      ['sure', 'memo', null, 'docs'], ['unsure', 'default', 'uncertain', 'feature'], ['broken', 'default', 'error', 'feature'],
      ['person', 'memo', 'uncertain', null], ['person', 'human', null, 'docs'], ['last', 'memo', 'uncertain', null],
    ];
    expect(seen()).toEqual([...first, ...second]);

    // Tắt Jev: không hỏi ai, vẫn có bản ghi và event.
    await e.jev('off');
    await resume();
    await e.until(session.id, 'failed');
    expect(seen().slice(12)).toEqual([['sure', 'default', 'disabled', null]]);
    expectOneEventEach(e);

    const rows = e.rows();
    const { jev } = await e.send<UsageReport>('query', 'usage.report', { groupBy: 'project', range: { from: 0, to: Date.now() + 60_000 } });
    const reported = jev.byPoint.map(({ point, calls, inputTokens, sources }) => ({ point, calls, inputTokens, sources }));
    expect(reported.sort((a, b) => (a.point < b.point ? -1 : 1))).toEqual(byPoint(rows));
    // Có token thật để so, không phải 0 = 0; điểm chưa gọi được provider nào không có độ trễ.
    expect(rows.reduce((n, r) => n + (r.tokens ?? 0), 0)).toBeGreaterThan(0);
    for (const p of jev.byPoint) expect(p.p50Ms === null).toBe(rows.every((r) => r.point !== p.point || r.latency === null));
    expect(e.errors).toEqual([]);
  }, 90_000);
});
