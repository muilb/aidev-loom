// Tham chiếu theo project của bản đang soạn (F05 R11, AC-05-14; T-05-21): vai trò tuỳ chỉnh, tên check, `restrict.providers`, `requires`.
// Không có luật riêng: gọi đúng các hàm mà `session.create` và Xem trước dùng, ở đây chỉ đổi kết quả thành lỗi có đường dẫn và gợi ý.
import { AGENT_ROLES, CONFIG_FILES, type ApiError, ApiFailure, type AppSettings, isAgentStep, stepRoleUses, type Workflow, type WorkflowDraftIssue } from '@aidev/contracts';
import type { ProviderRegistry } from '@aidev/kernel';
import { type AgentServices, loadProjectLayer, type ProjectAgentConfig, type ProjectAgentLayer, requireProviders, roleRefusal } from '@aidev/service-agents';
import { createSettingsStore } from '@aidev/service-settings';
import { checkProject, resolveWorkflowAgents, type WorkflowProblem, workflowRoleIssues } from '@aidev/service-workflow-catalog';
import { nearest } from './suggest.ts';

/** Kết quả phần cấu hình của cổng tạo session (`service-project`), đọc ở commit cấu hình. */
export interface ProjectConfigCheck {
  /** Commit đã đọc; vắng = commit cấu hình mặc định. Vai trò và ràng buộc đọc ở cùng commit. */
  at?: string | undefined;
  /** `requires` không thoả, file ràng buộc hỏng. */
  constraints: ApiFailure | null;
  /** Bước `check` không khớp `checks.yaml` (`fieldErrors`). */
  checks: ApiFailure | null;
  /** Vì sao không dùng được `checks.yaml`; null = đọc được, hoặc không cần. */
  checksProblem: string | null;
  /** File checks đang dùng; vắng = `checks.yaml`. */
  checksFile?: string;
  /** Tên có trong `checks.yaml`, để gợi ý. */
  checkNames: readonly string[];
}

/** Do engine-host nối; vắng một cổng (chưa có git) → như chưa chọn project. */
export interface ProjectCheckPorts {
  config?: ((projectId: string, workflow: Workflow) => Promise<ProjectConfigCheck>) | undefined;
  agents?: ProjectAgentConfig | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export type ReferenceProblem = WorkflowProblem & { severity: WorkflowDraftIssue['severity']; suggestion?: string | undefined };

interface Scope {
  settings: AppSettings;
  registry: ProviderRegistry;
  project?: ProjectAgentLayer | undefined;
}
type Found = Omit<ReferenceProblem, 'severity'>;

/** `steps.1.with.role` (khoá của `fieldErrors`) → đường dẫn trong YAML. */
const pathOf = (key: string) => key.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k));

const ROLE_TEXT: Readonly<Record<string, string>> = {
  role_capability: 'chuỗi agent của vai trò này trong file roles của .aidev/ có provider không ghi được file',
  roles_file_invalid: 'file roles trong .aidev/ của project không đọc được nên không dùng được vai trò tuỳ chỉnh',
  role_instructions_invalid: 'vai trò này trong file roles của .aidev/ có khai file hướng dẫn nhưng khai sai',
  role_needs_implementer: 'bước ghi file cần vai trò có base implementer',
  role_needs_assistant: 'bước chat cần vai trò có base assistant',
  role_needs_reviewer: 'bước review cần vai trò có base reviewer',
  provider_cannot_write: 'agent của bước không ghi được file cho vai trò implementer',
};

function roleProblems(w: Workflow, scope: Scope): Found[] {
  const { settings, project } = scope;
  const custom = [...(settings.agents.customRoles ?? []), ...(project?.roles ?? [])].map((r) => r.id).filter((id) => roleRefusal(id, project) === null);
  const roleAt = new Map(stepRoleUses(w).map((u) => [u.at, u.role]));
  return Object.entries(workflowRoleIssues(w, scope)).map(([key, code]) => {
    const path = pathOf(key);
    const role = roleAt.get(key);
    if (code !== 'role_undeclared' || role === undefined) return { path, code, text: ROLE_TEXT[code] };
    const where = project ? 'trong cài đặt app và file roles trong .aidev/ của project' : 'trong cài đặt app; chọn project để kiểm theo .aidev/roles.yaml';
    return { path, code, text: `vai trò "${role}" chưa khai báo ${where}`, suggestion: nearest(role, [...AGENT_ROLES, ...custom]) };
  });
}

