// T-12-20: `resolveAgent` Phase 2 phần F12 qua router của engine thật (kernelEnv) — tầng project ghi đè (port
// `ProjectAgentConfig` giả; engine-host nối bản thật, test ở engine-host/test/resolve-project-wiring.test.ts), vai trò tuỳ
// chỉnh theo base, `team_restricted` từ `restrict.providers`.
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentResolution, RoleAssignment, RoleDefinition } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { defaultSettings, registerSettingsHandlers } from '@aidev/service-settings';
import { type ProjectAgentConfig, type ProjectRolesRead, registerAgentsHandlers, registerRolesHandlers, resolveRole } from '../src/index.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const PID = '01JF0000000000000000000001';
const CODEX = { provider: 'codex', model: 'default' };
const OPUS = { provider: 'claude', model: 'opus' };
const SONNET = { provider: 'claude', model: 'sonnet' };
const TESTER: RoleDefinition = { id: 'tester', base: 'implementer', label: 'Tester' };

interface Fake {
  overrides: Partial<Record<string, RoleAssignment>>;
  roles: ProjectRolesRead | null;
  restrict: string[] | null;
  /** Phạm vi đọc hiệu lực của project; null = như app. */
  scope: 'worktree' | 'unrestricted' | null;
  /** `allowUnscopedProviders` hiệu lực (sau ràng buộc nhóm); undefined = cổng không trả. */
  allow?: boolean;
}

function setup(fake: Partial<Fake> = {}) {
  const registry = createProviderRegistry();
  registry.register(claudeLike());
  registry.register(codexLike());
  env = kernelEnv({ providers: registry });
  env.db.prepare(`INSERT INTO projects (id, name, path, created_at) VALUES ('${PID}', 'web-shop', 'D:/w', 1)`).run();
  const state: Fake = { overrides: {}, roles: null, restrict: null, scope: null, ...fake };
  const port: ProjectAgentConfig = {
    roleOverrides: (id) => (id === PID ? state.overrides : {}),
    projectRoles: async (id) => (id === PID ? state.roles : null),
    restrictProviders: async (id) => (id === PID ? state.restrict : null),
    readScope: async () => ({
      readScope: state.scope ?? (await env.call('settings.get', {})).security.readScope, ...(state.allow === undefined ? {} : { allowUnscoped: state.allow }),
    }),
  };
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerAgentsHandlers(env.router, port);
  registerRolesHandlers(env.router, { projects: () => [{ id: PID, name: 'web-shop', overrides: Object.keys(state.overrides) }] });
  return { registry, state };
}

const resolveAll = async (projectId?: string) => (await env.call('agents.resolve', projectId ? { projectId } : {})).roles;
const byRole = (roles: AgentResolution[], role: string) => roles.find((r) => r.role === role);
const unrestricted = () => env.call('settings.update', { security: { readScope: 'unrestricted' } });

