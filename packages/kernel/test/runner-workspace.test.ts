// T-10-08 (F10 R1, §6; 02 §3.9): base chốt lúc tạo session → `workspace_pin_json` cùng transaction; khi `running` lần đầu
// tạo worktree từ đúng `baseSha` đã chốt → `workspace_json` + event `workspace_created` cùng transaction; `ctx.workspace`.
import {
  ApiFailure, apiError, pinStartSha, GIT_CONFIG_ERROR_MESSAGE_MAX, GitConfigFailureOutputSchema, WorkflowSchema, type GitConfigEnforceResult, type GitConfigSnapshot,
  type SessionDetail, type Workflow, type WorkspacePin,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { failureOutput } from '../src/runner/git-config-guard.ts';
import type { StepContext, StepType } from '../src/runner/index.ts';
import { type ProjectGate, type ProjectGatePinRequest, type PrTarget, runtimeOf, type SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP, fail, reply } from './helpers/fake-agent.ts';
import { CHAT_WORKFLOW, PROJECT_ID, THROWING_GATEWAYS } from './helpers/runtime-stub.ts';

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
  const reqs: ProjectGatePinRequest[] = [];
  const g: ProjectGate = {
    check: (req) => (calls.push(`check ${req.entry.workflow.id} ${req.pin?.baseSha.slice(0, 4) ?? '-'}`), Promise.resolve(null)),
    pin: (req) => (calls.push('pin'), reqs.push(req), Promise.resolve({ blocked: null, pin })),
  };
  return { g, calls, reqs };
}

const SNAP: GitConfigSnapshot = { worktree: WT_PATH, salt: '0'.repeat(32), files: [], modulesDirs: [] };
const HOOKS: GitConfigEnforceResult = {
  changes: [{ file: 'C:/repo/web-shop/.git/config', scope: 'repo', kind: 'added', key: 'core.hookspath', values: ['/tmp/h'], restored: true }],
};

/** Hành vi chặn cấu hình git của port giả: kết quả `enforceConfig` lần lượt (vắng = không đổi), lỗi `captureConfig` lần lượt. */
interface GuardScript {
  enforce?: (GitConfigEnforceResult | Error)[];
  capture?: (Error | null)[];
}

