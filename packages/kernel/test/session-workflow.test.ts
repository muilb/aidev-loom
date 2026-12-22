// T-05-12 (F05 plan §11.2, 02 §3.9, §13): workflow của session tra ở đúng commit base đã chốt. Danh mục và cổng project là bản giả
// ghi lại thứ tự gọi; git thật + remote bare ở `engine-host/test/project-sessions.test.ts`.
import { ApiFailure, WorkflowSchema, type SessionDetail, type Workflow, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import { recover } from '../src/recover/index.ts';
import { createSession } from '../src/session/index.ts';
import type { ProjectGateCheckRequest, SessionWorktreePort, SnapshotScope, WorkflowEntry } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { CHAT_WORKFLOW, PROJECT_ID, testHash } from './helpers/runtime-stub.ts';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const FORK = 'f'.repeat(40);
const PIN: WorkspacePin = { user: 'mui', baseSha: NEW, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true };

const flow = (title: string, over: Record<string, unknown> = {}): Workflow =>
  WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'fix', title, workspace: 'worktree', steps: [{ id: 's', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x' } }], ...over });
const NONE = { workspace: 'none' };
type Version = { workflow: Workflow; source?: WorkflowEntry['source'] };

const worktrees: SessionWorktreePort = {
  create: (req) => Promise.resolve({ path: `D:/wt/${req.sessionId}`, branch: 'aidev/mui/1-x', headSha: req.pin.baseSha, gitDir: 'C:/repo/.git/worktrees/x', durationMs: 1 }),
  readHead: () => Promise.resolve(NEW),
  changedFiles: () => Promise.resolve([]),
  captureConfig: (r) => Promise.resolve({ worktree: r.path, salt: '0'.repeat(32), files: [], modulesDirs: [] }),
  enforceConfig: () => Promise.resolve({ changes: [] }),
};

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

/** `at`: bản ở từng commit (`default` = commit cấu hình mặc định `OLD`); vắng = không có workflow. */
function setup(at: Record<string, Version | undefined>, o: { pinSha?: string; blocked?: 'pin' | 'check'; gate?: false; noPin?: true; fails?: string; configAt?: string | null; byCommit?: false; workspace?: 'ok' | 'namespace_missing' | 'lfs_missing'; extraSteps?: StepType[] } = {}) {
  const log: string[] = [];
  const checks: ProjectGateCheckRequest[] = [];
  const scopes: SnapshotScope[] = [];
  const agents: (string | undefined)[] = [];
  const denied = (code: 'validation_failed' | 'trust_required', reason: string) => new ApiFailure({ code, message: reason, reason });
  const versions: Record<string, Version | undefined> = { ...at };
  const name = (sha: string | undefined) => (sha === undefined ? 'mặc định' : sha[0]);
  h = chatHarness({
    lookup: {
      byCommit: (id) => o.byCommit !== false && id !== 'chat',
      get(id, q) {
        log.push(`tra ${name(q.sha)}`);
        if (o.fails === name(q.sha)) return Promise.reject(new Error('git lỗi'));
        if (id === 'chat') return Promise.resolve({ workflow: CHAT_WORKFLOW, source: 'built-in', hash: testHash(CHAT_WORKFLOW) });
        const v = versions[q.sha ?? 'default'];
        const configAt = o.configAt === undefined ? (q.sha ?? OLD) : (o.configAt ?? undefined);
        return Promise.resolve(v && { workflow: v.workflow, source: v.source ?? 'project', hash: testHash(v.workflow), ...(configAt === undefined ? {} : { configAt }) });
      },
    },
    ...(o.gate === false ? {} : {
      projectGate: {
        ...(o.noPin ? {} : {
          pin: (req) => {
            log.push(`chốt ${req.forkSha?.[0] ?? req.base?.branch ?? 'mặc định'}`);
            return Promise.resolve(o.blocked === 'pin' ? { blocked: denied('validation_failed', 'base_unavailable') } : { blocked: null, pin: { ...PIN, baseSha: req.forkSha ?? o.pinSha ?? NEW } });
          },
        }),
        ...(o.workspace === undefined ? {} : {
          workspace: (req) => {
            log.push(`worktree ${req.pin.baseSha[0] ?? '-'}`);
            return Promise.resolve(o.workspace === 'ok' ? { blocked: null, pin: { ...PIN, ...req.pin, user: 'khac' } } : { blocked: denied('validation_failed', o.workspace ?? '') });
          },
        }),
        check: (req) => {
          log.push(`kiểm ${req.entry.workflow.title} ${req.pin?.baseSha[0] ?? '-'}`);
          checks.push(req);
          return Promise.resolve(o.blocked === 'check' ? denied('trust_required', 'x') : null);
        },
      },
    }),
    resolve: (_role, ctx) => (agents.push(ctx.configAt), { ok: true, ref: { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] }),
    snapshotSlots: [{ key: 'policy', build: (scope) => (scopes.push(scope), Promise.resolve(null)) }],
    worktrees,
    ...(o.extraSteps ? { extraSteps: o.extraSteps } : {}),
  });
  return { h, log, checks, scopes, agents, versions };
}

const create = async (c: ChatHarness, extra: Record<string, unknown> = {}) =>
  (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'fix', projectId: PROJECT_ID, ...extra })).session;
const fails = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  throw new Error('không ném lỗi');
};
const count = (c: ChatHarness) => c.db.prepare('SELECT (SELECT COUNT(*) FROM sessions) + (SELECT COUNT(*) FROM workflow_snapshots) + (SELECT COUNT(*) FROM events) AS n').get<{ n: number }>()?.n;
const stored = (c: ChatHarness, id: string) => {
  const r = c.db.prepare('SELECT w.workflow_json AS w, s.workspace_pin_json AS p FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ w: string; p: string | null }>(id);
  const w = JSON.parse(r?.w ?? '{}') as { source: string; workflow: Workflow };
  return [w.source, w.workflow.title, r?.p ? (JSON.parse(r.p) as WorkspacePin).baseSha : null];
};
const CHANGED = { code: 'conflict', reason: 'workflow_changed' };

describe('kernel — workflow của session tra ở commit base đã chốt (T-05-12)', () => {
  it('AC-05-16 (lõi), INV-04: tra tạm, chốt base, tra lại ở base rồi mới kiểm; bản đã kiểm là bản vào snapshot, mọi nguồn đọc cùng commit', async () => {
    const t = setup({ default: { workflow: flow('Cũ') }, [NEW]: { workflow: flow('Mới') } });
    const s = await create(t.h);
    expect(t.log).toEqual(['tra mặc định', 'chốt mặc định', 'tra b', 'kiểm Mới b']);
    expect(stored(t.h, s.id)).toEqual(['project', 'Mới', NEW]);
    expect(t.checks[0]).toMatchObject({ entry: { source: 'project', configAt: NEW }, pin: { baseSha: NEW } });
    // Cùng một object: bên cài lấy prompt theo đúng bản cổng đã kiểm.
    expect(t.scopes[0]?.entry).toBe(t.checks[0]?.entry);
    expect([t.scopes[0]?.configAt, ...t.agents]).toEqual([NEW, NEW]);
  });

  it('base trùng commit đã đọc → không tra lại; bản built-in không đọc commit nào vẫn được tra lại ở base', async () => {
    const same = setup({ default: { workflow: flow('Cũ') } }, { pinSha: OLD });
    expect(stored(same.h, (await create(same.h)).id)).toEqual(['project', 'Cũ', OLD]);
    expect(same.log).toEqual(['tra mặc định', 'chốt mặc định', 'kiểm Cũ a']);
    same.h.dispose();
    const builtIn: Version = { workflow: flow('Gốc'), source: 'built-in' };
    const off = setup({ default: builtIn, [NEW]: builtIn }, { configAt: null });
    const s = await create(off.h);
    expect(off.log).toEqual(['tra mặc định', 'chốt mặc định', 'tra b', 'kiểm Gốc b']);
    expect(stored(off.h, s.id)).toEqual(['built-in', 'Gốc', NEW]);
    expect([off.scopes[0]?.configAt, ...off.agents]).toEqual([NEW, NEW]);
  });

  it('người dùng chọn base → chốt trước, tra một lần ở đó; workflow không có worktree chỉ giữ commit của base', async () => {
    const t = setup({ [NEW]: { workflow: flow('Ở nhánh') } });
    expect(stored(t.h, (await create(t.h, { base: { kind: 'remote', branch: 'dev' } })).id)).toEqual(['project', 'Ở nhánh', NEW]);
    expect(t.log).toEqual(['chốt dev', 'tra b', 'kiểm Ở nhánh b']);
    t.h.dispose();
    const none = setup({ default: { workflow: flow('Mặc định', NONE) }, [NEW]: { workflow: flow('Ở nhánh', NONE) } });
    expect(stored(none.h, (await create(none.h, { base: { kind: 'local', branch: 'dev' } })).id)).toEqual(['project', 'Ở nhánh', null]);
    expect(none.checks[0]?.pin?.baseSha).toBe(NEW);
    expect([none.scopes[0]?.configAt, ...none.agents]).toEqual([NEW, NEW]);
  });

  it('namespace, git lfs chỉ kiểm khi có worktree, sau khi chốt bản workflow và trước phần tin cậy; kết quả lưu vào session', async () => {
    const base = { kind: 'local', branch: 'dev' };
    const versions = { default: { workflow: flow('Cũ') }, [NEW]: { workflow: flow('Mới') } };
    const t = setup(versions, { workspace: 'ok' });
    const s = await create(t.h);
    expect(t.log).toEqual(['tra mặc định', 'chốt mặc định', 'tra b', 'worktree b', 'kiểm Mới b']);
    expect(JSON.parse(t.h.db.prepare('SELECT workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ p: string }>(s.id)?.p ?? '{}')).toMatchObject({ user: 'khac', baseSha: NEW });
    t.h.dispose();
    for (const workspace of ['namespace_missing', 'lfs_missing'] as const) {
      const e = setup({ ...versions, [NEW]: { workflow: flow('Mới') } }, { workspace, blocked: 'check' });
      for (const extra of [{}, { base }]) expect(await fails(create(e.h, extra)), workspace).toMatchObject({ reason: workspace });
      expect([e.checks, count(e.h)]).toEqual([[], 0]);
      e.h.dispose();
      const none = setup({ [NEW]: { workflow: flow('Xem', NONE) } }, { workspace });
      expect(stored(none.h, (await create(none.h, { base })).id)).toEqual(['project', 'Xem', null]);
      expect(none.log).toEqual(['chốt dev', 'tra b', 'kiểm Xem b']);
      none.h.dispose();
    }
    h = undefined;
  });

  it('chỉ chạy built-in (cờ tắt): workflow không có worktree bỏ qua base đã chọn; có worktree thì chốt đúng base đó', async () => {
    const builtIn = (w: Workflow): Version => ({ workflow: w, source: 'built-in' });
    const base = { kind: 'local', branch: 'dev' };
    const none = setup({ default: builtIn(flow('Xem', NONE)) }, { byCommit: false, configAt: null, blocked: 'pin' });
    expect(stored(none.h, (await create(none.h, { base })).id)).toEqual(['built-in', 'Xem', null]);
    expect(none.log).toEqual(['tra mặc định', 'kiểm Xem -']);
    expect(none.scopes[0]?.configAt).toBeUndefined();
    none.h.dispose();
    const wt = setup({ default: builtIn(flow('Gốc')), [NEW]: builtIn(flow('Gốc')) }, { byCommit: false, configAt: null });
    expect(stored(wt.h, (await create(wt.h, { base })).id)).toEqual(['built-in', 'Gốc', NEW]);
    expect(wt.log).toEqual(['tra mặc định', 'chốt dev', 'tra b', 'kiểm Gốc b']);
  });

  it('02 §3.9: `workspace: none` và chat không chốt base (không fetch); nguồn snapshot đọc ở commit đã tra workflow', async () => {
    const t = setup({ default: { workflow: flow('Xem', NONE) } });
    expect(stored(t.h, (await create(t.h)).id)).toEqual(['project', 'Xem', null]);
    expect(t.log).toEqual(['tra mặc định', 'kiểm Xem -']);
    expect([t.scopes[0]?.configAt, ...t.agents]).toEqual([OLD, OLD]);
    t.log.length = 0;
    await create(t.h, { workflowId: 'chat', request: 'x', base: { kind: 'local', branch: 'dev' } });
    expect(t.log).toEqual(['tra mặc định', 'kiểm Chat -']);
    expect([t.scopes[1]?.configAt, t.agents[1]]).toEqual([undefined, undefined]);
  });

  it('AC-05-18 (lõi), 02 §13: khác bản đã xem trước, không còn, hoặc không còn dùng worktree ở base → conflict / workflow_changed trước phần tin cậy; không ghi gì', async () => {
    const seen = (w: Workflow, source = 'project') => ({ expectedWorkflow: { source, hash: testHash(w) } });
    const [cu, moi] = [flow('Cũ'), flow('Mới')];
    const t = setup({ default: { workflow: cu }, [NEW]: { workflow: moi } }, { blocked: 'check' });
    const before = count(t.h);
    expect(await fails(create(t.h, seen(cu)))).toMatchObject(CHANGED);
    // Cùng nội dung mà khác nguồn cũng là bản khác.
    expect(await fails(create(t.h, seen(moi, 'built-in')))).toMatchObject(CHANGED);
    expect(t.checks).toEqual([]);
    expect(await fails(create(t.h, seen(moi)))).toMatchObject({ code: 'trust_required' });
    t.versions[NEW] = undefined;
    expect(await fails(create(t.h))).toMatchObject(CHANGED);
    t.versions[NEW] = { workflow: flow('Mới', NONE) };
    expect(await fails(create(t.h))).toMatchObject(CHANGED);
    // Không có ngay từ đầu: đã xem trước → đổi, chưa xem → không có workflow.
    t.versions['default'] = undefined;
    expect(await fails(create(t.h, seen(cu)))).toMatchObject(CHANGED);
    expect(await fails(create(t.h))).toMatchObject({ code: 'not_found' });
    expect(count(t.h)).toBe(before);
    expect(t.checks).toHaveLength(1);
  });

  it('khớp bản đã xem trước → tạo được, kể cả session không có project', async () => {
    const t = setup({ default: { workflow: flow('Cũ', NONE), source: 'built-in' } });
    const expectedWorkflow = { source: 'built-in', hash: testHash(flow('Cũ', NONE)) };
    await create(t.h, { projectId: undefined, expectedWorkflow });
    expect(await fails(create(t.h, { projectId: undefined, expectedWorkflow: { ...expectedWorkflow, hash: '0'.repeat(64) } }))).toMatchObject(CHANGED);
    expect(t.log.filter((x) => !x.startsWith('tra'))).toEqual([]);
  });

  it('02 §13: chốt base bị chặn đứng trước mọi lý do khác; đọc git lỗi ở lần tra nào cũng báo lỗi, không ra bản của nguồn khác', async () => {
    const t = setup({ default: { workflow: flow('Cũ') } }, { blocked: 'pin' });
    expect(await fails(create(t.h, { expectedWorkflow: { source: 'project', hash: '0'.repeat(64) } }))).toMatchObject({ reason: 'base_unavailable' });
    t.h.dispose();
    for (const at of ['mặc định', 'b']) {
      const e = setup({ default: { workflow: flow('Cũ') }, [NEW]: { workflow: flow('Mới') } }, { fails: at });
      await expect(create(e.h), at).rejects.toThrow('git lỗi');
      expect(count(e.h)).toBe(0);
      e.h.dispose();
    }
    h = undefined;
  });

  it('INV-21: workflow của project chỉ chạy khi có cổng kiểm tin cậy và đọc ở đúng commit cấu hình của session', async () => {
    const both = { default: { workflow: flow('Cũ', NONE) }, [NEW]: { workflow: flow('Mới') } };
    for (const [why, o, base] of [
      ['không có cổng', { gate: false }, undefined], ['không biết commit', { configAt: null }, undefined], ['commit khác base', { configAt: OLD }, { kind: 'local', branch: 'dev' }],
    ] as const) {
      const t = setup(both, o);
      await expect(create(t.h, base ? { base } : {}), why).rejects.toThrow(/không phải commit cấu hình/);
      expect(count(t.h), why).toBe(0);
      t.h.dispose();
    }
    h = undefined;
  });

  it('cổng chưa nối tiền kiểm workspace → session không có worktree, dùng bản và commit đã tra', async () => {
    const t = setup({ default: { workflow: flow('Cũ') } }, { noPin: true });
    expect(stored(t.h, (await create(t.h)).id)).toEqual(['project', 'Cũ', null]);
    expect(t.log).toEqual(['tra mặc định', 'kiểm Cũ -']);
    expect(t.scopes[0]?.configAt).toBe(OLD);
  });

  it('F10 R8: fork tra một lần ở commit nguồn, không lấy snapshot của nguồn; id ra workflow không có worktree → fork_needs_worktree', async () => {
    const commit: StepType = { id: 'git.commit', parseConfig: () => ({}), defaults: { timeoutMin: 5, resumable: true, writes: false }, run: () => Promise.resolve({ status: 'passed', output: { sha: FORK, empty: false }, findings: [] }) };
    const steps = { steps: [{ id: 'c', uses: 'git.commit' }] };
    const t = setup({ default: { workflow: flow('Nguồn', steps) }, [NEW]: { workflow: flow('Nguồn', steps) }, [FORK]: { workflow: flow('Ở commit nguồn', steps) } }, { extraSteps: [commit] });
    const src = await create(t.h);
    await t.h.settle();
    expect(t.h.row(src.id).state).toBe('succeeded');
    t.log.length = 0;
    const fork = async () => (await t.h.call<{ session: SessionDetail }>('session.fork', { sessionId: src.id })).session;
    expect(stored(t.h, (await fork()).id)).toEqual(['project', 'Ở commit nguồn', FORK]);
    expect(t.log).toEqual(['chốt f', 'tra f', 'kiểm Ở commit nguồn f']);
    // Gọi thẳng không kèm `base` cũng tra ở commit fork, không tra tạm ở commit mặc định.
    t.log.length = 0;
    await createSession(t.h.services, t.h.rt, () => {}, { workflowId: 'fix', projectId: PROJECT_ID, params: {} }, { parentId: src.id, forkSha: FORK });
    expect(t.log).toEqual(['chốt f', 'tra f', 'kiểm Ở commit nguồn f']);
    t.versions[FORK] = { workflow: flow('Không worktree', NONE) };
    expect(await fails(fork())).toMatchObject({ reason: 'fork_needs_worktree' });
    t.versions[FORK] = undefined;
    expect(await fails(fork())).toMatchObject({ code: 'not_found' });
  });

  it('INV-04: chạy, khôi phục sau khởi động lại và chạy tiếp chỉ đọc snapshot, không tra danh mục; "Chạy lại" là session mới nên tra lại', async () => {
    let fail = true;
    const step: StepType = {
      id: 'thu', parseConfig: () => ({}), defaults: { timeoutMin: 5, resumable: true, writes: false },
      run: () => Promise.resolve(fail ? { status: 'failed', reason: 'step_failed', findings: [] } : { status: 'passed', output: {}, findings: [] }),
    };
    const steps = { steps: [{ id: 'thu', uses: 'thu' }] };
    const t = setup({ default: { workflow: flow('Lúc tạo', steps) }, [NEW]: { workflow: flow('Lúc tạo', steps) } }, { extraSteps: [step] });
    const s = await create(t.h);
    const gone = { ...t.versions };
    t.versions['default'] = undefined;
    t.versions[NEW] = undefined;
    t.log.length = 0;
    await t.h.settle();
    expect(t.h.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    // Engine tắt lúc session đang chạy, mở lại với executor khác.
    t.h.db.prepare("UPDATE sessions SET state = 'running' WHERE id = ?").run(s.id);
    expect(recover(t.h.services, 'exec-moi').interrupted).toEqual([s.id]);
    fail = false;
    await t.h.call('session.resume', { sessionId: s.id });
    await t.h.settle();
    expect(t.h.row(s.id).state).toBe('succeeded');
    expect(t.log).toEqual([]);
    expect(stored(t.h, s.id)).toEqual(['project', 'Lúc tạo', NEW]);
    Object.assign(t.versions, gone, { [NEW]: { workflow: flow('Lúc chạy lại', steps) } });
    expect(stored(t.h, (await create(t.h)).id)).toEqual(['project', 'Lúc chạy lại', NEW]);
  });
});
