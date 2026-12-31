// T-10-17 (F10 R2b): `session.gitConfigFailure` — lý do bước agent dừng vì cấu hình git, đã che secret và đường dẫn worktree.
import {
  ENGINE_QUERIES, GIT_CONFIG_FAILURE_VIEW_LIMITS, WorkflowSchema,
  type ApiOutput, type GitConfigChange, type GitConfigEnforceResult, type SessionDetail,
} from '@aidev/contracts';
import { chatHarness, harness, PROJECT_ID, TEST_AGENT_STEP, type ChatHarness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { registerGitConfigFailureHandlers } from '../src/git-config-failure.ts';

const SESSION = '01JF0000000000000000000S01';
const OTHER = '01JF0000000000000000000S02';
const RUN = (n: number) => `01JF0000000000000000000R0${n}`;
const WT = 'D:\\Aidev Home\\worktrees\\01ABC';
const TOKEN = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');
const PEM_BODY = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC';
const PEM = ['-----BEGIN ', 'PRIVATE KEY-----\n', PEM_BODY, '\n-----END ', 'PRIVATE KEY-----'].join('');
type Failure = ApiOutput<'session.gitConfigFailure'>;

let h: Harness | undefined;
let ch: ChatHarness | undefined;
afterEach(() => {
  h?.db.close();
  ch?.dispose();
  h = ch = undefined;
});

const change = (over: Partial<GitConfigChange> = {}): GitConfigChange => ({
  file: 'D:/repo/.git/config', scope: 'repo', kind: 'added', key: 'filter.x.clean', values: ['node x.js'], restored: true, ...over,
});
const stop = (changes: GitConfigChange[], message = 'Agent đổi cấu hình git') => ({ gitConfig: { changes }, gitConfigError: { cause: 'git_config_changed', message } });

function seed(state = 'failed', reason: string | null = 'workspace_error', worktree: string | null = WT) {
  const x = (h = harness());
  registerGitConfigFailureHandlers(x.router);
  x.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('s', '{}', 1)").run();
  for (const [i, id] of [SESSION, OTHER].entries()) {
    x.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, state_reason, workspace_json, created_at, updated_at)
      VALUES (?, ?, 's', 't', '{}', ?, ?, ?, 1, 1)`).run(id, i + 1, state, reason, worktree === null ? null : JSON.stringify({ path: worktree }));
  }
  const run = (n: number, out: unknown, o: { state?: string; reason?: string | null; session?: string } = {}) =>
    x.db.prepare('INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, reason, output_json) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
      .run(RUN(n), o.session ?? SESSION, 'code', n, o.state ?? 'failed', o.reason === undefined ? 'workspace_error' : o.reason, out === null ? null : JSON.stringify(out));
  const get = async (input: Record<string, unknown> = {}) => {
    const r = await x.call<Failure>('session.gitConfigFailure', { sessionId: SESSION, ...input });
    return ENGINE_QUERIES['session.gitConfigFailure'].output.parse(r);
  };
  return { run, get };
}

describe('service-session-views/git-config-failure (T-10-17, F10 R2b)', () => {
  it('trả kết quả của lần chạy mới nhất, hoặc của stepRunId; khoá khác trong output bị bỏ', async () => {
    const { run, get } = seed();
    run(1, { text: 'x', ...stop([change()]) });
    run(2, { gitConfigError: { cause: 'git_config_unchecked', message: 'có 513 khoá, quá trần 512' } });
    expect(await get()).toEqual({
      stepRunId: RUN(2), stepId: 'code', valuesTruncated: false, failure: { gitConfigError: { cause: 'git_config_unchecked', message: 'có 513 khoá, quá trần 512' } },
    });
    expect(await get({ stepRunId: RUN(1) })).toEqual({ stepRunId: RUN(1), stepId: 'code', valuesTruncated: false, failure: stop([change()]) });
  });

  it('không dừng vì cấu hình git → null: chưa có step run, chưa có output, fail lý do khác, output không hợp schema', async () => {
    const { run, get } = seed();
    expect(await get()).toBeNull();
    run(1, null);
    expect(await get()).toBeNull();
    run(2, { text: 'x' });
    expect(await get()).toBeNull();
    run(3, stop([change()]), { reason: 'step_failed' });
    expect(await get()).toBeNull();
    run(4, stop([]));
    expect(await get()).toBeNull();
    run(5, stop([change()]), { state: 'passed', reason: null });
    expect(await get()).toBeNull();
  });

  it('bước hội thoại (step run mở): chỉ khi session đang failed vì workspace; đã chạy tiếp thì lỗi cũ không hiện lại', async () => {
    const now = seed();
    now.run(1, { turns: 1, ...stop([change()]) }, { state: 'running', reason: null });
    expect((await now.get())?.stepRunId).toBe(RUN(1));
    h?.db.close();
    for (const [state, reason] of [['running', null], ['waiting', null], ['failed', 'interrupted']] as const) {
      const later = seed(state, reason);
      later.run(1, { turns: 1, ...stop([change()]) }, { state: 'running', reason: null });
      expect(await later.get()).toBeNull();
      h?.db.close();
    }
    h = undefined;
  });

  it('session / step run không có, step run của session khác → not_found', async () => {
    const { run, get } = seed();
    run(1, stop([change()]), { session: OTHER });
    for (const input of [{ sessionId: '01JF0000000000000000000S09' }, { stepRunId: RUN(1) }, { stepRunId: RUN(9) }]) {
      await expect(get(input)).rejects.toMatchObject({ error: { code: 'not_found' } });
    }
  });

  it('hơn 100 thay đổi: mục chưa đặt lại nằm cuối vẫn có trong kết quả và đứng đầu, thứ tự còn lại giữ nguyên', async () => {
    const { run, get } = seed();
    const many = Array.from({ length: GIT_CONFIG_FAILURE_VIEW_LIMITS.changes }, (_, i) => change({ key: `filter.f${i}.clean` }));
    const left = [change({ key: 'alias.a', restored: false }), change({ kind: 'removed', key: 'alias.b', values: undefined, restored: false })];
    run(1, stop([...many, ...left]));
    const g = (await get())?.failure.gitConfig;
    expect(g?.truncated).toBe(true);
    expect(g?.changes.map((c) => c.key)).toEqual(['alias.a', 'alias.b', ...many.slice(0, -2).map((c) => c.key)]);
  });

  it('INV-12: token và khoá PEM trong giá trị, khoá, tên file, thông báo không lọt ra', async () => {
    const { run, get } = seed();
    run(1, stop([
      change({ values: [`curl -H ${TOKEN}`, `sh -c "${PEM}"`] }),
      change({ key: `includeif.hasconfig:remote.*.url:${TOKEN}.path`, file: `D:/${TOKEN}/config` }),
    ], `lỗi ${TOKEN} ${PEM}`));
    const text = JSON.stringify(await get());
    expect(text).toContain('curl -H');
    for (const secret of [TOKEN.slice(0, 12), PEM_BODY]) expect(text).not.toContain(secret);
  });

  it('đường dẫn worktree bị thay ở mọi trường, mọi cách viết, kể cả nằm ngang chỗ cắt; thư mục khác giữ nguyên', async () => {
    const { run, get } = seed();
    const at = GIT_CONFIG_FAILURE_VIEW_LIMITS.valueChars;
    run(1, stop([
      change({ file: 'D:/Aidev Home/worktrees/01ABC/.gitmodules', key: 'includeif.gitdir:d:/aidev home/worktrees/01abc/.path', values: [`node "${WT}\\x.js"`, WT.replaceAll('\\', '\\\\'), '/d/Aidev Home/worktrees/01ABC/y'] }),
      change({ values: [`${'x'.repeat(at - 20)}${WT}`, `${WT}2`] }),
    ], `Không so được ${WT}`));
    const r = await get();
    expect(r?.failure.gitConfigError.message).toBe('Không so được <worktree>');
    expect(r?.failure.gitConfig?.changes).toEqual([
      change({ file: '<worktree>/.gitmodules', key: 'includeif.gitdir:<worktree>/.path', values: ['node "<worktree>\\x.js"', '<worktree>', '<worktree>/y'] }),
      change({ values: [`${'x'.repeat(at - 20)}<worktree>`, `${WT}2`] }),
    ]);
  });

  it('chạy thật qua lõi: agent đổi core.hooksPath → có lý do; chạy tiếp xong → null', async () => {
    const wt = 'D:/aidev-home/worktrees/x';
    const changed: GitConfigEnforceResult = { changes: [change({ key: 'core.hookspath', values: [`${wt}/h`] })] };
    const results: GitConfigEnforceResult[] = [changed];
    const pin = { user: 'dev', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 1, lfs: false, submodules: false, projectBase: true };
    const c = (ch = chatHarness({
      agentStep: TEST_AGENT_STEP,
      workflows: [WorkflowSchema.parse({
        schema: 'aidev/workflow@1', id: 'build', title: 'Build', workspace: 'worktree',
        steps: [{ id: 'code', uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: 'x' } }],
      })],
      projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin }) },
      worktrees: {
        create: () => Promise.resolve({ path: wt, branch: 'aidev/dev/1-x', headSha: pin.baseSha, gitDir: 'D:/repo/.git/worktrees/x', durationMs: 1 }),
        readHead: () => Promise.resolve(pin.baseSha),
        changedFiles: () => Promise.resolve([]),
        captureConfig: () => Promise.resolve({ worktree: wt, salt: '0'.repeat(32), files: [], modulesDirs: [] }),
        enforceConfig: () => Promise.resolve(results.shift() ?? { changes: [] }),
      },
      register: (x) => registerGitConfigFailureHandlers(x.router),
    }));
    const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'build', projectId: PROJECT_ID });
    await c.settle();
    const get = () => c.call<Failure>('session.gitConfigFailure', { sessionId: session.id });
    expect(await get()).toMatchObject({
      stepId: 'code', failure: { gitConfigError: { cause: 'git_config_changed' }, gitConfig: { changes: [{ key: 'core.hookspath', values: ['<worktree>/h'], restored: true }] } },
    });
    await c.call('session.resume', { sessionId: session.id });
    await c.settle();
    expect(c.row(session.id).state).toBe('succeeded');
    expect(await get()).toBeNull();
  });
});
