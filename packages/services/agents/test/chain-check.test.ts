// T-06-32: kiểm chuỗi agent lúc lưu Settings / project (AC-06-11, AC-06-20). Nối vào `project.update` thật: engine-host/test/codex-roles.
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentRef, RoleDefinition } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { implementerChainCheck, registerRolesHandlers } from '../src/index.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const PID = '01JF0000000000000000000001';
const CODEX = { provider: 'codex', model: 'default' };
const OPUS = { provider: 'claude', model: 'opus' };
const role = (id: string, base: RoleDefinition['base']): RoleDefinition => ({ id, base, label: id });

function setup(withRegistry = true) {
  const registry = createProviderRegistry();
  registry.register(claudeLike());
  registry.register(codexLike());
  env = kernelEnv(withRegistry ? { providers: registry } : {});
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'], checkRoles: implementerChainCheck(env.services) });
  registerRolesHandlers(env.router);
}

const save = (r: string, ...chain: AgentRef[]) => env.call('settings.update', { agents: { roles: { [r]: { chain } } } });
const refused = (field: string, reason: string) => ({ error: { code: 'invalid_input', reason: 'role_capability', fieldErrors: { [field]: reason } } });

describe('service-agents — kiểm chuỗi implementer lúc lưu (T-06-32)', () => {
  it('AC-06-11: settings.update gán Codex cho implementer → lỗi tại mục chuỗi, chuỗi cũ giữ nguyên; vai trò chỉ đọc nhận Codex', async () => {
    setup();
    await save('implementer', OPUS);
    await expect(save('implementer', OPUS, CODEX)).rejects.toMatchObject(refused('agents.roles.implementer.chain.1', 'role_not_supported'));
    // Cả patch bị từ chối: vai trò đi cùng cũng không được ghi.
    await expect(env.call('settings.update', { agents: { roles: { reviewer: { chain: [CODEX] }, implementer: { chain: [CODEX] } } } })).rejects.toMatchObject({ error: { reason: 'role_capability' } });
    expect((await env.call('settings.get', {})).agents.roles).toEqual({ implementer: { chain: [OPUS] } });
    for (const r of ['reviewer', 'planner', 'assistant']) await save(r, CODEX);
    // Về mặc định, model nhập tay: không bị chặn. Provider chưa đăng ký: không biết ghi được không → chặn.
    await env.call('settings.update', { agents: { roles: { implementer: null } } });
    await save('implementer', { provider: 'claude', model: 'claude-next' });
    await expect(save('implementer', { provider: 'nope', model: 'x' })).rejects.toMatchObject(refused('agents.roles.implementer.chain.0', 'unknown_provider'));
  });

  it('AC-06-11, AC-06-20: vai trò tuỳ chỉnh xét theo base ở app và ở project; không biết base → kiểm như implementer', async () => {
    setup();
    await env.call('role.save', role('tester', 'implementer'));
    await env.call('role.save', role('sec', 'reviewer'));
    const items = [role('docs', 'assistant'), role('builder', 'implementer'), role('sec', 'implementer')];
    const reads: string[] = [];
    const check = implementerChainCheck(env.services, { projectRoles: async (id) => (reads.push(id), id === PID ? { items, errors: [], uncommitted: false } : null) });
    const codex = (r: string, projectId?: string) => check({ [r]: { chain: [CODEX] } }, 'settings.agents.roles', projectId);
    for (const r of ['tester', 'builder', 'sec', 'chua-khai']) {
      await expect(codex(r, PID), r).rejects.toMatchObject(refused(`settings.agents.roles.${r}.chain.0`, 'role_not_supported'));
    }
    await codex('docs', PID);
    await codex('sec');
    await expect(codex('docs', 'khac')).rejects.toMatchObject({ error: { reason: 'role_capability' } });
    // Vai trò gốc không cần đọc roles.yaml.
    reads.length = 0;
    await codex('reviewer', PID);
    expect(reads).toEqual([]);
  });

  it('chưa nối provider → không lưu được chuỗi implementer (không biết provider nào ghi được)', async () => {
    setup(false);
    await expect(save('implementer', OPUS)).rejects.toMatchObject({ error: { code: 'unsupported', reason: 'not_configured' } });
    await save('reviewer', CODEX);
  });
});
