import { DEFAULT_DECISION_BUDGET, ApiFailure, WorkflowSchema, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { attachRuntime, newId, registerSessionHandlers } from '../src/session/index.ts';
import { harness, type Harness } from './helpers/phase1-db.ts';
import type { ProjectGate } from '../src/session/index.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID, stubRuntime, type StubOptions } from './helpers/runtime-stub.ts';

let h: Harness;
afterEach(() => h?.db.close());

function setup(opts: StubOptions & { keyring?: null; projectGate?: ProjectGate } = {}): Harness {
  h = harness(opts.keyring === null ? { keyring: null } : {});
  h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(PROJECT_ID, 'web-shop', 'C:/repo/web-shop');
  attachRuntime(h.services, { ...stubRuntime(opts), ...(opts.projectGate ? { projectGate: opts.projectGate } : {}) });
  registerSessionHandlers(h.router);
  return h;
}

async function failure(p: Promise<unknown>): Promise<ApiFailure['error']> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  throw new Error('không ném lỗi');
}

const count = (sql: string) => h.db.prepare(sql).get<{ n: number }>()?.n;

describe('kernel/session — session.create (T-04-08)', () => {
  it('chưa gắn runtime → không đăng ký handler', () => {
    h = harness();
    registerSessionHandlers(h.router);
    expect(h.handlers.size).toBe(0);
  });

  it('INV-04: chat queued + snapshot; INV-03: session_created cùng transaction, phát sau commit', async () => {
    setup();
    const { session: s } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'giải thích luồng đăng nhập\nchi tiết' });
    expect(s).toMatchObject({
      seq: 1, state: 'queued', title: 'giải thích luồng đăng nhập', projectId: PROJECT_ID, waitingFor: null,
      workflow: { id: 'chat', source: 'built-in' }, budget: { tokens: 300_000, turns: 40, minutes: null },
      agent: { provider: 'fake', model: 'fake-large' }, usage: { tokens: 0, turns: 0 }, isolationLevel: 'A',
    });
    const snap = h.db.prepare('SELECT workflow_json AS w, agents_json AS a FROM workflow_snapshots WHERE hash = ?').get<{ w: string; a: string }>(s.workflow.hash);
    expect(JSON.parse(snap?.w ?? "{}").workflow.steps[0].with.profile).toBe('chat');
    expect(JSON.parse(snap?.a ?? "{}").assistant.ref).toEqual({ provider: 'fake', model: 'fake-large' });
    expect(h.committed.map((e) => [e.type, e.sessionId])).toEqual([['session_created', s.id]]);
    expect(h.published.map((p) => p.topic)).toEqual(['sessions', `session:${s.id}`]);
  });

  it('T-10-19: phần đọc chạy trong một `refView` cho mỗi lần tạo, phần ghi session nằm ngoài; bị chặn thì không ghi gì', async () => {
    let inside = 0;
    const seen: string[] = [];
    let block = false;
    const gate: ProjectGate = { check: async () => (seen.push(`cổng ${inside}`), block ? new ApiFailure({ code: 'trust_required', message: 'x' }) : null) };
    const rt = stubRuntime();
    h = harness();
    h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(PROJECT_ID, 'web-shop', 'C:/repo/web-shop');
    attachRuntime(h.services, {
      ...rt, projectGate: gate,
      refView: async (read) => {
        inside++;
        try {
          return await read();
        } finally {
          seen.push(`đóng, ${count('SELECT COUNT(*) AS n FROM sessions')} session`);
          inside--;
        }
      },
    });
    registerSessionHandlers(h.router);
    const create = () => h.call('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'a' });
    await create();
    await create();
    expect(seen).toEqual(['cổng 1', 'đóng, 0 session', 'cổng 1', 'đóng, 1 session']);
    block = true;
    expect(await failure(create())).toMatchObject({ code: 'trust_required' });
    expect([inside, count('SELECT COUNT(*) AS n FROM sessions')]).toEqual([0, 2]);
  });

  it('seq tăng dần; cùng workflow + agent dùng chung một snapshot', async () => {
    setup();
    const { session: a } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', request: 'a' });
    const { session: b } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', request: 'b' });
    expect([a.seq, b.seq]).toEqual([1, 2]);
    expect(a.workflow.hash).toBe(b.workflow.hash);
    expect(count('SELECT COUNT(*) AS n FROM workflow_snapshots')).toBe(1);
  });

  it('AC-02-07: tham số không khai báo → invalid_input; sai pattern → validation_failed; không tạo gì', async () => {
    setup();
    const unknown = await failure(h.call('session.create', { workflowId: 'ticket', params: { ticket: 'AB-1', foo: 'x' } }));
    expect(unknown).toMatchObject({ code: 'invalid_input', fieldErrors: { 'params.foo': 'unknown' } });
    const bad = await failure(h.call('session.create', { workflowId: 'ticket', params: { ticket: 'ab' } }));
    expect(bad).toMatchObject({ code: 'validation_failed', fieldErrors: { 'params.ticket': 'pattern' } });
    const noRequest = await failure(h.call('session.create', { workflowId: 'chat' }));
    expect(noRequest).toMatchObject({ code: 'validation_failed', fieldErrors: { request: 'required' } });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    expect(h.committed).toEqual([]);
  });

  it('T-10-55: bắt đầu từ một PR chưa nối → từ chối, không tạo session trên branch base', async () => {
    setup();
    const fromPr = { prUrl: 'https://github.com/a/b/pull/1', headSha: 'a'.repeat(40), contentHash: 'b'.repeat(64), excluded: [] };
    expect(await failure(h.call('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'a', fromPr }))).toMatchObject({ code: 'unsupported', details: { reason: 'not_implemented' } });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
  });

  it('tiêu đề mặc định theo tham số chính; budget workflow, budget người đặt ≤ trần app', async () => {
    setup();
    const { session: s } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'ticket', params: { ticket: 'AB-12' }, budget: { turns: 7 } });
    expect(s.title).toBe('Ticket — AB-12');
    expect(s.budget).toEqual({ tokens: 50_000, turns: 7, minutes: 240, decisions: DEFAULT_DECISION_BUDGET });
    const over = await failure(h.call('session.create', { workflowId: 'chat', request: 'x', budget: { tokens: 2_000_001 } }));
    expect(over).toMatchObject({ code: 'validation_failed', fieldErrors: { 'budget.tokens': 'over_cap' } });
  });

  it('AC-12-07 (engine): budget workflow vượt trần đang đặt → validation_failed, không tạo gì; trần và mặc định chat đọc lại mỗi lần gọi', async () => {
    const chat = { tokens: 20_000, turns: 5, minutes: null };
    let session = { tokens: 40_000, turns: 10, minutes: 30 };
    setup({ budget: () => ({ chat, session }) });
    const create = (workflowId: string, budget?: object) =>
      h.call<{ session: SessionDetail }>('session.create', { workflowId, ...(workflowId === 'chat' ? { request: 'x' } : { params: { ticket: 'AB-12' } }), ...(budget ? { budget } : {}) });
    expect(await failure(create('ticket'))).toMatchObject({ code: 'validation_failed', reason: 'budget_over_cap', fieldErrors: { 'budget.tokens': 'over_cap' } });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    expect((await create('ticket', { tokens: 30_000 })).session.budget).toEqual({ tokens: 30_000, turns: 10, minutes: 30, decisions: DEFAULT_DECISION_BUDGET });
    expect((await create('chat')).session.budget).toEqual({ ...chat, decisions: DEFAULT_DECISION_BUDGET });
    session = { ...session, tokens: 60_000 };
    expect((await create('ticket')).session.budget).toEqual({ tokens: 50_000, turns: 10, minutes: 30, decisions: DEFAULT_DECISION_BUDGET });
  });

  it('AC-02-05: worktree khai rõ hoặc mặc định (bước workspace-write, 02 §3.2) mà không project → project_required; workspace none → tạo được', async () => {
    const wf = (id: string, workspace?: 'worktree' | 'none') => WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id, title: id, ...(workspace ? { workspace } : {}),
      steps: [{ id: 'code', uses: 'agent', with: { role: 'builder', profile: workspace ? 'read-only' : 'workspace-write', prompt: 'x' } }],
    });
    setup({ workflows: [wf('khai-ro', 'worktree'), wf('mac-dinh'), wf('khong', 'none')] });
    for (const workflowId of ['khai-ro', 'mac-dinh']) {
      expect(await failure(h.call('session.create', { workflowId })), workflowId).toMatchObject({ code: 'validation_failed', reason: 'project_required' });
    }
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    await h.call('session.create', { workflowId: 'khong' });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(1);
  });

  it('workflow / project lạ → not_found', async () => {
    setup();
    expect(await failure(h.call('session.create', { workflowId: 'khong-co', request: 'x' }))).toMatchObject({ code: 'not_found' });
    expect(await failure(h.call('session.create', { workflowId: 'chat', projectId: newId(), request: 'x' }))).toMatchObject({ code: 'not_found' });
  });

  it('02 §7.2: không agent nào dùng được → validation_failed + agentErrors, không tạo session', async () => {
    setup({ resolve: () => ({ ok: false, skipped: [{ ref: { provider: 'claude', model: 'opus' }, reason: 'not_logged_in' }] }) });
    const err = await failure(h.call('session.create', { workflowId: 'chat', request: 'x' }));
    expect(err).toMatchObject({ code: 'validation_failed', agentErrors: { assistant: [{ reason: 'not_logged_in' }] } });
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
  });

  describe('02 §7.2: thứ tự resolve và agent implementer để so diversity', () => {
    const ref = (model: string) => ({ provider: 'fake', model });
    const step = (id: string, role: string, extra: object = {}) => ({ id, uses: 'agent', with: { role, profile: 'read-only', prompt: 'x', ...extra } });
    const write = { profile: 'workspace-write' };
    const wf = (...steps: object[]) => WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'wf', title: 'W', workspace: 'none', steps });
    type Ask = [role: string, implementers: string[], spec?: unknown];
    /** Tạo session với resolver ghi lại lời gọi; mỗi vai trò ra model cùng tên, trừ vai trò trong `fails`. */
    const create = async (workflow: ReturnType<typeof wf>, fails: string[] = []) => {
      const asked: Ask[] = [];
      setup({
        workflows: [workflow], bases: { scout: 'implementer', tester: 'implementer', docs: 'assistant' },
        resolve: (role, ctx) => {
          asked.push([role, (ctx.implementers ?? []).map((r) => r.model), ...(ctx.spec === undefined ? [] : [ctx.spec])] as Ask);
          return fails.includes(role) ? { ok: false, skipped: [{ ref: ref(role), reason: 'diversity' }] } : { ok: true, ref: ref(role), skipped: [], rest: [] };
        },
      });
      const done = h.call<{ session: SessionDetail }>('session.create', { workflowId: 'wf' });
      return { asked, done };
    };

    it('AC-12-18 (engine): vai trò của bước ghi file đầu tiên trước, rồi các vai trò base implementer khác, rồi phần còn lại; vai trò sau nhận mọi agent implementer', async () => {
      const { asked, done } = await create(wf(step('r', 'reviewer'), step('s', 'scout'), step('d', 'docs'), step('t', 'tester', write), step('c', 'implementer', write)));
      const { session } = await done;
      expect(asked).toEqual([
        ['tester', []], ['implementer', ['tester']], ['scout', ['tester', 'implementer']],
        ['reviewer', ['tester', 'implementer', 'scout']], ['docs', ['tester', 'implementer', 'scout']],
      ]);
      expect(Object.keys(JSON.parse(h.db.prepare('SELECT agents_json AS a FROM workflow_snapshots WHERE hash = ?').get<{ a: string }>(session.workflow.hash)?.a ?? '{}') as object).sort())
        .toEqual(['docs', 'implementer', 'reviewer', 'scout', 'tester']);
    });

    it('không có vai trò base implementer → thứ tự bước như cũ, không có gì để so', async () => {
      const { asked, done } = await create(wf(step('r', 'reviewer'), step('p', 'planner'), step('d', 'docs')));
      await done;
      expect(asked).toEqual([['reviewer', []], ['planner', []], ['docs', []]]);
    });

    it('vai trò ở nhiều bước: resolve một lần, `agent` của bước đầu tiên có vai trò đó, kể cả khi bước ghi file đứng sau', async () => {
      const { asked, done } = await create(wf(step('a', 'implementer', { agent: 'fake/a' }), step('b', 'implementer', { ...write, agent: 'fake/b' }), step('r', 'reviewer', { agent: 'fake/r' }), step('r2', 'reviewer')));
      await done;
      expect(asked).toEqual([['implementer', [], 'fake/a'], ['reviewer', ['implementer'], 'fake/r']]);
    });

    it('implementer không chọn được → không đưa vào danh sách để so; agentErrors theo thứ tự bước, không tạo session', async () => {
      const { asked, done } = await create(wf(step('r', 'reviewer'), step('t', 'tester', write), step('c', 'implementer')), ['tester', 'reviewer']);
      const err = await failure(done);
      expect(asked).toEqual([['tester', []], ['implementer', []], ['reviewer', ['implementer']]]);
      expect(err).toMatchObject({ code: 'validation_failed', reason: 'agent_unavailable' });
      expect(Object.keys(err.agentErrors ?? {})).toEqual(['reviewer', 'tester']);
      expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    });
  });

  it('INV-03: không có khoá audit → lỗi, không có dòng session nào (rollback)', async () => {
    setup({ keyring: null });
    await expect(h.call('session.create', { workflowId: 'chat', request: 'x' })).rejects.toThrow();
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
  });
});

