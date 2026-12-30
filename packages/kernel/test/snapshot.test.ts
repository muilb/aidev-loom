// T-06-45: snapshot Phase 2 (02 §3.10, INV-04) — prompt_file, guard, vai trò tuỳ chỉnh, khe của task khác, băm.
import {
  ApiFailure, WorkflowSchema, type GuardDef, type RoleDefinition, type SessionDetail, type TeamConstraints, type TrustCommand, type Workflow,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { PROMPT_FILE_MAX_BYTES, PROMPT_FILES_TOTAL_MAX_BYTES, SNAPSHOT_GUARDS_MAX, readSnapshot } from '../src/runner/index.ts';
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

  it('T-07-02: criteria_file và vai trò của bước review cũng vào snapshot; thiếu file → từ chối, nêu đúng trường', async () => {
    const wf = WorkflowSchema.parse({
      ...PROMPT_WF,
      steps: [...PROMPT_WF.steps.slice(0, 1), { id: 'soat', uses: 'review', with: { reviewers: [{ role: 'security-reviewer' }], criteria_file: 'prompts/tieu-chi.md' } }],
    });
    const files = { 'prompts/plan.md': 'kế hoạch', 'prompts/tieu-chi.md': 'tiêu chí' };
    setup({ workflows: [wf], snapshotSources: sources(files, { roles: [ROLE] }) });
    expect(readSnapshot(h.db, (await create()).workflow.hash)).toMatchObject({ prompts: files, roles: [ROLE] });
    h.db.close();
    setup({ workflows: [wf], snapshotSources: sources({ 'prompts/plan.md': 'kế hoạch' }) });
    expect(await failure(create())).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.soat.with.criteria_file': 'not_found' } });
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

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty'])('prompt_file tên "%s" vẫn được đọc và lưu (không bị coi là đã đọc)', async (p) => {
    const asked: string[] = [];
    const wf = WorkflowSchema.parse({ ...PROMPT_WF, steps: [{ id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: p } }] });
    setup({ workflows: [wf], snapshotSources: { promptFile: (_s, f) => (asked.push(f), Promise.resolve(`nội dung ${f}`)) } });
    const s = await create();
    expect(asked).toEqual([p]);
    const snap = readSnapshot(h.db, s.workflow.hash);
    expect(Object.keys(snap.prompts)).toEqual([p]);
    expect(snap.prompts[p]).toBe(`nội dung ${p}`);
    // Không có prototype: tên khác trùng thuộc tính của Object không trả hàm.
    expect(snap.prompts[p === 'toString' ? 'constructor' : 'toString']).toBeUndefined();
  });

  it('prompt_file vượt trần (mỗi file / tổng) → too_large, không tạo gì', async () => {
    const big = 'a'.repeat(PROMPT_FILE_MAX_BYTES - 2) + 'ệ'; // 3 byte UTF-8 → vượt 1 byte dù số ký tự chưa vượt
    setup({ snapshotSources: sources({ 'prompts/plan.md': big }) });
    expect(await failure(create())).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.plan.with.prompt_file': 'too_large' } });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workflow_snapshots').get<{ n: number }>()?.n).toBe(0);
    h.db.close();
    const n = PROMPT_FILES_TOTAL_MAX_BYTES / PROMPT_FILE_MAX_BYTES + 1;
    const files = Object.fromEntries(Array.from({ length: n }, (_, i) => [`prompts/p${i}.md`, 'b'.repeat(PROMPT_FILE_MAX_BYTES)]));
    const wf = WorkflowSchema.parse({
      ...PROMPT_WF,
      steps: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: `prompts/p${i}.md` } })),
    });
    setup({ workflows: [wf], snapshotSources: sources(files) });
    const err = await failure(create());
    expect(err.fieldErrors).toEqual({ [`steps.s${n - 1}.with.prompt_file`]: 'too_large' });
  });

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

  const policyRow = (hash: string) =>
    h.db.prepare('SELECT policy_json AS p FROM workflow_snapshots WHERE hash = ?').get<{ p: string | null }>(hash)?.p ?? null;

  it('guard: chưa nối nguồn → null (kể cả khi có khe policy); đã nối mà rỗng → [] (luôn ghi policy_json); hai hash khác nhau', async () => {
    const promptFile = (_s: unknown, p: string) => Promise.resolve(p === 'prompts/plan.md' ? 'p' : null);
    setup({ snapshotSources: { promptFile }, snapshotSlots: [{ key: 'policy', build: () => Promise.resolve({ teamConfigSha: 'abc' }) }] });
    const unwiredWithSlot = await create();
    expect(JSON.parse(policyRow(unwiredWithSlot.workflow.hash) ?? 'null')).toEqual({ slots: { policy: { teamConfigSha: 'abc' } } });
    expect(readSnapshot(h.db, unwiredWithSlot.workflow.hash).guards).toBeNull();
    h.db.close();

    setup({ snapshotSources: { promptFile } });
    const unwired = await create();
    expect(policyRow(unwired.workflow.hash)).toBeNull();
    expect(readSnapshot(h.db, unwired.workflow.hash).guards).toBeNull();
    h.db.close();

    setup({ snapshotSources: { promptFile, guards: () => Promise.resolve([]) } });
    const wiredEmpty = await create();
    expect(JSON.parse(policyRow(wiredEmpty.workflow.hash) ?? 'null')).toEqual({ guards: [], slots: {} });
    expect(readSnapshot(h.db, wiredEmpty.workflow.hash).guards).toEqual([]);
    expect(wiredEmpty.workflow.hash).not.toBe(unwired.workflow.hash);
  });

  it(`guard vượt trần SNAPSHOT_GUARDS_MAX (${SNAPSHOT_GUARDS_MAX}) → không tạo session; đúng trần thì được`, async () => {
    const many = (n: number): GuardDef[] => Array.from({ length: n }, (_, i) => ({ ...GUARD, name: `g-${i}` }));
    let list = many(SNAPSHOT_GUARDS_MAX + 1);
    setup({ snapshotSources: { ...sources({ 'prompts/plan.md': 'p' }), guards: () => Promise.resolve(list) } });
    await expect(create()).rejects.toThrow();
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workflow_snapshots').get<{ n: number }>()?.n).toBe(0);
    list = many(SNAPSHOT_GUARDS_MAX);
    const ok = await create();
    expect(readSnapshot(h.db, ok.workflow.hash).guards).toHaveLength(SNAPSHOT_GUARDS_MAX);
  });

  it('snapshot Phase 1 (không prompts / roles / policy_json) đọc được, các phần mới rỗng, guard chưa biết (null)', () => {
    h = harness();
    h.db
      .prepare('INSERT INTO workflow_snapshots (hash, workflow_json, agents_json, created_at) VALUES (?, ?, ?, 0)')
      .run('old', JSON.stringify({ workflow: PROMPT_WF, source: 'built-in', isolationLevel: 'A' }), '{}');
    expect(readSnapshot(h.db, 'old')).toMatchObject({ prompts: {}, guards: null, roles: [], slots: {}, agents: {}, team: null, trustedCommands: null });
  });
});

