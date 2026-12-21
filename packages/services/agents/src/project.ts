// Tầng project của `resolveAgent` (F12 R6b, R6c, R2c; 02 §7.2; T-12-20). Cấu hình project đến qua port
// `ProjectAgentConfig` do engine-host nối (service-agents không import service-project / service-config, ADR-013 §3).
import type { AppSettings, RoleAssignment } from '@aidev/contracts';
import type { ProjectAgentLayer } from './resolve.ts';
import { checkProjectRoles, type ProjectRolesRead } from './roles.ts';

/**
 * Port cấu hình agent của project (plan F12 §3). Khác bản trong plan: `projectRoles` / `restrictProviders` trả `Promise`
 * vì phải đọc git ở commit cấu hình (cùng lý do cổng `ProjectGate.check`, review #219).
 */
export interface ProjectAgentConfig {
  /** Ghi đè chuỗi theo vai trò (`projects.settings_json` `agents.roles`, T-12-14); project không có → `{}`. */
  roleOverrides(projectId: string): Partial<Record<string, RoleAssignment>>;
  /** `.aidev/roles.yaml` ở commit cấu hình; `null` = không có / không đọc được. */
  projectRoles(projectId: string): Promise<ProjectRolesRead | null>;
  /** `restrict.providers` của ràng buộc nhóm đã áp (T-12-16); `null` = không ràng buộc. */
  restrictProviders(projectId: string): Promise<readonly string[] | null>;
  /** Phạm vi đọc hiệu lực của project, cùng nguồn với guard của lượt agent (T-06-49). */
  readScope(projectId: string): Promise<ProjectAgentLayer['readScope']>;
}

/** Đọc tầng project một lần (cho mọi vai trò của `agents.resolve` / `session.create`). */
export async function loadProjectLayer(port: ProjectAgentConfig, settings: AppSettings, projectId: string): Promise<ProjectAgentLayer> {
  const [read, restrict, readScope] = await Promise.all([port.projectRoles(projectId), port.restrictProviders(projectId), port.readScope(projectId)]);
  const roles = read ? checkProjectRoles(settings.agents.customRoles ?? [], read, projectId).items.map(({ overridesApp: _o, ...r }) => r) : [];
  return { overrides: port.roleOverrides(projectId), roles, restrictProviders: restrict, readScope };
}
