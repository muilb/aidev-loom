// T-06-45: snapshot Phase 2 (02 §3.10, INV-04) — prompt_file, guard, vai trò tuỳ chỉnh, khe của task khác, băm.
import { ApiFailure, WorkflowSchema, type GuardDef, type RoleDefinition, type SessionDetail, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { readSnapshot } from '../src/runner/index.ts';
import { attachRuntime, registerSessionHandlers } from '../src/session/index.ts';
import { harness, type Harness } from './helpers/phase1-db.ts';
import { PROJECT_ID, stubRuntime, type StubOptions } from './helpers/runtime-stub.ts';

let h: Harness;
afterEach(() => h?.db.close());

const PROMPT_WF: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1',
  id: 'review',
  title: 'Review',
  input: { request: 'optional' },
  steps: [
    { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'prompts/plan.md' } },
    { id: 'check', uses: 'agent', with: { role: 'security-reviewer', profile: 'read-only', prompt_file: 'prompts/plan.md' } },
  ],
});

const GUARD: GuardDef = { name: 'no-secrets', run: ['node', 'g.js'], mode: 'spawn', timeout: 5 };
const ROLE: RoleDefinition = { id: 'security-reviewer', base: 'reviewer', label: 'Bảo mật' };

function setup(opts: StubOptions = {}): Harness {
  h = harness();
  h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(PROJECT_ID, 'web-shop', 'C:/repo/web-shop');
  attachRuntime(h.services, stubRuntime({ workflows: [PROMPT_WF], ...opts }));
  registerSessionHandlers(h.router);
  return h;
}

async function create(): Promise<SessionDetail> {
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'review', projectId: PROJECT_ID });
  return session;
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

function sources(files: Record<string, string>, extra: { guards?: GuardDef[]; roles?: RoleDefinition[] } = {}): StubOptions['snapshotSources'] {
  return {
    promptFile: (_scope, p) => Promise.resolve(files[p] ?? null),
    guards: () => Promise.resolve(extra.guards ?? []),
    customRoles: (_scope, ids) => Promise.resolve((extra.roles ?? []).filter((r) => ids.includes(r.id))),
  };
}

