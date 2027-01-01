// @aidev/service-agents — provider, agent, model (F12 R5–R8, R10; 01 §3.3, 02 §7.2).
import { ApiFailure, apiError, type TreeKillMethod } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { type AgentServices, isolationStatus, providersStatus, requireProviders } from './providers.ts';
import { loadProjectLayer, type ProjectAgentConfig } from './project.ts';
import { resolveAllRoles } from './resolve.ts';
import { listRoles, removeRole, type RolesPorts, saveRole } from './roles.ts';
import { testModel } from './test-model.ts';

export { type AgentServices, requireProviders } from './providers.ts';
export {
  DEFAULT_ROLE_ASSIGNMENTS, readModelsAhead, RESOLVE_ORDER, resolveAgent, resolveAllRoles, resolveRole, roleAssignment, roleBase, roleDefinition, roleRefusal,
  type ImplementerAgent, type ProjectAgentLayer, type ResolveContext, type ResolveResult, type ResolvedAgent,
} from './resolve.ts';
// Tầng project của resolve (T-12-20).
export { loadProjectLayer, type ProjectAgentConfig } from './project.ts';
export { type OneTurn, oneTurn, type OneTurnOptions } from './one-turn.ts';
// Kiểm chuỗi sắp lưu ở `settings.update` / `project.update` (AC-06-11; T-06-32).
export { implementerChainCheck } from './chain-check.ts';

export { createModelLists, type KnownModels, type ModelStore } from './model-lists.ts';

// Vai trò tuỳ chỉnh (F12 R6c; T-12-19).
export { appCustomRoles, checkProjectRoles, listRoles, removeRole, saveRole, withProjectRoleCheck, type ProjectRolesRead, type RolesPorts } from './roles.ts';

/**
 * Đăng ký `role.save / role.remove / roles.list` (T-12-19). Cổng project / workflow do engine-host nối; vắng = chỉ vai trò
 * gốc + cấp app.
 */
export function registerRolesHandlers(router: KernelRouter, ports: RolesPorts = { projects: () => [] }): void {
  const services = router.services as AgentServices;
  router.handle('role.save', (def) => saveRole(services, requireProviders(services), def));
  router.handle('role.remove', ({ id }) => {
    removeRole(services, id);
    return { ok: true as const };
  });
  router.handle('roles.list', (input) => listRoles(services, ports, input));
}

/**
 * Đăng ký query / command của module (README §5). Registry lấy từ `services.providers` (engine-host dựng); cấu hình agent
 * của project qua `project` (engine-host nối; vắng = `agents.resolve` theo cài đặt app). `treeKill` đọc mỗi lần hỏi
 * `isolation.status`, vì engine có thể phải chuyển sang cách dự phòng lúc đang chạy.
 */
export function registerAgentsHandlers(router: KernelRouter, project?: ProjectAgentConfig, treeKill?: () => TreeKillMethod | undefined, onError?: (err: unknown) => void): void {
  const services = router.services as AgentServices;
  const settings = createSettingsStore(services);
  router.handle('providers.status', () => providersStatus(services));
  router.handle('isolation.status', () => isolationStatus(treeKill?.()));
  router.handle('agents.resolve', async ({ projectId }) => {
    const registry = requireProviders(services);
    if (projectId !== undefined && !services.db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(projectId)) {
      throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    }
    // Tầng project (R6b, R6c, R2c; T-12-20): ghi đè chuỗi, vai trò của project, `restrict.providers`.
    const s = settings.get();
    const layer = projectId !== undefined && project ? await loadProjectLayer(project, { settings: s, registry }, projectId) : undefined;
    return { roles: await resolveAllRoles({ registry, settings: s, ...(layer ? { project: layer } : {}) }) };
  });
  router.handle('agent.testModel', (input) => testModel(services, input, undefined, onError));
}