function worktrees(o: { head?: string; current?: string; errors?: unknown[]; guard?: GuardScript } = {}) {
  const created: Parameters<SessionWorktreePort['create']>[0][] = [];
  const pinned: string[] = [];
  /** `fileStates` (mốc file của bước ghi, T-06-59): commit được so. */
  const states: string[] = [];
  /** Thứ tự gọi chặn cấu hình git: `capture <path> <gitDir>`, `enforce <salt>`. */
  const guard: string[] = [];
  const enforce = [...(o.guard?.enforce ?? [])];
  const capture = [...(o.guard?.capture ?? [])];
  const errors = [...(o.errors ?? [])];
  const port: SessionWorktreePort = {
    async create(req) {
      created.push(req);
      const e = errors.shift();
      if (e) throw e;
      return { path: WT_PATH, branch: `aidev/${req.pin.user}/${req.seq}-them-validate`, headSha: o.head ?? pinStartSha(req.pin), gitDir: GIT_DIR, durationMs: 42 };
    },
    readHead: (r) => (pinned.push(`head ${r.path} ${r.gitDir}`), Promise.resolve(o.current ?? BASE)),
    changedFiles: (r) => (pinned.push(`changed ${r.path} ${r.gitDir} ${r.baseSha}`), Promise.resolve(['src/a.ts'])),
    fileStates: (r) => (states.push(r.baseSha), Promise.resolve({ 'src/a.ts': 'h' })),
    captureConfig(r) {
      guard.push(`capture ${r.path} ${r.gitDir}`);
      const e = capture.shift();
      return e ? Promise.reject(e) : Promise.resolve(SNAP);
    },
    enforceConfig(r) {
      guard.push(`enforce ${r.snapshot.salt}`);
      const next = enforce.shift() ?? { changes: [] };
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
  };
  return { port, created, pinned, states, guard };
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
  it('AC-10-15 (engine): workflow worktree → chốt base (kèm base của session.create) rồi kiểm, pin ghi cùng transaction tạo session; chat → chỉ kiểm, không chốt base', async () => {
    const { h: c, g } = setup({});
    const s = await create(c, 'build', { base: { kind: 'local', branch: 'main' } });
    expect(g.calls).toEqual(['pin', 'check build bbbb']);
    expect(g.reqs[0]?.base).toEqual({ kind: 'local', branch: 'main' });
    expect(JSON.parse(cols(c, s.id)?.pin ?? 'null')).toEqual(PIN);
    const chat = await create(c, 'chat');
    expect(g.calls).toEqual(['pin', 'check build bbbb', 'check chat -']);
    expect(cols(c, chat.id)?.pin).toBeNull();
  });

  it('chốt base bị chặn → không tạo session; pin sai WorkspacePinSchema → không tạo session', async () => {
    const blocked = new ApiFailure({ code: 'validation_failed', message: 'x', reason: 'base_unavailable' });
    h = chatHarness({ workflows: [BUILD], projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked }) } });
    await expect(create(h)).rejects.toMatchObject({ error: { reason: 'base_unavailable' } });
    h.dispose();
    const bad = { ...PIN, baseSha: 'main' };
    h = chatHarness({ workflows: [BUILD], projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin: bad }) } });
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
    expect(await w?.head()).toBe(BASE);
    expect(await w?.changedFiles()).toEqual(['src/a.ts']);
    expect(wt?.pinned).toEqual([`head ${WT_PATH} ${GIT_DIR}`, `changed ${WT_PATH} ${GIT_DIR} ${BASE}`]);
    // T-06-59: lần chạy đầu của bước không có việc dở, dù worktree có file chưa commit (`runner-step-files.test.ts`).
    expect(await w?.pendingFiles?.()).toEqual([]);
    // Agent chạy trong worktree, không phải thư mục project của dev; ctx.project giữ project thật.
    expect(c.fake.inputs[0]?.cwd).toBe(WT_PATH);
    expect(seen[0]?.project?.path).toBe('C:/repo/web-shop');
  });

  it('INV-12: khoá trong đường dẫn worktree bị che ở event workspace_created, workspace_json giữ đường dẫn thật', async () => {
    const wt = worktrees();
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const dir = `${WT_PATH}/ghp_${'a1B2'.repeat(9)}`;
    const make = wt.port.create.bind(wt.port);
    wt.port.create = async (req, ...rest) => ({ ...(await make(req, ...rest)), path: dir });
    const { h: c } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.committed.find((e) => e.type === 'workspace_created')?.payload).toMatchObject({ path: `${WT_PATH}/[REDACTED]` });
    expect(JSON.parse(cols(c, s.id)?.ws ?? 'null')).toMatchObject({ path: dir });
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

const stepRuns = (c: ChatHarness, id: string) =>
  c.db.prepare('SELECT state, reason, output_json AS out FROM step_runs WHERE session_id = ? ORDER BY id').all<{ state: string; reason: string | null; out: string | null }>(id);
const failedDetail = (c: ChatHarness, id: string) =>
  c.committed.filter((e) => e.sessionId === id && e.type === 'session_state' && (e.payload as { to?: string }).to === 'failed').at(-1)?.payload;
const wsJson = (c: ChatHarness, id: string) => JSON.parse(cols(c, id)?.ws ?? 'null') as { gitConfig?: unknown } | null;

describe('kernel — chặn agent đổi cấu hình git dùng chung (T-10-08, review #245)', () => {
  it('AC-10-18 (engine): mỗi lượt agent: chụp ngay trước (ghi workspace_json.gitConfig), so sau khi agent dừng, gỡ ảnh chụp khi không đổi', async () => {
    const { h: c, wt } = setup({});
    const during: unknown[] = [];
    let id = '';
    c.fake.push(() => {
      wt?.guard.push('agent');
      during.push(wsJson(c, id)?.gitConfig);
      return reply('xong');
    });
    const s = await create(c);
    id = s.id;
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt?.guard).toEqual([`capture ${WT_PATH} ${GIT_DIR}`, 'agent', `enforce ${SNAP.salt}`]);
    expect(during).toEqual([SNAP]);
    expect(wsJson(c, s.id)?.gitConfig).toBeUndefined();
  });

  it('agent đổi core.hooksPath → bước failed workspace_error, output_json.gitConfig = kết quả so; session failed resumable; chạy tiếp = chụp lại', async () => {
    const wt = worktrees({ guard: { enforce: [HOOKS] } });
    const { h: c, seen } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    const [sr] = stepRuns(c, s.id);
    expect(sr).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    const out = JSON.parse(sr?.out ?? '{}') as { gitConfig?: unknown; gitConfigError?: { cause: string; message: string } };
    expect(out.gitConfig).toEqual(HOOKS);
    expect(out.gitConfigError?.cause).toBe('git_config_changed');
    expect(out.gitConfigError?.message).toContain('core.hookspath');
    expect(failedDetail(c, s.id)).toMatchObject({ reason: 'workspace_error', stepReason: 'workspace_error', cause: 'git_config_changed' });
    expect(wsJson(c, s.id)?.gitConfig).toBeUndefined();
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt.guard.filter((g) => g.startsWith('capture'))).toHaveLength(2);
    // F06 R15 (T-06-22): lớp bọc chuyển tiếp `previous` — lần chạy hai thấy phiên của lần đầu.
    expect(await seen[1]?.agents.previous?.('builder')).toMatchObject({ sdkSessionId: 'sdk-fake', sameProvider: true });
    // F15 R46 (T-15-23): và `model`.
    expect(await seen[1]?.agents.model?.('builder')).toMatchObject({ id: 'fake-large' });
  });

  it('T-05-14: bước trong worktree mở plugin của lượt theo đúng lệnh nó gọi', async () => {
    const seen: StepContext[] = [];
    const opened: unknown[] = [];
    h = chatHarness({
      workflows: [CHAT_WORKFLOW, BUILD], projectGate: gate().g, worktrees: worktrees().port,
      snapshotSlots: [{ key: 'plugin', build: () => Promise.resolve({ hash: 'h1' }) }], openPlugin: (slot, command) => (opened.push([slot, command]), Promise.resolve(null)),
      agentStep: { ...TEST_AGENT_STEP, run: (ctx) => (seen.push(ctx), TEST_AGENT_STEP.run(ctx)) },
    });
    await create(h);
    await h.settle();
    await expect(seen[0]?.agents.plugin?.('hello')).rejects.toThrow('plugin snapshot');
    expect(opened).toEqual([[{ hash: 'h1' }, 'hello']]);
  });

  it('chụp không được (vd hơn 512 khoá nguy hiểm, fail-closed) → agent không chạy, bước failed workspace_error kèm lý do rõ', async () => {
    const limit = Object.assign(new Error('Cấu hình git C:/x/config có 513 khoá nguy hiểm, quá trần 512'), { code: 'workspace_error', reason: 'git_config_too_large' });
    const wt = worktrees({ guard: { capture: [limit] } });
    const { h: c } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.fake.inputs).toHaveLength(0);
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    const out = JSON.parse(stepRuns(c, s.id)[0]?.out ?? '{}') as { gitConfig?: unknown; gitConfigError?: { cause: string; message: string } };
    expect(out.gitConfig).toBeUndefined();
    expect(out.gitConfigError).toMatchObject({ cause: 'git_config_unchecked' });
    expect(out.gitConfigError?.message).toContain('513 khoá');
    expect(wt.guard).toEqual([`capture ${WT_PATH} ${GIT_DIR}`]);
  });

  it('so lỗi → bước failed, ảnh chụp giữ lại; lần chạy sau so lại ảnh chụp đó trước khi bước chạy (engine dừng giữa lượt agent)', async () => {
    const wt = worktrees({ guard: { enforce: [new Error('git không chạy được'), HOOKS] } });
    const { h: c } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(failedDetail(c, s.id)).toMatchObject({ cause: 'git_config_unchecked' });
    expect(wsJson(c, s.id)?.gitConfig).toEqual(SNAP);
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    // Ảnh chụp còn chờ → so ngay (thấy thay đổi) → bước dừng, agent không chạy lượt mới.
    expect(c.fake.inputs).toHaveLength(1);
    expect(wt.guard.slice(-1)).toEqual([`enforce ${SNAP.salt}`]);
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(JSON.parse(stepRuns(c, s.id).at(-1)?.out ?? '{}')).toMatchObject({ gitConfig: HOOKS });
    expect(wsJson(c, s.id)?.gitConfig).toBeUndefined();
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
  });

  /** Bước gọi `ctx.checks.run` hai lần; `settled`: kết quả so địa chỉ `origin` của từng lần (lỗi → ném). */
  async function checkStep(settled: (GitConfigEnforceResult | null | Error)[], before?: Error) {
    const wt = worktrees();
    const log: string[] = [];
    const port: SessionWorktreePort = {
      ...wt.port,
      watchOrigin: (r) => (log.push(`watch ${r.path} ${r.gitDir}`), before ? Promise.reject(before) : Promise.resolve(() => {
        log.push('settle');
        const next = settled.shift() ?? null;
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      })),
    };
    h = chatHarness({
      workflows: [BUILD], projectGate: gate().g, worktrees: port,
      stepGateways: () => ({ ...THROWING_GATEWAYS, checks: { run: () => (log.push('run'), Promise.resolve({} as never)) } }),
      agentStep: {
        ...TEST_AGENT_STEP,
        run: async (ctx) => {
          for (const n of [1, 2]) await ctx.checks.run({ n } as never);
          return { status: 'passed', findings: [], output: { finalText: 'xong' } };
        },
      },
    });
    const s = await create(h);
    await h.settle();
    return { log, guard: wt.guard, row: h.row(s.id), out: JSON.parse(stepRuns(h, s.id)[0]?.out ?? '{}') as { gitConfigError?: { message: string } }, ws: wsJson(h, s.id) };
  }
  const WATCH = `watch ${WT_PATH} ${GIT_DIR}`;

  it('AC-10-72 (engine): lệnh check không đổi địa chỉ `origin` → kết quả của bước giữ nguyên; không chụp cả cấu hình như lượt agent', async () => {
    const r = await checkStep([null, null]);
    expect(r.row.state).toBe('succeeded');
    expect(r.log).toEqual([WATCH, 'run', 'settle', WATCH, 'run', 'settle']);
    expect([r.guard, r.ws?.gitConfig]).toEqual([[], undefined]);
  });

  it('AC-10-72 (engine): lệnh check đổi địa chỉ `origin` → bước `failed: workspace_error` kèm thay đổi, không chạy lệnh sau, chạy tiếp được', async () => {
    const r = await checkStep([HOOKS]);
    expect(r.log).toEqual([WATCH, 'run', 'settle']);
    expect(r.row).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    expect(r.out).toMatchObject({ gitConfig: HOOKS, gitConfigError: { cause: 'git_config_changed' } });
    expect(r.out.gitConfigError?.message).toContain('Lệnh check đổi');
  });

  it.each<[string, Parameters<typeof checkStep>, string[]]>([
    ['không đọc được trước lệnh', [[], new Error('git hỏng')], [WATCH]],
    ['không so được sau lệnh', [[new Error('git hỏng')]], [WATCH, 'run', 'settle']],
    ['địa chỉ đổi mà không thấy khoá nào', [[{ changes: [] }]], [WATCH, 'run', 'settle']],
  ])('AC-10-72 (engine): %s → bước dừng, `git_config_unchecked`', async (_name, args, log) => {
    const r = await checkStep(...args);
    expect(r.log).toEqual(log);
    expect(r.row).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(r.out).toMatchObject({ gitConfigError: { cause: 'git_config_unchecked' } });
  });

  it('AC-10-18 (engine): output_json qua GitConfigFailureOutputSchema — kết quả so sai schema không được ghi, bước vẫn dừng git_config_unchecked kèm lý do', async () => {
    const bad = { changes: [{ ...HOOKS.changes[0], kind: 'file', restored: true }] } as GitConfigEnforceResult;
    const wt = worktrees({ guard: { enforce: [bad] } });
    const { h: c } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    const [sr] = stepRuns(c, s.id);
    expect(sr).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    const out = JSON.parse(sr?.out ?? '{}') as Record<string, unknown>;
    expect(out.gitConfig).toBeUndefined();
    expect(GitConfigFailureOutputSchema.parse(out).gitConfigError).toMatchObject({ cause: 'git_config_unchecked' });
    expect((out.gitConfigError as { message: string }).message).toMatch(/không hợp lệ.*file_not_restored/);
    expect(failedDetail(c, s.id)).toMatchObject({ cause: 'git_config_unchecked' });
  });

  it('AC-10-18 (engine): gitConfigError.message cắt về GIT_CONFIG_ERROR_MESSAGE_MAX; output hợp GitConfigFailureOutputSchema', () => {
    const long = failureOutput({ cause: 'git_config_unchecked', message: 'x'.repeat(GIT_CONFIG_ERROR_MESSAGE_MAX + 50) });
    expect(long.gitConfigError.message).toHaveLength(GIT_CONFIG_ERROR_MESSAGE_MAX);
    expect(failureOutput({ cause: 'git_config_unchecked', message: '' }).gitConfigError.message.length).toBeGreaterThan(0);
    // `changed` mà không có kết quả so → schema từ chối → không ghi `changed` sai.
    expect(failureOutput({ cause: 'git_config_changed', message: 'đổi' }).gitConfigError.cause).toBe('git_config_unchecked');
    expect(failureOutput({ cause: 'git_config_changed', message: 'đổi', result: HOOKS })).toEqual({
      gitConfig: HOOKS, gitConfigError: { cause: 'git_config_changed', message: 'đổi' },
    });
  });

  it('session không có worktree (chat) → không chụp / so cấu hình git', async () => {
    const { h: c, wt } = setup({});
    await create(c, 'chat');
    await c.settle();
    expect(wt?.guard).toEqual([]);
  });
});