/** Mọi agent của bước đều bị ràng buộc nhóm loại. Lý do khác (chưa đăng nhập, thiếu model) là việc của máy này, Xem trước báo. */
async function providerProblems(w: Workflow, scope: Scope, skip: ReadonlySet<number>): Promise<Found[]> {
  const allowed = scope.project?.restrictProviders;
  if (!allowed) return [];
  const agents = await resolveWorkflowAgents({ ...w, steps: w.steps.filter((_, i) => !skip.has(i)) }, scope);
  return agents.flatMap(({ step, resolution: { selected, skipped, reviewer } }): Found[] => {
    if (selected !== null || !skipped.every((x) => x.reason === 'team_restricted')) return [];
    const i = w.steps.findIndex((s) => s.id === step);
    const s = w.steps[i];
    const text = `ràng buộc nhóm chỉ cho provider ${allowed.join(', ')}`;
    if (reviewer !== undefined) {
      const n = Number(reviewer.split('#')[1]);
      return [{ path: ['steps', i, 'with', 'reviewers', n - 1], code: 'team_restricted', text: `bước ${step}, reviewer ${n}: ${text}` }];
    }
    const own = s !== undefined && isAgentStep(s) && s.with.agent !== undefined;
    return [{ path: ['steps', i, 'with', own ? 'agent' : 'role'], code: 'team_restricted', text: `bước ${step}: ${text}` }];
  });
}

/** `fieldErrors` của bước `check`: `check_unknown: <tên>` hay `checks_missing`, `checks_invalid`… */
function checkProblems(w: Workflow, { checks, checksProblem, checkNames, checksFile = CONFIG_FILES.checks }: ProjectConfigCheck): Found[] {
  return Object.entries(checks?.error.fieldErrors ?? {}).map(([key, value]) => {
    const path = pathOf(key);
    const code = value.split(':', 1)[0] ?? value;
    if (code !== 'check_unknown') return { path, code, text: `không dùng được ${checksFile} ở commit cấu hình của project: ${checksProblem ?? value}` };
    const names = w.steps[Number(path[1])]?.with?.['checks'];
    const name = Array.isArray(names) ? String(names[Number(path[4])]) : '';
    return { path, code, text: `check "${name}" không có trong ${checksFile} của project`, suggestion: nearest(name, checkNames) };
  });
}

/** Lỗi của cả project, không thuộc dòng nào: đặt ở đầu file. */
function projectProblem(e: ApiError): Found {
  const { requires, problems = [] } = e as { requires?: { range: string } | null; problems?: { file: string; message: string }[] };
  const detail = [...(requires ? [`requires ${requires.range}`] : []), ...problems.slice(0, 5).map((p) => `${p.file}: ${p.message}`)].join('; ');
  return { path: [], code: e.reason ?? 'project_config', text: detail ? `${e.message}: ${detail}` : e.message };
}

/** Chưa chọn project: tên check và provider chưa biết đúng hay sai; vai trò chỉ biết phần khai trong cài đặt app. */
function unchecked(w: Workflow): Found[] {
  return w.steps.flatMap((s, i): Found[] => {
    if (s.uses === 'check') return [{ path: ['steps', i, 'with', 'checks'], code: 'checks_need_project', text: `bước ${s.id}: chọn project để kiểm tên check theo .aidev/checks.yaml` }];
    if (isAgentStep(s) && s.with.agent !== undefined) return [{ path: ['steps', i, 'with', 'agent'], code: 'agent_needs_project', text: `bước ${s.id}: chọn project để kiểm agent theo ràng buộc nhóm` }];
    return [];
  });
}

async function inProject(w: Workflow, projectId: string, scope: Scope, config: NonNullable<ProjectCheckPorts['config']>, agents: ProjectAgentConfig): Promise<Found[]> {
  const read = await config(projectId, w);
  const at = { ...scope, project: await loadProjectLayer(agents, scope, projectId, read.at) };
  const roles = roleProblems(w, at);
  const providers = await providerProblems(w, at, new Set(roles.map((p) => Number(p.path[1]))));
  return [...(read.constraints ? [projectProblem(read.constraints.error)] : []), ...roles, ...checkProblems(w, read), ...providers];
}

/** `projectId` lạ → ném `not_found`. Không đọc được cấu hình → một lỗi ở dòng 1, các lỗi khác của bản đang soạn vẫn hiện. */
export async function projectReferences(services: AgentServices, ports: ProjectCheckPorts, w: Workflow, projectId: string | undefined): Promise<ReferenceProblem[]> {
  checkProject(services, projectId);
  const scope: Scope = { settings: createSettingsStore(services).get(), registry: requireProviders(services) };
  const { config, agents } = ports;
  if (projectId === undefined || !config || !agents) return [...roleProblems(w, scope), ...unchecked(w)].map((p) => ({ ...p, severity: 'warning' }));
  try {
    return (await inProject(w, projectId, scope, config, agents)).map((p) => ({ ...p, severity: 'error' }));
  } catch (err) {
    if (err instanceof ApiFailure) {
      if (err.error.reason === 'project_not_found') throw err;
      return [{ ...projectProblem(err.error), severity: 'error' }];
    }
    ports.onError?.(err);
    return [{ path: [], code: 'project_unreadable', text: 'Không đọc được cấu hình của project ở commit cấu hình', severity: 'error' }];
  }
}