describe('kernel/runner — snapshot ràng buộc nhóm + tập lệnh đã tin cậy (T-08-12, 02 §3.10)', () => {
  const TEAM: TeamConstraints = {
    requires: null, restrict: { decisions: 'deny' }, source: { decisions: 'team' }, teamConfigSha: 'a'.repeat(40),
  };
  const CMD: TrustCommand = { kind: 'check.run', name: 'unit', run: 'npm test', file: '.aidev/checks.yaml' };
  const base = () => sources({ 'prompts/plan.md': 'p' }) as NonNullable<StubOptions['snapshotSources']>;

  it('INV-04, AC-12-26: ràng buộc nhóm đã áp + teamConfigSha vào policy_json, tập lệnh đã tin cậy vào workflow_json; đổi nguồn sau → session cũ giữ nguyên', async () => {
    let team = TEAM;
    let cmds: TrustCommand[] = [CMD];
    const asked: string[] = [];
    setup({
      snapshotSources: {
        ...base(),
        team: { constraints: (id) => (asked.push(id), Promise.resolve(team)) },
        trustedCommands: () => Promise.resolve(cmds),
      },
    });
    const s1 = await create();
    expect(asked).toEqual([PROJECT_ID]);
    const snap = readSnapshot(h.db, s1.workflow.hash);
    expect(snap.team).toEqual(TEAM);
    expect(snap.trustedCommands).toEqual([CMD]);
    const row = h.db.prepare('SELECT workflow_json AS w, policy_json AS p FROM workflow_snapshots WHERE hash = ?').get<{ w: string; p: string }>(s1.workflow.hash);
    expect(JSON.parse(row?.p ?? '{}').team).toEqual(TEAM);
    expect(JSON.parse(row?.w ?? '{}').trustedCommands).toEqual([CMD]);
    // Tin cậy lại / đổi ràng buộc nhóm giữa chừng: session cũ không đổi; session mới khác hash.
    team = { ...TEAM, restrict: {}, source: {} };
    cmds = [{ ...CMD, run: 'npm test -- --ci' }];
    const s2 = await create();
    expect(s2.workflow.hash).not.toBe(s1.workflow.hash);
    expect(readSnapshot(h.db, s1.workflow.hash).trustedCommands).toEqual([CMD]);
    expect(readSnapshot(h.db, s2.workflow.hash).team?.restrict).toEqual({});
  });

  it('INV-21: chưa nối nguồn → team / trustedCommands null (không biết, không lệnh nào chạy được); hash như trước T-08-12', async () => {
    setup({ snapshotSources: base() });
    const s = await create();
    const snap = readSnapshot(h.db, s.workflow.hash);
    expect(snap.team).toBeNull();
    expect(snap.trustedCommands).toBeNull();
    const row = h.db.prepare('SELECT workflow_json AS w, policy_json AS p FROM workflow_snapshots WHERE hash = ?').get<{ w: string; p: string }>(s.workflow.hash);
    expect(JSON.parse(row?.w ?? '{}')).not.toHaveProperty('trustedCommands');
    expect(JSON.parse(row?.p ?? '{}')).not.toHaveProperty('team');
  });

  it('02 §3.9b: nguồn ràng buộc ném ApiFailure → không tạo session, không ghi snapshot', async () => {
    setup({
      snapshotSources: {
        ...base(),
        team: { constraints: () => Promise.reject(new ApiFailure({ code: 'validation_failed', message: 'major lạ', reason: 'requires_unmet' })) },
        trustedCommands: () => Promise.resolve([CMD]),
      },
    });
    expect(await failure(create())).toMatchObject({ code: 'validation_failed', reason: 'requires_unmet' });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workflow_snapshots').get<{ n: number }>()?.n).toBe(0);
  });
});
