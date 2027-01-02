// Vai trò tuỳ chỉnh (F12 R6c; T-12-19): `role.save / role.remove / roles.list` qua router của engine thật (kernelEnv),
// cổng project / workflow giả (engine-host nối bản thật, test ở engine-host/test/roles-wiring.test.ts).
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_ASSIGNMENTS, type RoleDefinition } from '@aidev/contracts';
import { type AgentResolver, createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { type ProjectRolesRead, type RolesPorts, registerAgentsHandlers, registerRolesHandlers, withProjectRoleCheck } from '../src/index.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const CODEX = { provider: 'codex', model: 'default' };
const OPUS = { provider: 'claude', model: 'opus' };
const TESTER: RoleDefinition = { id: 'tester', base: 'implementer', label: 'Tester' };
const SEC: RoleDefinition = { id: 'security-reviewer', base: 'reviewer', label: 'Bảo mật', chain: [CODEX], diversity: 'provider' };

function setup(ports: Partial<RolesPorts> = {}) {
  const registry = createProviderRegistry();
  registry.register(claudeLike());
  registry.register(codexLike());
  env = kernelEnv({ providers: registry });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerAgentsHandlers(env.router);
  registerRolesHandlers(env.router, { projects: () => [], ...ports });
}

const changed = (from: number) => env.events.slice(from).map((e) => [e.type, e.payload]);
const appItems = async () => (await env.call('roles.list', {})).items.filter((i) => i.source === 'app');

describe('service-agents — role.save / role.remove (F12 R6c, T-12-19)', () => {
  it('AC-12-20: tạo tester (base implementer, chuỗi rỗng) → lưu ở settings, roles.list hiện chain null, settings_changed {keys}', async () => {
    setup();
    const n = env.events.length;
    expect(await env.call('role.save', TESTER)).toEqual(TESTER);
    expect(changed(n)).toEqual([['settings_changed', { keys: ['agents.customRoles.tester'] }]]);
    expect(await appItems()).toEqual([
      { id: 'tester', base: 'implementer', source: 'app', projectId: null, label: 'Tester', chain: null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false },
    ]);
    // Sửa chuỗi vai trò gốc qua settings.update không làm mất vai trò tuỳ chỉnh.
    await env.call('settings.update', { agents: { roles: { implementer: { chain: [OPUS] } } } });
    expect((await appItems()).map((i) => i.id)).toEqual(['tester']);
  });

  it('AC-12-20: chuỗi lọc theo năng lực của base — Codex bị từ chối với base implementer, nhận với base reviewer', async () => {
    setup();
    await expect(env.call('role.save', { ...TESTER, chain: [OPUS, CODEX] })).rejects.toMatchObject({
      error: { code: 'invalid_input', reason: 'role_capability', fieldErrors: { 'chain.1': 'role_not_supported' } },
    });
    expect(await appItems()).toEqual([]);
    // Model nhập tay (không có trong listModels) vẫn nhận (F12 R6: có nút "Kiểm tra model").
    await env.call('role.save', { ...TESTER, chain: [OPUS, { provider: 'claude', model: 'claude-next' }] });
    await env.call('role.save', SEC);
    expect((await appItems()).map((i) => [i.id, i.chain])).toEqual([
      ['tester', [OPUS, { provider: 'claude', model: 'claude-next' }]],
      ['security-reviewer', [CODEX]],
    ]);
    await expect(env.call('role.save', { ...TESTER, id: 'qa', chain: [{ provider: 'nope', model: 'x' }] })).rejects.toMatchObject({
      error: { code: 'invalid_input', fieldErrors: { 'chain.0': 'unknown_provider' } },
    });
  });

  it('AC-06-20, AC-06-11: đổi chuỗi tester (base implementer) thành [codex] → lỗi khi lưu, chuỗi cũ giữ nguyên, không event', async () => {
    setup();
    await env.call('role.save', { ...TESTER, chain: [OPUS] });
    const n = env.events.length;
    await expect(env.call('role.save', { ...TESTER, chain: [CODEX] })).rejects.toMatchObject({
      error: { code: 'invalid_input', reason: 'role_capability', fieldErrors: { 'chain.0': 'role_not_supported' } },
    });
    expect((await appItems()).map((i) => i.chain)).toEqual([[OPUS]]);
    expect(changed(n)).toEqual([]);
  });

  it('id sai mẫu / trùng vai trò gốc → invalid_input; cùng id → sửa tại chỗ; đổi base → conflict', async () => {
    setup();
    for (const id of ['Tester', 'x', 'implementer', '9abc', 'a'.repeat(32)]) {
      await expect(env.call('role.save', { ...TESTER, id })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
    }
    await env.call('role.save', TESTER);
    await env.call('role.save', SEC);
    await env.call('role.save', { ...TESTER, label: 'Kiểm thử', description: 'viết test' });
    expect((await appItems()).map((i) => [i.id, i.label, i.description])).toEqual([
      ['tester', 'Kiểm thử', 'viết test'],
      ['security-reviewer', 'Bảo mật', undefined],
    ]);
    const n = env.events.length;
    await expect(env.call('role.save', { ...TESTER, base: 'planner' })).rejects.toMatchObject({ error: { code: 'conflict', reason: 'role_base_changed' } });
    expect(changed(n)).toEqual([]);
    expect((await appItems())[0]?.base).toBe('implementer');
  });

  it('tối đa 50 vai trò cấp app (CUSTOM_ROLES_MAX); sửa vai trò đã có vẫn được khi đủ 50', async () => {
    setup();
    for (let i = 0; i < 50; i++) await env.call('role.save', { ...TESTER, id: `r${i}` });
    await expect(env.call('role.save', TESTER)).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'too_many_roles' } });
    await env.call('role.save', { ...TESTER, id: 'r7', label: 'R7' });
    expect((await appItems()).length).toBe(50);
  });

  it('role.remove: xoá + settings_changed {keys}; không có → not_found', async () => {
    setup();
    await env.call('role.save', TESTER);
    await env.call('role.save', SEC);
    const n = env.events.length;
    expect(await env.call('role.remove', { id: 'tester' })).toEqual({ ok: true });
    expect(changed(n)).toEqual([['settings_changed', { keys: ['agents.customRoles.tester'] }]]);
    expect((await appItems()).map((i) => i.id)).toEqual(['security-reviewer']);
    await expect(env.call('role.remove', { id: 'tester' })).rejects.toMatchObject({ error: { code: 'not_found', reason: 'role_not_found' } });
  });

  it('Q7 của plan F12: nhãn {vi, ja} lưu và trả nguyên dạng; vai trò cũ nhãn chuỗi vẫn đọc được; nhãn sai → invalid_input', async () => {
    setup();
    await env.call('role.save', TESTER);
    const label = { vi: 'Review CSDL', ja: 'DBレビュー' };
    expect(await env.call('role.save', { ...SEC, id: 'db-reviewer', label })).toMatchObject({ label });
    expect((await appItems()).map((i) => [i.id, i.label])).toEqual([['tester', 'Tester'], ['db-reviewer', label]]);
    expect((await env.call('settings.get', {})).agents.customRoles?.map((r) => r.label)).toEqual(['Tester', label]);
    // Sửa vai trò cũ sang nhãn mới (và ngược lại) tại chỗ.
    await env.call('role.save', { ...TESTER, label: { vi: 'Viết test' } });
    expect((await appItems()).map((i) => i.label)).toEqual([{ vi: 'Viết test' }, label]);
    await expect(env.call('role.save', { ...TESTER, label: {} })).rejects.toMatchObject({ error: { code: 'invalid_input' } });
  });
});

