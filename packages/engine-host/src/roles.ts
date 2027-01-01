// Cổng vai trò của service-agents (F12 R6c; T-12-19): project còn trong app + ghi đè chuỗi (`service-project`),
// `.aidev/roles.yaml` ở commit cấu hình (`service-config`, chỉ commit — thay đổi chưa commit không có hiệu lực, chỉ gắn cờ),
// vai trò dùng trong workflow (`service-workflow-catalog`). service-agents không import các package đó (ADR-013 §3).
import { configFileOf, pinConfigSha, stepRoleUses, ApiFailure } from '@aidev/contracts';
import { type KernelRuntime, type KernelServices, type ProjectGate, type ReadScopeInfo, teamReadScope } from '@aidev/kernel';
import { loadProjectLayer, type ProjectAgentConfig, type ProjectRolesRead, type RolesPorts } from '@aidev/service-agents';
import { ConfigIssues, type ConfigGitPort, ROLES_YAML, configRef, parseRoles, readTeamConstraints } from '@aidev/service-config';
import { createProjectReadScope, createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import { assertWorkflowRoles, createWorkflowCatalog, type WorkflowSourcePort } from '@aidev/service-workflow-catalog';

export interface RolesPortsDeps {
  /** Vắng (chưa nối git) = project không có vai trò. */
  config?: ConfigGitPort | undefined;
  workflows?: WorkflowSourcePort | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

/**
 * Vai trò của project (`.aidev/roles.yaml`) ở commit `at`, vắng = commit cấu hình mặc định; null = không có commit cấu hình.
 * Không đọc được git → ném: session và Xem trước không được chạy như thể project không khai vai trò nào.
 * `flagUncommitted`: đọc working tree (hai lệnh git) để gắn cờ "chưa commit", chỉ danh sách vai trò hiện cờ này.
 */
export function projectRolesReader(services: Pick<KernelServices, 'db'>, { config: git }: Pick<RolesPortsDeps, 'config'>, { flagUncommitted = false }: { flagUncommitted?: boolean } = {}): Required<RolesPorts>['projectRoles'] {
  const store = createProjectStore(services.db);
  return async (projectId, at) => {
    const row = store.getActive(projectId);
    if (!row || !git) return null;
    const { remote, baseBranch, lastFetchAt } = row.meta;
    const doc = await git.readDoc(row.path, configRef({ remote, baseBranch, lastFetchAt, ...(at === undefined ? {} : { configAt: at }) }), ROLES_YAML);
    if (!doc) return null;
    const issues = new ConfigIssues();
    const { items, rejected, unreadable } = parseRoles(doc, issues);
    const pending = flagUncommitted ? ((await git.uncommitted(row.path, doc.sha, '.aidev')) ?? []) : [];
    return { items, rejected, ...(unreadable ? { unreadable } : {}), errors: issues.errors, ...(doc.path === undefined ? {} : { file: doc.path }), uncommitted: pending.some((p) => configFileOf(p) === ROLES_YAML) };
  };
}

export function rolesPorts(services: Pick<KernelServices, 'db'>, deps: RolesPortsDeps): RolesPorts & Required<Pick<RolesPorts, 'projectRoles' | 'committedRoles'>> {
  const store = createProjectStore(services.db);
  const catalog = deps.workflows ? createWorkflowCatalog({ source: deps.workflows }) : null;
  const flagged = projectRolesReader(services, deps, { flagUncommitted: true });
  const committed = projectRolesReader(services, deps);
  // `roles.list` gộp mọi project: một repo không đọc được chỉ thành lỗi của project đó.
  const guarded = async (read: Promise<ProjectRolesRead | null>): Promise<ProjectRolesRead | null> => {
    try {
      return await read;
    } catch (err) {
      deps.onError?.(err);
      const message = `Không đọc được: ${err instanceof Error ? err.message : String(err)}`.slice(0, 1000);
      return { items: [], errors: [{ file: ROLES_YAML, path: '', message }], uncommitted: false };
    }
  };
  return {
    projects: () => store.active().map((p) => ({ id: p.id, name: p.name, overrides: Object.keys(p.meta.settings.agents.roles) })),
    projectRoles: (projectId, at) => guarded(flagged(projectId, at)),
    committedRoles: (projectId) => guarded(committed(projectId)),
    workflowRoles() {
      try {
        return catalog ? catalog.list().map((e) => stepRoleUses(e.workflow).map((r) => r.role)) : [];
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
 * project (`.aidev/roles.yaml`, như `rolesPorts`), `restrict.providers` của ràng buộc nhóm (`service-config`). `at` = commit cấu
 * hình của session đang tạo hay base đang xem trước (T-05-12). Chưa nối git → chỉ có ghi đè chuỗi.
 */
export function projectAgentConfig(services: Pick<KernelServices, 'db'>, deps: ProjectAgentConfigDeps): ProjectAgentConfig {
  const store = createProjectStore(services.db);
  const git = deps.config;
  const teamAt = async (id: string, at: string | undefined) => {
    const row = store.getActive(id);
    if (!row || !git) return undefined;
    const { remote, baseBranch, lastFetchAt, fetchedBase } = row.meta;
    const ref = { path: row.path, remote, baseBranch, lastFetchAt, fetchedBase, ...(at === undefined ? {} : { configAt: at }) };
    return readTeamConstraints(git, ref, deps.appVersion);
  };
  const readScope = effectiveReadScope(services, git);
  return {
    async readScope(id, at): Promise<Pick<ReadScopeInfo, 'readScope' | 'allowUnscoped'>> {
      const now = await readScope(id);
      if (at === undefined || (now.readScope === 'worktree' && !now.allowUnscoped)) return now;
      // Ràng buộc ở commit cấu hình của session chỉ siết thêm; không đọc được → chặt nhất.
      const team = await teamAt(id, at);
      return teamReadScope(now, team && team.problems.length === 0 ? team.constraints.restrict : { minReadScope: 'worktree', allowUnscopedProviders: false });
    },
    roleOverrides: (id) => store.getActive(id)?.meta.settings.agents.roles ?? {},
    projectRoles: projectRolesReader(services, deps),
    // Lỗi đọc git ném tiếp (không coi là "không ràng buộc").
    restrictProviders: async (id, at) => (await teamAt(id, at))?.constraints.restrict.providers ?? null,
  };
}

/**
 * Quy tắc 8 (02 §3.8) ở `session.create` (T-12-20): vai trò của bước phải là vai trò gốc hoặc vai trò tuỳ chỉnh đã khai báo,
 * `base` hợp profile — cùng `assertWorkflowRoles` với Xem trước nên cùng lỗi. Có project + cổng project: kiểm TRƯỚC các kiểm khác
 * của `check`, vai trò của project đọc ở cùng commit với workflow; không thì kiểm lúc lấy workflow theo cài đặt app (không có
 * cổng = chưa nối git = project không có vai trò).
 */
export function withWorkflowRoleCheck<R extends KernelRuntime>(rt: R, services: Pick<KernelServices, 'db' | 'events'>, project: ProjectAgentConfig): R {
  const settings = () => createSettingsStore(services).get();
  const lookup = rt.workflows;
  rt.workflows = {
    byCommit: (id) => lookup.byCommit(id),
    async get(id, at) {
      const e = await lookup.get(id, at);
      if (e && (at.projectId === null || !rt.projectGate)) assertWorkflowRoles(e.workflow, { settings: settings(), registry: rt.providers });
      return e;
    },
  };
  const gate = rt.projectGate;
  if (!gate) return rt;
  const roleError = async ({ projectId, entry, pin }: Parameters<ProjectGate['check']>[0]): Promise<ApiFailure | null> => {
    const s = settings();
    try {
      assertWorkflowRoles(entry.workflow, { settings: s, registry: rt.providers, project: await loadProjectLayer(project, { settings: s, registry: rt.providers }, projectId, pin ? pinConfigSha(pin) : entry.configAt) });
      return null;
    } catch (err) {
      if (err instanceof ApiFailure) return err;
      throw err;
    }
  };
  rt.projectGate = { ...gate, check: async (req) => (await roleError(req)) ?? gate.check(req) };
  return rt;
}