describe('kernel/session — newId', () => {
  it('ULID hợp lệ, tăng dần trong cùng mili giây', () => {
    const ids = Array.from({ length: 50 }, () => newId(1_700_000_000_000));
    for (const id of ids) expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(50);
  });

  it('T-12-18: cổng project chặn → trả đúng lỗi của cổng, không tạo session / event; không có project → không gọi cổng', async () => {
    const calls: { projectId: string; workflowId: string; writes: boolean }[] = [];
    const blocked = new ApiFailure({ code: 'validation_failed', message: 'x', reason: 'requires_unmet' });
    const projectGate: ProjectGate = {
      check: (req) => {
        calls.push({ projectId: req.projectId, workflowId: req.entry.workflow.id, writes: req.writes });
        return Promise.resolve(blocked);
      },
    };
    setup({ projectGate });
    const err = await failure(h.call('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'x' }));
    expect(err).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet' });
    expect(calls).toEqual([{ projectId: PROJECT_ID, workflowId: 'chat', writes: false }]);
    expect(count('SELECT COUNT(*) AS n FROM sessions')).toBe(0);
    expect(h.committed).toEqual([]);
    await h.call('session.create', { workflowId: 'chat', request: 'x' });
    expect(calls).toHaveLength(1);
  });

  it('T-12-18: writes theo defaults.writes của step type đã đăng ký; cổng trả null → tạo bình thường', async () => {
    const seen: boolean[] = [];
    const projectGate: ProjectGate = { check: (req) => (seen.push(req.writes), Promise.resolve(null)) };
    setup({ projectGate, agentStep: { ...TEST_AGENT_STEP, defaults: { ...TEST_AGENT_STEP.defaults, writes: true } } });
    const { session: s } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'x' });
    expect(s.state).toBe('queued');
    expect(seen).toEqual([true]);
  });
});