describe('kernel/runner — snapshot Phase 2 (T-06-45, 02 §3.10)', () => {
  it('lưu nội dung prompt_file, guard đã áp, vai trò tuỳ chỉnh được dùng; đọc lại đúng', async () => {
    let askedRoles: readonly string[] = [];
    setup({
      snapshotSources: {
        ...sources({ 'prompts/plan.md': 'Lập kế hoạch cho {{ session.request }}' }, { guards: [GUARD], roles: [ROLE] }),
        customRoles: (_s, ids) => {
          askedRoles = ids;
          return Promise.resolve([ROLE]);
        },
      },
    });
    const s = await create();
    expect(askedRoles).toEqual(['planner', 'security-reviewer']);
    const snap = readSnapshot(h.db, s.workflow.hash);
    expect(snap.prompts).toEqual({ 'prompts/plan.md': 'Lập kế hoạch cho {{ session.request }}' });
    expect(snap.guards).toEqual([GUARD]);
    expect(snap.roles).toEqual([ROLE]);
    expect(snap.workflow.id).toBe('review');
    expect(s.workflow).toMatchObject({ id: 'review', source: 'built-in' });
  });

  it('INV-04: sửa prompt / guard nguồn sau khi tạo → session vẫn theo snapshot; session mới khác hash', async () => {
    const files = { 'prompts/plan.md': 'v1' };
    const guards: GuardDef[] = [];
    setup({ snapshotSources: { promptFile: (_s, p) => Promise.resolve(files[p as 'prompts/plan.md'] ?? null), guards: () => Promise.resolve([...guards]) } });
    const a = await create();
    files['prompts/plan.md'] = 'v2';
    guards.push(GUARD);
    const b = await create();
    expect(a.workflow.hash).not.toBe(b.workflow.hash);
    expect(readSnapshot(h.db, a.workflow.hash)).toMatchObject({ prompts: { 'prompts/plan.md': 'v1' }, guards: [] });
    expect(readSnapshot(h.db, b.workflow.hash)).toMatchObject({ prompts: { 'prompts/plan.md': 'v2' }, guards: [GUARD] });
  });

  it('prompt_file không có / không có nguồn → validation_failed (fail-closed), không tạo gì', async () => {
    setup({ snapshotSources: sources({}) });
    const missing = await failure(create());
    expect(missing).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.plan.with.prompt_file': 'not_found' } });
    h.db.close();
    setup();
    const noPort = await failure(create());
    expect(noPort).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.plan.with.prompt_file': 'not_found' } });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workflow_snapshots').get<{ n: number }>()?.n).toBe(0);
    expect(h.committed).toEqual([]);
  });

  it.each(['../secret.md', '/etc/passwd', 'C:/x.md', '~/a.md', 'a/../../b.md', 'a\\..\\b.md'])(
    'prompt_file ra ngoài thư mục workflow (%s) → invalid_path, không gọi nguồn',
    async (p) => {
      let read = false;
      const wf = WorkflowSchema.parse({ ...PROMPT_WF, steps: [{ id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: p } }] });
      setup({ workflows: [wf], snapshotSources: { promptFile: () => ((read = true), Promise.resolve('x')) } });
      expect(await failure(create())).toMatchObject({ fieldErrors: { 'steps.plan.with.prompt_file': 'invalid_path' } });
      expect(read).toBe(false);
    },
  );

  it('khe của task khác: plugin trong workflow_json, policy trong policy_json, memory ở cột riêng; trống → null', async () => {
    const scopes: unknown[] = [];
    setup({
      snapshotSources: sources({ 'prompts/plan.md': 'p' }),
      snapshotSlots: [
        { key: 'plugin', build: (scope) => (scopes.push(scope.projectId), Promise.resolve({ hash: 'plug-1' })) },
        { key: 'policy', build: () => Promise.resolve({ teamConfigSha: 'abc' }) },
        { key: 'memoryVersions', build: () => Promise.resolve({ teamTree: 't1' }) },
        { key: 'memoryConfig', build: () => Promise.resolve(null) },
      ],
    });
    const s = await create();
    expect(scopes).toEqual([PROJECT_ID]);
    const row = h.db
      .prepare('SELECT workflow_json AS w, policy_json AS p, memory_versions_json AS mv, memory_config_json AS mc FROM workflow_snapshots WHERE hash = ?')
      .get<{ w: string; p: string | null; mv: string | null; mc: string | null }>(s.workflow.hash);
    expect(JSON.parse(row?.w ?? '{}').slots).toEqual({ plugin: { hash: 'plug-1' } });
    expect(JSON.parse(row?.p ?? '{}')).toEqual({ guards: [], slots: { policy: { teamConfigSha: 'abc' } } });
    expect(row?.mv).toBe('{"teamTree":"t1"}');
    expect(row?.mc).toBeNull();
    expect(readSnapshot(h.db, s.workflow.hash).slots).toEqual({ plugin: { hash: 'plug-1' }, policy: { teamConfigSha: 'abc' }, memoryVersions: { teamTree: 't1' } });
  });

  it('khe đổi giá trị → hash khác (băm mọi phần của snapshot)', async () => {
    let v = 'm1';
    setup({ snapshotSources: sources({ 'prompts/plan.md': 'p' }), snapshotSlots: [{ key: 'memoryVersions', build: () => Promise.resolve({ teamTree: v }) }] });
    const a = await create();
    v = 'm2';
    const b = await create();
    expect(a.workflow.hash).not.toBe(b.workflow.hash);
  });

  it('snapshot Phase 1 (không prompts / roles / policy_json) đọc được, các phần mới rỗng', () => {
    h = harness();
    h.db
      .prepare('INSERT INTO workflow_snapshots (hash, workflow_json, agents_json, created_at) VALUES (?, ?, ?, 0)')
      .run('old', JSON.stringify({ workflow: PROMPT_WF, source: 'built-in', isolationLevel: 'A' }), '{}');
    expect(readSnapshot(h.db, 'old')).toMatchObject({ prompts: {}, guards: [], roles: [], slots: {}, agents: {} });
  });
});
