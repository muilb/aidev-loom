// Cổng vai trò của service-agents (F12 R6c; T-12-19): project còn trong app + ghi đè chuỗi (`service-project`),
// `.aidev/roles.yaml` ở commit cấu hình (`service-config`, chỉ commit — thay đổi chưa commit không có hiệu lực, chỉ gắn cờ),
// vai trò dùng trong workflow (`service-workflow-catalog`). service-agents không import các package đó (ADR-013 §3).
import { agentSteps } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { ProjectAgentConfig, RolesPorts } from '@aidev/service-agents';
import { ConfigIssues, type ConfigGitPort, ROLES_YAML, configRef, createTeamConstraints, parseRoles } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import { createWorkflowCatalog, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';

export interface RolesPortsDeps {
  /** Vắng (chưa nối git) = project không có vai trò. */
  config?: ConfigGitPort | undefined;
  workflows?: WorkflowSourcePort | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export function rolesPorts(services: Pick<KernelServices, 'db'>, deps: RolesPortsDeps): RolesPorts & Required<Pick<RolesPorts, 'projectRoles'>> {
  const store = createProjectStore(services.db);
  const catalog = deps.workflows ? createWorkflowCatalog({ source: deps.workflows }) : null;
  return {
    projects: () => store.active().map((p) => ({ id: p.id, name: p.name, overrides: Object.keys(p.meta.settings.agents.roles) })),
    async projectRoles(projectId) {
      const row = store.getActive(projectId);
      const git = deps.config;
      if (!row || !git) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      try {
        const doc = await git.readDoc(row.path, configRef({ remote, baseBranch, lastFetchAt }), ROLES_YAML);
        if (!doc) return null;
        const issues = new ConfigIssues();
        const items = parseRoles(doc, issues);
        const pending = (await git.uncommitted(row.path, doc.sha, '.aidev')) ?? [];
        return { items, errors: issues.errors, uncommitted: pending.includes(ROLES_YAML) };
      } catch (err) {
        deps.onError?.(err);
        return null;
      }
    },
    workflowRoles() {
      try {
        return catalog ? catalog.list().map((e) => agentSteps(e.workflow).map((s) => s.with.role)) : [];
      } catch {
        return [];
      }
    },
  };
}

export interface ProjectAgentConfigDeps extends RolesPortsDeps {
  /** Phiên bản app cho `requires` của ràng buộc nhóm (không ảnh hưởng `restrict.providers`). */
  appVersion?: string | undefined;
}

/**
 * Port `ProjectAgentConfig` của service-agents (T-12-20): ghi đè chuỗi theo vai trò (`service-project`), vai trò của
 * project (`.aidev/roles.yaml`, như `rolesPorts`), `restrict.providers` của ràng buộc nhóm (`service-config`
 * `teamConstraints`). Chưa nối git → chỉ có ghi đè chuỗi.
 */
export function projectAgentConfig(services: Pick<KernelServices, 'db'>, deps: ProjectAgentConfigDeps): ProjectAgentConfig {
  const store = createProjectStore(services.db);
  const roles = rolesPorts(services, deps);
  const git = deps.config;
  const team = git
    ? createTeamConstraints({
      git,
      appVersion: deps.appVersion,
      project(id) {
        const row = store.getActive(id);
        if (!row) return undefined;
        const { remote, baseBranch, lastFetchAt, fetchedBase } = row.meta;
        return { path: row.path, remote, baseBranch, lastFetchAt, fetchedBase };
      },
    })
    : null;
  return {
    roleOverrides: (id) => store.getActive(id)?.meta.settings.agents.roles ?? {},
    projectRoles: (id) => roles.projectRoles(id),
    // Lỗi đọc git ném tiếp (không coi là "không ràng buộc").
    restrictProviders: async (id) => (await team?.teamConstraints(id))?.constraints.restrict.providers ?? null,
  };
}