const WEB = { id: '01HWEB0000000000000000000A', name: 'web-shop', overrides: ['reviewer', 'security-reviewer'] };
const API = { id: '01HAPX0000000000000000000B', name: 'api', overrides: [] };

/** `.aidev/roles.yaml` giả theo project. */
function projectFiles(files: Record<string, ProjectRolesRead>): NonNullable<RolesPorts['projectRoles']> {
  return async (id) => files[id] ?? null;
}

describe('service-agents — roles.list (F12 R6b, R6c, T-12-19)', () => {
  const webRoles: ProjectRolesRead = {
    items: [
      { id: 'security-reviewer', base: 'reviewer', label: 'Bảo mật (web)', chain: [OPUS] },
      { id: 'tester', base: 'planner', label: 'Tester web' },
      { id: 'docs', base: 'assistant', label: 'Docs', instructions: 'roles/docs.md' },
    ],
    errors: [{ file: '.aidev/roles.yaml', path: '/roles/Bad/base', message: 'sai' }],
    uncommitted: true,
  };
  const apiRoles: ProjectRolesRead = {
    items: [{ id: 'security-reviewer', base: 'implementer', label: 'x' }],
    errors: [{ file: '.aidev/roles.yaml', path: '/schema', message: 'Cần aidev hỗ trợ roles@2' }],
    uncommitted: false,
  };
  const ports = {
    projects: () => [WEB, API],
    projectRoles: projectFiles({ '01HWEB0000000000000000000A': webRoles, '01HAPX0000000000000000000B': apiRoles }),
    workflowRoles: () => [['implementer', 'reviewer', 'reviewer'], ['security-reviewer', 'implementer'], ['planner']],
  };

  it('vắng projectId: vai trò gốc (chuỗi app) + cấp app; số workflow dùng; project đang ghi đè; lỗi base_changed của mọi project', async () => {
    setup(ports);
    await env.call('role.save', TESTER);
    await env.call('role.save', SEC);
    const out = await env.call('roles.list', {});
    expect(out.items.map((i) => [i.id, i.source, i.base, i.workflowsUsing, i.overriddenBy.map((p) => p.name)])).toEqual([
      ['implementer', 'builtin', 'implementer', 2, []],
      ['reviewer', 'builtin', 'reviewer', 1, ['web-shop']],
      ['planner', 'builtin', 'planner', 1, []],
      ['assistant', 'builtin', 'assistant', 0, []],
      ['tester', 'app', 'implementer', 0, []],
      ['security-reviewer', 'app', 'reviewer', 1, ['web-shop']],
    ]);
    expect(out.items[1]).toMatchObject({ label: null, projectId: null, diversity: 'model' });
    expect(out.items[1]?.chain).toEqual(DEFAULT_ROLE_ASSIGNMENTS.reviewer.chain);
    // AC-12-21: Settings thấy lỗi đổi base ở mọi project (tester của web-shop, security-reviewer của api); lỗi file khác thì không.
    expect(out.errors.map((e) => [e.projectId, e.roleId, e.reason])).toEqual([
      ['01HWEB0000000000000000000A', 'tester', 'base_changed'],
      ['01HAPX0000000000000000000B', 'security-reviewer', 'base_changed'],
    ]);
  });

  it('T-16-61: cấp app không hỏi file đã commit chưa; chưa có vai trò cấp app nào thì không đọc project nào', async () => {
    const asked: string[] = [];
    const files = projectFiles({ [WEB.id]: webRoles, [API.id]: apiRoles });
    setup({ ...ports, projectRoles: (id) => (asked.push(`đủ ${id}`), files(id)), committedRoles: (id) => (asked.push(id), files(id)) });
    expect((await env.call('roles.list', {})).errors).toEqual([]);
    expect(asked).toEqual([]);
    await env.call('role.save', TESTER);
    expect((await env.call('roles.list', {})).errors.map((e) => [e.projectId, e.reason])).toEqual([[WEB.id, 'base_changed']]);
    expect(asked).toEqual([WEB.id, API.id]);
    await env.call('roles.list', { projectId: WEB.id });
    expect(asked.at(-1)).toBe(`đủ ${WEB.id}`);
  });

  it('AC-12-21: có projectId → vai trò project (nhãn ghi đè, chưa commit); mục đổi base bị bỏ + lỗi; lỗi file kèm lý do', async () => {
    setup(ports);
    await env.call('role.save', TESTER);
    await env.call('role.save', SEC);
    const web = await env.call('roles.list', { projectId: '01HWEB0000000000000000000A' });
    expect(web.items.filter((i) => i.source === 'project').map((i) => [i.id, i.projectId, i.overridesApp, i.uncommitted, i.label, i.workflowsUsing])).toEqual([
      ['security-reviewer', '01HWEB0000000000000000000A', true, true, 'Bảo mật (web)', 1],
      ['docs', '01HWEB0000000000000000000A', false, true, 'Docs', 0],
    ]);
    // T-12-68 (F12 R6d): vai trò có khai file hướng dẫn thì mang đường dẫn, vai trò khác không có khoá này.
    expect(web.items.flatMap((i) => ('instructions' in i ? [[i.id, i.instructions]] : []))).toEqual([['docs', 'roles/docs.md']]);
    expect(web.errors.map((e) => [e.roleId, e.reason, e.path])).toEqual([
      ['Bad', 'invalid', '/roles/Bad/base'],
      ['tester', 'base_changed', '/roles/tester/base'],
    ]);
    const api = await env.call('roles.list', { projectId: '01HAPX0000000000000000000B' });
    expect(api.items.filter((i) => i.source === 'project')).toEqual([]);
    expect(api.errors.map((e) => [e.roleId, e.reason])).toEqual([[null, 'unsupported_version'], ['security-reviewer', 'base_changed']]);
    await expect(env.call('roles.list', { projectId: '01HG0NE000000000000000000C' })).rejects.toMatchObject({ error: { code: 'not_found', reason: 'project_not_found' } });
  });

  it('AC-06-11: roles.yaml có Codex trong chuỗi base implementer → mục bị bỏ, lỗi trỏ đúng mục chuỗi; provider chưa đăng ký hay base khác thì không', async () => {
    const chain = (...c: { provider: string; model: string }[]) => ({ label: 'x', chain: c });
    const items: RoleDefinition[] = [
      { id: 'tester', base: 'implementer', ...chain(OPUS, CODEX) },
      { id: 'qa', base: 'implementer', ...chain({ provider: 'nope', model: 'x' }, OPUS) },
      { id: 'sec', base: 'reviewer', ...chain(CODEX) },
    ];
    setup({ projects: () => [WEB], projectRoles: projectFiles({ [WEB.id]: { items, errors: [], uncommitted: false } }) });
    const out = await env.call('roles.list', { projectId: WEB.id });
    expect(out.items.filter((i) => i.source === 'project').map((i) => i.id)).toEqual(['qa', 'sec']);
    expect(out.errors).toEqual([
      { file: '.aidev/roles.yaml', path: '/roles/tester/chain/1', message: expect.stringContaining('codex không ghi được file'), projectId: WEB.id, roleId: 'tester', reason: 'invalid' },
    ]);
  });

  it('chưa có vai trò cấp app trùng id → vai trò project không phải ghi đè, không lỗi base', async () => {
    setup(ports);
    const out = await env.call('roles.list', { projectId: '01HAPX0000000000000000000B' });
    expect(out.items.filter((i) => i.source === 'project').map((i) => [i.id, i.base, i.overridesApp])).toEqual([['security-reviewer', 'implementer', false]]);
    expect(out.errors.map((e) => e.reason)).toEqual(['unsupported_version']);
  });
});

