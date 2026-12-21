// Cổng vai trò của service-agents (F12 R6c; T-12-19): project còn trong app + ghi đè chuỗi (`service-project`),
// `.aidev/roles.yaml` ở commit cấu hình (`service-config`, chỉ commit — thay đổi chưa commit không có hiệu lực, chỉ gắn cờ),
// vai trò dùng trong workflow (`service-workflow-catalog`). service-agents không import các package đó (ADR-013 §3).
import { agentSteps, ApiFailure, type Workflow } from '@aidev/contracts';
import type { KernelRuntime, KernelServices, ProjectGateRequest } from '@aidev/kernel';
import { loadProjectLayer, type ProjectAgentConfig, type RolesPorts } from '@aidev/service-agents';
import { ConfigIssues, type ConfigGitPort, ROLES_YAML, configRef, createTeamConstraints, parseRoles } from '@aidev/service-config';
import { createProjectReadScope, createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import { assertWorkflowRoles, createWorkflowCatalog, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';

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

/** Phạm vi đọc hiệu lực (T-06-49): `KernelRuntime.readScope` và `agents.resolve` / `session.create` / Xem trước dùng chung hàm này. */
export function effectiveReadScope(services: Pick<KernelServices, 'db'>, config: ConfigGitPort | undefined): NonNullable<KernelRuntime['readScope']> {
  const settings = createSettingsStore(services as Pick<KernelServices, 'db' | 'events'>);
  return createProjectReadScope({ db: services.db, config, app: () => settings.get().security.readScope });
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
  const readScope = effectiveReadScope(services, git);
  return {
    readScope: async (id) => (await readScope(id)).readScope,
    roleOverrides: (id) => store.getActive(id)?.meta.settings.agents.roles ?? {},
    projectRoles: (id) => roles.projectRoles(id),
    // Lỗi đọc git ném tiếp (không coi là "không ràng buộc").
    restrictProviders: async (id) => (await team?.teamConstraints(id))?.constraints.restrict.providers ?? null,
  };
}

/**
 * Quy tắc 8 (02 §3.8) ở `session.create` (T-12-20): vai trò của bước phải là vai trò gốc hoặc vai trò tuỳ chỉnh đã khai báo,
 * `base` hợp profile — cùng `assertWorkflowRoles` với Xem trước nên cùng lỗi. Có project + cổng project: kiểm trong cổng
 * (bất đồng bộ, đọc vai trò của project qua `project`) TRƯỚC các kiểm khác của cổng; không thì kiểm lúc lấy workflow
 * theo cài đặt app (không có cổng = chưa nối git = project không có vai trò).
 */
export function withWorkflowRoleCheck<R extends KernelRuntime>(rt: R, services: Pick<KernelServices, 'db' | 'events'>, project: ProjectAgentConfig): R {
  const settings = () => createSettingsStore(services).get();
  const lookup = rt.workflows;
  rt.workflows = {
    get(id, projectId) {
      const e = lookup.get(id, projectId);
      if (e && (projectId === null || !rt.projectGate)) assertWorkflowRoles(e.workflow, { settings: settings(), registry: rt.providers });
      return e;
    },
  };
  const gate = rt.projectGate;
  if (!gate) return rt;
  const blocked = async (req: { projectId: string; workflow: Workflow }): Promise<ApiFailure | null> => {
    const s = settings();
    try {
      assertWorkflowRoles(req.workflow, { settings: s, registry: rt.providers, project: await loadProjectLayer(project, s, req.projectId) });
      return null;
    } catch (err) {
      if (err instanceof ApiFailure) return err;
      throw err;
    }
  };
  const { prepare } = gate;
  rt.projectGate = {
    ...gate,
    check: async (req) => (await blocked(req)) ?? gate.check(req),
    ...(prepare ? { prepare: async (req: ProjectGateRequest) => { const b = await blocked(req); return b ? { blocked: b } : prepare.call(gate, req); } } : {}),
  };
  return rt;
}