describe('kernel — snapshot đọc ở commit cấu hình đã chốt (T-10-08)', () => {
  it('AC-10-15 (engine): session có base đã chốt → nguồn snapshot nhận configAt = pin.baseSha (ràng buộc và khe policy); không pin → không có configAt', async () => {
    const team: (string | undefined)[] = [];
    const slot: (string | undefined)[] = [];
    h = chatHarness({
      workflows: [CHAT_WORKFLOW, BUILD],
      projectGate: gate().g,
      worktrees: worktrees().port,
      snapshotSources: {
        team: { constraints: (_id, configAt) => (team.push(configAt), Promise.resolve({ requires: null, restrict: {}, source: {}, teamConfigSha: null })) },
      },
      snapshotSlots: [{ key: 'policy', build: (scope) => (slot.push(scope.configAt), Promise.resolve(null)) }],
    });
    await create(h);
    await create(h, 'chat');
    expect(team).toEqual([BASE, undefined]);
    expect(slot).toEqual([BASE, undefined]);
  });
});

describe('kernel — bước agent recordHead: agent tự commit trong lượt rồi bước failed (T-06-19 × T-10-10)', () => {
  it('head_after vẫn ghi commit agent vừa tạo dù bước failed (resume so HEAD với commit này, 02 §2.5)', async () => {
    const wt = worktrees();
    let head = BASE;
    wt.port.readHead = () => Promise.resolve(head);
    const agent = {
      ...TEST_AGENT_STEP, defaults: { ...TEST_AGENT_STEP.defaults, recordHead: true },
      run: () => ((head = OTHER), Promise.resolve({ status: 'failed' as const, reason: 'internal_error' as const, findings: [] })),
    };
    h = chatHarness({ workflows: [BUILD], projectGate: gate().g, worktrees: wt.port, agentStep: agent });
    const s = await create(h);
    await h.settle();
    expect(h.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    expect(h.db.prepare('SELECT head_before AS b, head_after AS a FROM step_runs WHERE session_id = ?').get(s.id)).toEqual({ b: BASE, a: OTHER });
  });
});

describe('kernel — session.resume giữ worktree, HEAD phải trùng commit cuối engine ghi (T-06-13, 02 §2.5)', () => {
  const resume = (c: ChatHarness, sessionId: string) => c.call('session.resume', { sessionId });

  it('02 §2.5: HEAD khác baseSha (chưa có head_after) → conflict head_moved, session giữ failed; HEAD trùng → queued, không tạo worktree mới', async () => {
    const wt = worktrees({ current: OTHER });
    const { h: c } = setup({ wt });
    c.fake.push(fail('internal'));
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    await expect(resume(c, s.id)).rejects.toMatchObject({ error: { code: 'conflict', reason: 'head_moved', details: { expected: BASE, actual: OTHER } } });
    expect(c.row(s.id).state).toBe('failed');
    expect(wt.pinned).toEqual([`head ${WT_PATH} ${GIT_DIR}`]);
    // Engine ghi nhận commit mới (git.commit ghi head_after) → HEAD = commit đó là hợp lệ.
    c.db.prepare('UPDATE step_runs SET head_after = ? WHERE session_id = ?').run(OTHER, s.id);
    await resume(c, s.id);
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(wt.created).toHaveLength(1);
  });

  const ATT = '01JF000000000000000000000A';
  /** Session từ PR ở commit `d…`; cổng PR và kho đính kèm là bản giả ghi lại từng lần gọi. */
  function fromPrSetup(o: { check?: () => void; send?: () => void } = {}) {
    const [head, configSha] = ['d'.repeat(40), 'e'.repeat(40)];
    const target: PrTarget = { prUrl: 'https://github.com/a/b/pull/7', number: 7, headSha: head, targetBranch: 'main', fork: false };
    const wt = worktrees({ current: head });
    const { h: c, g } = setup({ wt, pin: { ...PIN, fromPr: { ...target, configSha } } });
    const rt = runtimeOf(c.services);
    if (!rt) throw new Error('chưa gắn runtime');
    const log: unknown[] = [];
    rt.prSource = {
      open: (req) => {
        log.push(['open', req]);
        return Promise.resolve({ target, check: (w) => (log.push(['check', w.id]), o.check?.()), keep: () => (log.push(['keep']), 'cua-pr') });
      },
    };
    rt.attachments = {
      send: (ids, _at, write) => (o.send?.(), write(() => void log.push(['send', ids]))),
      drop: (ids) => void log.push(['drop', ids]),
      files: () => [], list: () => [], copy: () => [],
    };
    Object.assign(rt.providers.get('fake')?.manifest.capabilities ?? {}, { prSource: true });
    const fromPr = { prUrl: target.prUrl, headSha: head, contentHash: '0'.repeat(64), excluded: [] };
    return { c, g, wt, log, target, fromPr };
  }

  it('F10 R18, R19: session bắt đầu từ PR → pin theo PR, file chữ của PR gắn sau đính kèm của người dùng; worktree ở commit cuối của PR, chạy tiếp so HEAD với commit đó', async () => {
    const { c, g, wt, log, target, fromPr } = fromPrSetup();
    c.fake.push(fail('internal'));
    const s = await create(c, 'build', { fromPr, attachments: [ATT] });
    expect(log).toEqual([['open', { projectId: PROJECT_ID, fromPr }], ['check', 'build'], ['keep'], ['send', [ATT, 'cua-pr']]]);
    expect(g.reqs).toMatchObject([{ projectId: PROJECT_ID, fromPr: target }]);
    await c.settle();
    expect(c.row(s.id).state).toBe('failed');
    // Mốc file của bước ghi: chỉ file chưa commit, không phải cả phần PR đổi.
    expect(wt.states).toEqual([target.headSha]);
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
  });

  it('F10 R20: workflow không được phép → không giữ file nào; tạo session hỏng sau khi giữ → bỏ file của PR, đính kèm của người dùng còn nguyên', async () => {
    const no = () => {
      throw new ApiFailure(apiError('validation_failed', 'x', { reason: 'pr_workflow' }));
    };
    const refused = fromPrSetup({ check: no });
    await expect(create(refused.c, 'build', { fromPr: refused.fromPr })).rejects.toMatchObject({ error: { reason: 'pr_workflow' } });
    expect(refused.log.map((x) => (x as unknown[])[0])).toEqual(['open', 'check']);
    refused.c.dispose();
    const broken = fromPrSetup({ send: no });
    await expect(create(broken.c, 'build', { fromPr: broken.fromPr, attachments: [ATT] })).rejects.toMatchObject({ error: { reason: 'pr_workflow' } });
    expect(broken.log.slice(2)).toEqual([['keep'], ['drop', ['cua-pr']]]);
    expect(broken.c.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('không đọc được HEAD (worktree bị xoá) → conflict workspace_missing', async () => {
    const wt = worktrees();
    wt.port.readHead = () => Promise.reject(new Error('not a git repository'));
    const { h: c } = setup({ wt });
    c.fake.push(fail('internal'));
    const s = await create(c);
    await c.settle();
    await expect(resume(c, s.id)).rejects.toMatchObject({ error: { code: 'conflict', reason: 'workspace_missing' } });
    expect(c.row(s.id).state).toBe('failed');
  });

  it('T-10-08: ảnh chụp cấu hình git còn chờ → resume không chạy git (kể cả đọc HEAD); bước sau so ảnh chụp trước', async () => {
    const broken = new Error('git không chạy được');
    const wt = worktrees({ current: OTHER, guard: { enforce: [broken, broken] } });
    const { h: c } = setup({ wt });
    const s = await create(c);
    await c.settle();
    expect(wsJson(c, s.id)?.gitConfig).toEqual(SNAP);
    await resume(c, s.id);
    expect(wt.pinned).toEqual([]);
    await c.settle();
    expect(wt.guard.slice(0, 3)).toEqual([`capture ${WT_PATH} ${GIT_DIR}`, `enforce ${SNAP.salt}`, `enforce ${SNAP.salt}`]);
    // Mốc file của bước ghi (T-06-59) cũng chạy git: lần chạy lại dừng ở bước so nên không ghi thêm mốc.
    expect(wt.states).toEqual([BASE]);
  });
});

describe('kernel — resume so HEAD với head_after do lõi ghi (T-06-13 × T-10-10 recordHead)', () => {
  it('bước recordHead đổi HEAD (commit) rồi bước sau failed → resume không head_moved; dev commit thêm → head_moved', async () => {
    const opts: { current?: string } = {};
    const wt = worktrees(opts);
    const commit: StepType = {
      id: 'test.commit', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false, recordHead: true },
      run: () => ((opts.current = OTHER), Promise.resolve({ status: 'passed', output: {} })),
    };
    const flow: Workflow = WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id: 'cflow', title: 'C', workspace: 'worktree', input: { request: 'required' },
      steps: [{ id: 'commit', uses: 'test.commit' }, { id: 'code', uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: 'x' } }],
    });
    h = chatHarness({ workflows: [flow], projectGate: gate().g, worktrees: wt.port, extraSteps: [commit], agentStep: TEST_AGENT_STEP });
    h.fake.push(fail('internal'));
    const s = await create(h, 'cflow');
    await h.settle();
    expect(h.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    expect(h.db.prepare("SELECT head_before AS b, head_after AS a FROM step_runs WHERE step_id = 'commit'").get()).toEqual({ b: BASE, a: OTHER });
    opts.current = 'd'.repeat(40);
    await expect(h.call('session.resume', { sessionId: s.id })).rejects.toMatchObject({ error: { reason: 'head_moved', details: { expected: OTHER } } });
    opts.current = OTHER;
    await h.call('session.resume', { sessionId: s.id });
    await h.settle();
    expect(h.row(s.id).state).toBe('succeeded');
  });
});