describe('service-agents — withProjectRoleCheck (AC-12-21: lỗi khi tạo session)', () => {
  it('AC-12-21: vai trò của workflow bị .aidev/roles.yaml đổi base → validation_failed role_base_changed; vai trò khác đi tiếp', async () => {
    setup();
    await env.call('role.save', SEC);
    const asked: string[] = [];
    const reads: string[] = [];
    const inner: AgentResolver = { resolve: async (role) => (asked.push(role), { ok: true, ref: OPUS, skipped: [], rest: [] }), baseOf: async (role) => (role === 'docs' ? 'assistant' : null) };
    const read: ProjectRolesRead = { items: [{ id: 'security-reviewer', base: 'implementer', label: 'x' }], errors: [], uncommitted: false };
    const r = withProjectRoleCheck(inner, env.services, async (id, at) => (reads.push(at === undefined ? id : `${id}@${at}`), read));
    await expect(r.resolve('security-reviewer', { projectId: '01HP10000000000000000000PP' })).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'role_base_changed', details: { roleId: 'security-reviewer', file: '.aidev/roles.yaml' } },
    });
    expect(await r.resolve('reviewer', { projectId: '01HP10000000000000000000PP' })).toMatchObject({ ok: true });
    expect(await r.resolve('docs', { projectId: '01HP10000000000000000000PP' })).toMatchObject({ ok: true });
    expect(await r.resolve('security-reviewer', { projectId: null })).toMatchObject({ ok: true });
    // Vai trò gốc không đọc roles.yaml (không tốn git ở mọi session).
    expect(reads).toEqual(['01HP10000000000000000000PP', '01HP10000000000000000000PP']);
    expect(asked).toEqual(['reviewer', 'docs', 'security-reviewer']);
    expect([await r.baseOf('docs', { projectId: null }), await r.baseOf('la', { projectId: null })]).toEqual(['assistant', null]);
    // Session đang tạo: đọc ở commit cấu hình của nó (T-05-12).
    await r.resolve('docs', { projectId: '01HP10000000000000000000PP', configAt: 'abc' });
    expect(reads.at(-1)).toBe('01HP10000000000000000000PP@abc');
  });
});
