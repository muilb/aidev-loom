// Tầng project của `resolveAgent` (F12 R6b, R6c, R2c; 02 §7.2; T-12-20). Cấu hình project đến qua port
// `ProjectAgentConfig` do engine-host nối (service-agents không import service-project / service-config, ADR-013 §3).
import type { AppSettings, RoleAssignment } from '@aidev/contracts';
import type { ProviderRegistry, ReadScopeInfo } from '@aidev/kernel';
import type { ProjectAgentLayer } from './resolve.ts';
import { checkProjectRoles, type ProjectRolesRead } from './roles.ts';

/**
 * Port cấu hình agent của project (plan F12 §3). Khác bản trong plan: `projectRoles` / `restrictProviders` trả `Promise`
 * vì phải đọc git ở commit cấu hình (cùng lý do cổng `ProjectGate.check`, review #219). `at`: commit cấu hình của session đang
 * tạo hay base đang xem trước, để vai trò và ràng buộc đọc cùng commit với workflow (02 §3.9); vắng = commit cấu hình mặc định.
 */
export interface ProjectAgentConfig {
  /** Ghi đè chuỗi theo vai trò (`projects.settings_json` `agents.roles`, T-12-14); project không có → `{}`. */
  roleOverrides(projectId: string): Partial<Record<string, RoleAssignment>>;
  /** `.aidev/roles.yaml` ở commit cấu hình; `null` = không có commit cấu hình. Không đọc được git → ném. */
  projectRoles(projectId: string, at?: string): Promise<ProjectRolesRead | null>;
  /** `restrict.providers` của ràng buộc nhóm đã áp (T-12-16); `null` = không ràng buộc. */
  restrictProviders(projectId: string, at?: string): Promise<readonly string[] | null>;
  /** Phạm vi đọc hiệu lực và cờ `allowUnscopedProviders` của project, cùng nguồn với guard của lượt agent (T-06-49, T-06-32). */
  readScope(projectId: string, at?: string): Promise<Pick<ReadScopeInfo, 'readScope' | 'allowUnscoped'>>;
}

const NO_ROLES: ProjectRolesRead = { items: [], errors: [], uncommitted: false };

/** Đọc tầng project một lần (cho mọi vai trò của `agents.resolve` / `session.create`). */
export async function loadProjectLayer(
  port: ProjectAgentConfig, ctx: { settings: AppSettings; registry: ProviderRegistry }, projectId: string, at?: string,
): Promise<ProjectAgentLayer> {
  const [read, restrict, { readScope, allowUnscoped = false }] = await Promise.all([port.projectRoles(projectId, at), port.restrictProviders(projectId, at), port.readScope(projectId, at)]);
  const { items, rejected } = checkProjectRoles(ctx.settings.agents.customRoles ?? [], read ?? NO_ROLES, projectId, ctx.registry);
  const roles = items.map(({ overridesApp: _o, ...r }) => r);
  return { overrides: port.roleOverrides(projectId), roles, rejected, badInstructions: read?.rejected ?? [], ...(read?.unreadable ? { rolesUnreadable: true as const } : {}), restrictProviders: restrict, readScope, allowUnscoped };
}
