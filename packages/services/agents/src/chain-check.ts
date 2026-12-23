// Kiểm chuỗi agent sắp lưu qua `settings.update` / `project.update` (AC-06-11, AC-06-20; 01 §3.3; T-06-32). Hai package đó không
// biết provider nên engine-host nối hàm này vào (ADR-013 §3); `role.save` kiểm bằng cùng `assertChains`.
import type { RoleAssignment } from '@aidev/contracts';
import { createSettingsStore } from '@aidev/service-settings';
import { type AgentServices, requireProviders } from './providers.ts';
import type { ProjectAgentConfig } from './project.ts';
import { appCustomRoles, assertChains, isBase } from './roles.ts';

export type RolesPatch = Partial<Record<string, RoleAssignment | null | undefined>>;

/**
 * Chuỗi của vai trò base `implementer` (gốc hoặc tuỳ chỉnh) có provider không làm được vai trò đó → ném `invalid_input` reason
 * `role_capability` trước khi ghi, nên chuỗi cũ giữ nguyên. Vai trò tuỳ chỉnh: xét cả định nghĩa cấp app và của project; không
 * biết `base` (chưa khai báo, không đọc được file) → kiểm như `implementer`.
 */
export function implementerChainCheck(services: AgentServices, project?: Pick<ProjectAgentConfig, 'projectRoles'>) {
  return async (roles: RolesPatch, field: string, projectId?: string): Promise<void> => {
    const changed = Object.entries(roles).flatMap(([role, a]) => (a ? [{ role, chain: a.chain, field: `${field}.${role}.chain` }] : []));
    const custom = changed.some((c) => !isBase(c.role));
    const read = custom && projectId !== undefined ? await project?.projectRoles(projectId) : null;
    const defs = custom ? [...appCustomRoles(createSettingsStore(services).get()), ...(read?.items ?? [])] : [];
    const chains = changed.filter(({ role }) => {
      const bases = isBase(role) ? [role] : defs.filter((d) => d.id === role).map((d) => d.base);
      return bases.length === 0 || bases.includes('implementer');
    });
    if (chains.length > 0) await assertChains(requireProviders(services), chains.map((c) => ({ ...c, base: 'implementer' })));
  };
}