describe('service-agents — resolveAgent tầng project (T-12-20, 02 §7.2)', () => {
  it('AC-06-18 (engine: một phần), T-06-49: provider không ép được phạm vi đọc theo giá trị của project, không theo app', async () => {
    const { state } = setup();
    state.overrides = { reviewer: { chain: [CODEX] } };
    await unrestricted();
    state.scope = 'worktree';
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({ selected: null, skipped: [{ ref: CODEX, reason: 'read_scope' }] });
    await env.call('settings.update', { security: { readScope: 'worktree' } });
    state.scope = 'unrestricted';
    expect(byRole(await resolveAll(PID), 'reviewer')?.selected?.provider).toBe('codex');
    // Không project → theo app.
    expect(byRole(await resolveAll(), 'reviewer')?.skipped[0]).toMatchObject({ ref: { provider: 'codex' }, reason: 'read_scope' });
  });

  it('AC-06-18: worktree, chưa bật allowUnscopedProviders → loại Codex kèm cách bật; bật → chọn được, agent mang cờ unscoped; unrestricted → không cờ', async () => {
    const { state, registry } = setup({ scope: 'worktree' });
    state.overrides = { reviewer: { chain: [CODEX] } };
    for (const allow of [undefined, false]) {
      if (allow !== undefined) state.allow = allow;
      expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({
        selected: null, skipped: [{ ref: CODEX, reason: 'read_scope', detail: expect.stringMatching(/^codex .*Projects › Bảo mật/) }],
      });
    }
    state.allow = true;
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({ selected: { provider: 'codex', model: 'gpt-x' }, skipped: [] });
    // Cờ của project không mở gì ngoài project đó.
    expect(byRole(await resolveAll(), 'reviewer')?.skipped[0]).toMatchObject({ reason: 'read_scope' });

    const settings = await env.call('settings.get', {});
    const layer = { overrides: {}, roles: [], restrictProviders: null, readScope: 'worktree' as const, allowUnscoped: true };
    const pick = async (project: typeof layer | (Omit<typeof layer, 'readScope'> & { readScope: 'unrestricted' }), chain = [CODEX]) =>
      (await resolveRole('reviewer', { registry, settings, chain, project }))?.agent;
    expect(await pick(layer)).toMatchObject({ provider: 'codex', unscoped: true });
    expect(await pick({ ...layer, readScope: 'unrestricted' })).not.toHaveProperty('unscoped');
    expect(await pick(layer, [SONNET])).not.toHaveProperty('unscoped');
  });

  it('AC-06-18 (T-06-50): agents.resolve báo unscoped ở mục được chọn nhờ cờ; mục dự phòng, unrestricted, provider ép được → không', async () => {
    const { state } = setup({ scope: 'worktree', allow: true });
    state.overrides = { reviewer: { chain: [CODEX, SONNET] }, planner: { chain: [SONNET, CODEX] } };
    const roles = await resolveAll(PID);
    expect(byRole(roles, 'reviewer')).toMatchObject({ selected: { provider: 'codex' }, unscoped: true, remaining: [SONNET] });
    expect(byRole(roles, 'planner')?.selected?.provider).toBe('claude');
    expect(byRole(roles, 'planner')).not.toHaveProperty('unscoped');
    state.scope = 'unrestricted';
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({ selected: { provider: 'codex' } });
    expect(byRole(await resolveAll(PID), 'reviewer')).not.toHaveProperty('unscoped');
  });

  it('INV-14: manifest không khai readScope (thiếu thông tin) → coi như không ép được, bị loại', async () => {
    const { registry, state } = setup({ scope: 'worktree' });
    state.overrides = { reviewer: { chain: [CODEX] } };
    Reflect.deleteProperty(registry.get('codex')?.manifest.capabilities ?? {}, 'readScope');
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({ selected: null, skipped: [{ reason: 'read_scope' }] });
  });

  it('AC-06-11, AC-06-20: roles.yaml khai tester base implementer với Codex → bỏ vai trò, không lặng lẽ dùng bản app; base khác vẫn dùng Codex được', async () => {
    const { state } = setup({ allow: true });
    await env.call('role.save', { ...TESTER, chain: [OPUS] });
    const docs: RoleDefinition = { id: 'docs', base: 'assistant', label: 'Docs', chain: [CODEX] };
    state.roles = { items: [{ ...TESTER, chain: [SONNET, CODEX] }, docs], errors: [], uncommitted: false };
    const roles = await resolveAll(PID);
    expect(byRole(roles, 'tester')).toBeUndefined();
    expect(byRole(roles, 'docs')?.selected?.provider).toBe('codex');
    expect(byRole(await resolveAll(), 'tester')?.selected).toEqual({ provider: 'claude', model: 'claude-opus-x' });
  });

  it('AC-12-20: tester (base implementer, chuỗi rỗng) → agents.resolve cùng kết quả với implementer, base implementer', async () => {
    setup();
    await env.call('role.save', TESTER);
    const roles = await resolveAll();
    expect(roles.map((r) => r.role)).toEqual(['implementer', 'reviewer', 'planner', 'assistant', 'tester']);
    const { role: _a, ...impl } = byRole(roles, 'implementer') as AgentResolution;
    expect(byRole(roles, 'tester')).toEqual({ ...impl, role: 'tester', base: 'implementer' });
    // Đổi chuỗi implementer cấp app → tester đi theo (chuỗi của base, không chép lúc tạo).
    await env.call('settings.update', { agents: { roles: { implementer: { chain: [SONNET] } } } });
    expect(byRole(await resolveAll(), 'tester')?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
  });

  it('vai trò tuỳ chỉnh có chain riêng dùng chain đó; năng lực theo base (Codex bị loại với base implementer)', async () => {
    const { registry } = setup();
    // role.save lọc Codex khỏi chuỗi base implementer; step.with.agent vẫn có thể đưa Codex vào → resolve loại theo base.
    await env.call('role.save', { ...TESTER, chain: [SONNET] });
    expect(byRole(await resolveAll(), 'tester')).toMatchObject({ selected: { provider: 'claude', model: 'claude-sonnet-x' }, remaining: [] });
    const settings = await env.call('settings.get', {});
    const r = await resolveRole('tester', { registry, settings, chain: [CODEX, OPUS] });
    expect(r?.resolution).toMatchObject({ base: 'implementer', skipped: [{ ref: CODEX, reason: 'role_not_supported' }], selected: { model: 'claude-opus-x' } });
  });

  it('diversity / onUnavailable của vai trò tuỳ chỉnh lấy theo base khi không tự khai; tự khai thì thắng', async () => {
    const { registry } = setup();
    await unrestricted();
    await env.call('settings.update', { agents: { roles: { reviewer: { chain: [SONNET, CODEX], diversity: 'provider', onUnavailable: 'next' } } } });
    await env.call('role.save', { id: 'sec', base: 'reviewer', label: 'Bảo mật', chain: [SONNET, CODEX] });
    const settings = await env.call('settings.get', {});
    const ctx = { registry, settings, implementers: [{ provider: 'claude', model: 'claude-opus-x', family: 'claude-opus' }] };
    const sec = await resolveRole('sec', ctx);
    // diversity `provider` của base: sonnet cùng provider claude với implementer → bỏ.
    expect(sec?.resolution).toMatchObject({ base: 'reviewer', skipped: [{ ref: SONNET, reason: 'diversity' }], selected: { provider: 'codex' } });
    expect(sec?.onUnavailable).toBe('next');
    await env.call('role.save', { id: 'sec', base: 'reviewer', label: 'Bảo mật', chain: [SONNET, CODEX], diversity: 'model', onUnavailable: 'fail' });
    const own = await resolveRole('sec', { ...ctx, settings: await env.call('settings.get', {}) });
    expect(own?.resolution.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
    expect(own?.onUnavailable).toBe('fail');
    // Vai trò chưa khai báo → null (session.create: không dùng được).
    expect(await resolveRole('khong-co', ctx)).toBeNull();
    expect((await resolveRole('implementer', { registry: ctx.registry, settings: defaultSettings(['vi-VN']) }))?.onUnavailable).toBe('fail');
  });

  it('AC-12-29 (engine): project ghi đè chuỗi reviewer → agents.resolve({projectId}) dùng chuỗi project, app không đổi; roles.list ghi "đang ghi đè"', async () => {
    const { state } = setup();
    state.overrides = { reviewer: { chain: [SONNET] } };
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({ selected: { provider: 'claude', model: 'claude-sonnet-x' }, skipped: [], remaining: [] });
    expect(byRole(await resolveAll(), 'reviewer')?.skipped.map((s) => s.reason)).toEqual(['read_scope', 'diversity']);
    const list = await env.call('roles.list', {});
    expect(list.items.find((i) => i.id === 'reviewer')?.overriddenBy).toEqual([{ projectId: PID, name: 'web-shop' }]);
    // Vai trò tuỳ chỉnh base reviewer không có chuỗi → đi theo chuỗi reviewer của project.
    await env.call('role.save', { id: 'sec', base: 'reviewer', label: 'Bảo mật' });
    expect(byRole(await resolveAll(PID), 'sec')?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
    // Ghi đè của chính vai trò tuỳ chỉnh ở project (chuỗi, diversity) thắng định nghĩa và base.
    state.overrides = { sec: { chain: [OPUS], diversity: 'none' } };
    expect(byRole(await resolveAll(PID), 'sec')?.selected).toEqual({ provider: 'claude', model: 'claude-opus-x' });
  });

  it('AC-12-21 (engine): .aidev/roles.yaml khai lại vai trò app, giữ base, chain khác → dùng chuỗi của project; đổi base → bỏ, giữ bản app', async () => {
    const { state } = setup();
    await env.call('role.save', { ...TESTER, chain: [OPUS] });
    state.roles = { items: [{ ...TESTER, chain: [SONNET] }, { id: 'docs', base: 'assistant', label: 'Docs', chain: [OPUS] }], errors: [], uncommitted: false };
    const roles = await resolveAll(PID);
    expect(roles.map((r) => r.role)).toEqual(['implementer', 'reviewer', 'planner', 'assistant', 'tester', 'docs']);
    expect(byRole(roles, 'tester')?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
    expect(byRole(roles, 'docs')).toMatchObject({ base: 'assistant', selected: { model: 'claude-opus-x' } });
    expect(byRole(await resolveAll(), 'tester')?.selected).toEqual({ provider: 'claude', model: 'claude-opus-x' });
    state.roles = { items: [{ id: 'tester', base: 'reviewer', label: 'Tester', chain: [SONNET] }], errors: [], uncommitted: false };
    expect(byRole(await resolveAll(PID), 'tester')).toMatchObject({ base: 'implementer', selected: { model: 'claude-opus-x' } });
  });

  it('AC-12-28: restrict.providers [claude] → bỏ qua codex/* với lý do team_restricted (trước mọi kiểm khác)', async () => {
    const { state } = setup();
    await unrestricted();
    await env.call('settings.update', { agents: { roles: { reviewer: { chain: [CODEX, SONNET] } } } });
    expect(byRole(await resolveAll(PID), 'reviewer')?.selected).toEqual({ provider: 'codex', model: 'gpt-x' });
    state.restrict = ['claude'];
    expect(byRole(await resolveAll(PID), 'reviewer')).toMatchObject({
      selected: { provider: 'claude', model: 'claude-sonnet-x' },
      skipped: [{ ref: CODEX, reason: 'team_restricted', detail: expect.stringContaining('claude') }],
    });
    // Không có project → không có ràng buộc nhóm.
    expect(byRole(await resolveAll(), 'reviewer')?.selected).toEqual({ provider: 'codex', model: 'gpt-x' });
  });

  it('AC-12-19 (engine): chuỗi toàn mục không dùng được → agents.resolve báo selected null + lý do từng mục', async () => {
    const { state } = setup();
    state.restrict = ['claude'];
    state.overrides = { reviewer: { chain: [CODEX, { provider: 'claude', model: 'khong-co' }] } };
    expect(byRole(await resolveAll(PID), 'reviewer')).toEqual({
      role: 'reviewer', base: 'reviewer', selected: null, remaining: [],
      skipped: [
        { ref: CODEX, reason: 'team_restricted', detail: expect.any(String) },
        { ref: { provider: 'claude', model: 'khong-co' }, reason: 'model_not_found', detail: expect.any(String) },
      ],
    });
  });
});
