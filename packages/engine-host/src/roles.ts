// Cổng vai trò của service-agents (F12 R6c; T-12-19): project còn trong app + ghi đè chuỗi (`service-project`),
// `.aidev/roles.yaml` ở commit cấu hình (`service-config`, chỉ commit — thay đổi chưa commit không có hiệu lực, chỉ gắn cờ),
// vai trò dùng trong workflow (`service-workflow-catalog`). service-agents không import các package đó (ADR-013 §3).
import { agentSteps } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { RolesPorts } from '@aidev/service-agents';
import { ConfigIssues, type ConfigGitPort, ROLES_YAML, configRef, parseRoles } from '@aidev/service-config';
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
