// `roles.list` giả (F12 R6b, R6c) cho dev server và test UI, cùng cách ghép với engine thật (`listRoles` của service-agents, T-12-19):
// vai trò gốc + cấp app, có `projectId` thì thêm vai trò của project; `overriddenBy` xét mọi project.
import { AGENT_ROLES, ApiFailure, DEFAULT_ROLE_ASSIGNMENTS, apiError, type ApiInput, type AppSettings, type Project, type RoleConfigError, type RoleDefinition, type RoleListItem, type RolesListOutput } from '@aidev/contracts';

/** `.aidev/roles.yaml` của một project ở commit cấu hình. */
export interface FakeProjectRoles {
  items?: readonly RoleDefinition[];
  errors?: readonly Omit<RoleConfigError, 'projectId'>[];
  uncommitted?: boolean;
}

export interface FakeRolesSources {
  settings(): AppSettings;
  projects(): readonly Project[];
  roles?: Readonly<Record<string, FakeProjectRoles>>;
}

/** Vai trò mẫu của dev server: một vai trò trùng id với cấp app nếu app có `security-reviewer`, một vai trò dùng chuỗi của gốc (nhãn VI / JA). */
export const DEV_PROJECT_ROLES: FakeProjectRoles = {
  items: [
    { id: 'security-reviewer', base: 'reviewer', label: 'Reviewer bảo mật', description: 'Soát quyền truy cập, secret, dữ liệu người dùng.', chain: [{ provider: 'claude', model: 'opus' }] },
    { id: 'tester', base: 'implementer', label: { vi: 'Kiểm thử', ja: 'テスト担当' } },
  ],
  uncommitted: true,
};

export function createFakeRoles({ settings, projects, roles = {} }: FakeRolesSources) {
  const list = ({ projectId }: ApiInput<'roles.list'>): RolesListOutput => {
    if (projectId !== undefined && !projects().some((p) => p.id === projectId)) throw new ApiFailure(apiError('not_found', 'fake: project', { reason: 'project_not_found' }));
    const { agents } = settings();
    const app = agents.customRoles ?? [];
    const common = (id: string) => ({
      workflowsUsing: 0,
      overriddenBy: projects().filter((p) => id in p.settings.agents.roles).map((p) => ({ projectId: p.id, name: p.name })),
      uncommitted: false,
      overridesApp: false,
    });
    const custom = (r: RoleDefinition, source: 'app' | 'project'): RoleListItem => ({ ...r, source, projectId: null, chain: r.chain ?? null, ...common(r.id) });
    const items: RoleListItem[] = AGENT_ROLES.map((role) => ({ id: role, base: role, source: 'builtin', projectId: null, label: null, ...(agents.roles[role] ?? DEFAULT_ROLE_ASSIGNMENTS[role]), ...common(role) }));
    items.push(...app.map((r) => custom(r, 'app')));
    if (projectId === undefined) return { items, errors: [] };
    const own = roles[projectId] ?? {};
    items.push(...(own.items ?? []).map((r) => ({ ...custom(r, 'project'), projectId, uncommitted: own.uncommitted ?? false, overridesApp: app.some((a) => a.id === r.id) })));
    return { items, errors: (own.errors ?? []).map((e) => ({ ...e, projectId })) };
  };
  return { handlers: { 'roles.list': list } };
}
