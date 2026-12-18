// T-10-08 (F10 R1, §6; 02 §3.9): base chốt lúc tạo session → `workspace_pin_json` cùng transaction; khi `running` lần đầu
// tạo worktree từ đúng `baseSha` đã chốt → `workspace_json` + event `workspace_created` cùng transaction; `ctx.workspace`.
import { ApiFailure, WorkflowSchema, type SessionDetail, type Workflow, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepContext } from '../src/runner/index.ts';
import type { ProjectGate, ProjectGateRequest, SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP, fail } from './helpers/fake-agent.ts';
import { CHAT_WORKFLOW, PROJECT_ID } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const WT_PATH = 'D:/aidev-home/worktrees/x';
const GIT_DIR = 'C:/repo/web-shop/.git/worktrees/x';

const BUILD: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1',
  id: 'build',
  title: 'Build',
  workspace: 'worktree',
  input: { request: 'required' },
  steps: [{ id: 'code', uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: 'làm đi' } }],
});

const PIN: WorkspacePin = {
  user: 'le-ba-mui', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 5_000, lfs: false, submodules: false,
  sparse: ['src'], projectBase: true,
};

function gate(pin: WorkspacePin | null = PIN) {
  const calls: string[] = [];
  const reqs: ProjectGateRequest[] = [];
  const g: ProjectGate = {
    check: (req) => (calls.push(`check ${req.workflow.id}`), Promise.resolve(null)),
    prepare: (req) => (calls.push(`prepare ${req.workflow.id}`), reqs.push(req), Promise.resolve({ blocked: null, pin })),
  };
  return { g, calls, reqs };
}

function worktrees(o: { head?: string; errors?: unknown[] } = {}) {
  const created: Parameters<SessionWorktreePort['create']>[0][] = [];
  const pinned: string[] = [];
  const errors = [...(o.errors ?? [])];
  const port: SessionWorktreePort = {
    async create(req) {
      created.push(req);
      const e = errors.shift();
      if (e) throw e;
      return { path: WT_PATH, branch: `aidev/${req.pin.user}/${req.seq}-them-validate`, headSha: o.head ?? req.pin.baseSha, gitDir: GIT_DIR, durationMs: 42 };
    },
    readHead: (r) => (pinned.push(`head ${r.path} ${r.gitDir}`), Promise.resolve(OTHER)),
    changedFiles: (r) => (pinned.push(`changed ${r.path} ${r.gitDir} ${r.baseSha}`), Promise.resolve(['src/a.ts'])),
  };
  return { port, created, pinned };
}

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

function setup(o: { pin?: WorkspacePin | null; wt?: ReturnType<typeof worktrees> | null }) {
  const seen: StepContext[] = [];
  const g = gate(o.pin === undefined ? PIN : o.pin);
  const wt = o.wt === undefined ? worktrees() : o.wt;
  h = chatHarness({
    workflows: [CHAT_WORKFLOW, BUILD],
    projectGate: g.g,
    ...(wt ? { worktrees: wt.port } : {}),
    agentStep: { ...TEST_AGENT_STEP, run: (ctx) => (seen.push(ctx), TEST_AGENT_STEP.run(ctx)) },
  });
  return { h, g, wt, seen };
}

const create = async (c: ChatHarness, workflowId = 'build', extra: Record<string, unknown> = {}) =>
  (await c.call<{ session: SessionDetail }>('session.create', { workflowId, projectId: PROJECT_ID, request: 'Thêm validate', ...extra })).session;
const cols = (c: ChatHarness, id: string) =>
  c.db.prepare('SELECT workspace_pin_json AS pin, workspace_json AS ws FROM sessions WHERE id = ?').get<{ pin: string | null; ws: string | null }>(id);

