// @aidev/service-agents — provider, agent, model (F12 R5–R8, R10; 01 §3.3, 02 §7.2).
import { ApiFailure, apiError } from '@aidev/contracts';
import type { KernelRouter, ProviderRegistry } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { type AgentServices, isolationStatus, providersStatus } from './providers.ts';
import { resolveAllRoles } from './resolve.ts';
import { listRoles, removeRole, type RolesPorts, saveRole } from './roles.ts';
import { testModel } from './test-model.ts';

export type { AgentServices } from './providers.ts';
export {
  DEFAULT_ROLE_ASSIGNMENTS, RESOLVE_ORDER, resolveAgent, resolveAllRoles, roleAssignment,
  type ResolveContext, type ResolveResult, type ResolvedAgent,
} from './resolve.ts';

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

/** Registry của engine; vắng → `unsupported` reason `not_configured` (engine chưa nối provider). */
export function requireProviders(services: AgentServices): ProviderRegistry {
  if (!services.providers) throw new ApiFailure(apiError('unsupported', 'Engine chưa nối provider registry', { reason: 'not_configured' }));
  return services.providers;
}

/** Đăng ký query / command của module (README §5). Registry lấy từ `services.providers` (engine-host dựng). */
export function registerAgentsHandlers(router: KernelRouter): void {
  const services = router.services as AgentServices;
  const settings = createSettingsStore(services);
  router.handle('providers.status', () => providersStatus(services));
  router.handle('isolation.status', () => isolationStatus());
  router.handle('agents.resolve', async ({ projectId }) => {
    const registry = requireProviders(services);
    if (projectId !== undefined && !services.db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(projectId)) {
      throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    }
    // Phase 1: project chưa ghi đè chuỗi agent (R6b, Phase 2) — kết quả theo cài đặt app.
    return { roles: await resolveAllRoles({ registry, settings: settings.get() }) };
  });
  router.handle('agent.testModel', (input) => testModel(services, input));
}