describe('kernel — workspace của session (T-10-08)', () => {
  it('AC-10-15 (engine): workflow worktree → prepare (kèm base của session.create), pin ghi cùng transaction tạo session; chat → check, không pin', async () => {
    const { h: c, g } = setup({});
    const s = await create(c, 'build', { base: { kind: 'local', branch: 'main' } });
    expect(g.calls).toEqual(['prepare build']);
    expect(g.reqs[0]?.base).toEqual({ kind: 'local', branch: 'main' });
    expect(JSON.parse(cols(c, s.id)?.pin ?? 'null')).toEqual(PIN);
    const chat = await create(c, 'chat');
    expect(g.calls).toEqual(['prepare build', 'check chat']);
    expect(cols(c, chat.id)?.pin).toBeNull();
  });

  it('cổng prepare chặn → không tạo session; pin sai WorkspacePinSchema → không tạo session', async () => {
    const blocked = new ApiFailure({ code: 'validation_failed', message: 'x', reason: 'base_unavailable' });
    h = chatHarness({ workflows: [BUILD], projectGate: { check: () => Promise.resolve(null), prepare: () => Promise.resolve({ blocked }) } });
    await expect(create(h)).rejects.toMatchObject({ error: { reason: 'base_unavailable' } });
    h.dispose();
    const bad = { ...PIN, baseSha: 'main' };
    h = chatHarness({ workflows: [BUILD], projectGate: { check: () => Promise.resolve(null), prepare: () => Promise.resolve({ blocked: null, pin: bad }) } });
    await expect(create(h)).rejects.toThrow();
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('F10 R1, INV-03: running lần đầu → tạo worktree từ baseSha đã chốt; workspace_json + workspace_created cùng transaction, trước bước đầu', async () => {
    const { h: c, wt, seen } = setup({});
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt?.created).toHaveLength(1);
    expect(wt?.created[0]).toMatchObject({ repo: 'C:/repo/web-shop', sessionId: s.id, seq: s.seq, title: 'Thêm validate', workflowId: 'build', pin: PIN });
    expect(JSON.parse(cols(c, s.id)?.ws ?? 'null')).toEqual({
      path: WT_PATH, gitDir: GIT_DIR, branch: `aidev/le-ba-mui/${s.seq}-them-validate`, baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main',
      fetchedAt: 5_000, sparse: ['src'], lfs: false, submodules: false,
    });
    const types = c.committed.filter((e) => e.sessionId === s.id).map((e) => e.type);
    expect(types.indexOf('workspace_created')).toBeGreaterThan(types.indexOf('session_state'));
    expect(types.indexOf('workspace_created')).toBeLessThan(types.indexOf('step_started'));
    const ev = c.committed.find((e) => e.type === 'workspace_created');
    expect(ev?.payload).toEqual({
      path: WT_PATH, branch: `aidev/le-ba-mui/${s.seq}-them-validate`, baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', durationMs: 42,
    });
    // ctx.workspace: đường dẫn, branch, baseSha, HEAD, file đổi so với baseSha đã chốt — lệnh git chạy với gitDir đã ghim.
    const w = seen[0]?.workspace;
    expect(w).toMatchObject({ path: WT_PATH, branch: `aidev/le-ba-mui/${s.seq}-them-validate`, baseSha: BASE });
    expect(await w?.head()).toBe(OTHER);
    expect(await w?.changedFiles()).toEqual(['src/a.ts']);
    expect(wt?.pinned).toEqual([`head ${WT_PATH} ${GIT_DIR}`, `changed ${WT_PATH} ${GIT_DIR} ${BASE}`]);
    // Agent chạy trong worktree, không phải thư mục project của dev; ctx.project giữ project thật.
    expect(c.fake.inputs[0]?.cwd).toBe(WT_PATH);
    expect(seen[0]?.project?.path).toBe('C:/repo/web-shop');
  });

  it('session không có pin (chat có project) → không tạo worktree, không có ctx.workspace', async () => {
    const { h: c, wt, seen } = setup({});
    const s = await create(c, 'chat');
    await c.settle();
    expect(wt?.created).toEqual([]);
    expect(seen[0]?.workspace).toBeUndefined();
    expect(cols(c, s.id)?.ws).toBeNull();
    expect(c.committed.some((e) => e.type === 'workspace_created')).toBe(false);
  });

  it('tạo worktree lỗi → failed workspace_error resumable, chưa chạy bước; resume tạo lại từ cùng baseSha', async () => {
    const wt = worktrees({ errors: [new Error('index.lock')] });
    const { h: c, seen } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    expect(seen).toEqual([]);
    expect(cols(c, s.id)?.ws).toBeNull();
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt.created.map((r) => r.pin.baseSha)).toEqual([BASE, BASE]);
  });

  it('lỗi có code config_error (thiếu git lfs) → failed config_error', async () => {
    const { h: c } = setup({ wt: worktrees({ errors: [Object.assign(new Error('lfs'), { code: 'config_error' })] }) });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'config_error' });
  });

  it('Q-F10-1: worktree không ở baseSha đã chốt → workspace_error, không ghi workspace_json; chưa nối port → workspace_error', async () => {
    const { h: c } = setup({ wt: worktrees({ head: OTHER }) });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(cols(c, s.id)?.ws).toBeNull();
    c.dispose();
    const { h: d } = setup({ wt: null });
    const t = await create(d);
    await d.settle();
    expect(d.row(t.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
  });

  it('chạy lại sau khi đã có worktree (resume) → dùng workspace_json, không tạo lại, không thêm workspace_created', async () => {
    const { h: c, wt, seen } = setup({});
    c.fake.push(fail('internal'));
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id).state).toBe('failed');
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt?.created).toHaveLength(1);
    expect(c.committed.filter((e) => e.type === 'workspace_created')).toHaveLength(1);
    expect(seen.map((x) => x.workspace?.path)).toEqual([WT_PATH, WT_PATH]);
  });
});
