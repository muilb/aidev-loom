// `.aidev/guards.yaml` (loại ràng buộc, hợp với bản nhóm) và `.aidev/roles.yaml` (loại chức năng, chỉ commit cấu hình)
// + query `project.config` (F12 R6c, R17, Q3 của plan; AC-12-13; T-12-17). Chỉ đọc commit: guard / vai trò chưa commit
// KHÔNG có hiệu lực, chỉ được đánh dấu `uncommitted` theo file (working tree khác commit cấu hình).
// Mục sai bị bỏ và ghi `errors`; với guard (ràng buộc) mục sai / major lạ còn vào `problems` để cổng T-12-18 chặn
// tạo session (02 §3.9b: không âm thầm bỏ một ràng buộc mình không hiểu).
import {
  ApiFailure, apiError, CONFIG_FILES, type ConfigFileError, type ConfigFileUse, GuardDefSchema, type GuardDef, type ProjectConfigOutput, type RoleDefinition,
  type PrConfig, ROLES_YAML_MAX, RolesYamlSchema, checkSchemaVersion, resolvePrHost, rolesFromYaml,
} from '@aidev/contracts';
import { type ConfigDoc, type ConfigGitPort, configRef, GUARDS_YAML } from '@aidev/service-config-trust';
import { readPolicy } from './checks-policy.ts';
import { type TeamConfigProblem, type TeamProjectRef, readTeamConstraints, readTeamDoc } from './team.ts';

export const ROLES_YAML = CONFIG_FILES.roles;
const MAX_ERRORS = 100;
const MAX_PROBLEMS = 50;
const MAX_FILES = 100;

type Side = TeamConfigProblem['source'];
type GuardSource = 'team' | 'local' | 'both';
type ProjectGuard = GuardDef & { source: GuardSource };

const pointer = (parts: readonly (string | number)[]): string => parts.map((p) => `/${String(p).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');

/** Ghi lỗi file; với file ràng buộc thì kèm `problems`. */
export class ConfigIssues {
  readonly errors: ConfigFileError[] = [];
  readonly problems: TeamConfigProblem[] = [];
  add(file: string, path: readonly (string | number)[], message: string, constraint?: { side: Side; reason: TeamConfigProblem['reason'] }): void {
    this.errors.push({ file, path: pointer(path).slice(0, 1024), message: message.slice(0, 1000) });
    if (constraint) this.problems.push({ source: constraint.side, file, reason: constraint.reason, message: message.slice(0, 1000) });
  }
}

/** Phần đầu file `.aidev/<loại>.yaml`: có file, parse được, đúng `schema`; trả object gốc hoặc null (đã ghi lỗi). */
function header(doc: ConfigDoc | null, file: string, kind: 'guards' | 'roles', issues: ConfigIssues, side: Side): Record<string, unknown> | null {
  if (!doc?.present) return null;
  const constraint = kind === 'guards';
  const data = doc.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    issues.add(file, [], 'YAML không đọc được', constraint ? { side, reason: 'invalid' } : undefined);
    return null;
  }
  const v = checkSchemaVersion(data, kind);
  if (!v.ok) {
    const major = v.reason === 'unsupported_major';
    const msg = major ? `Cần aidev hỗ trợ ${kind}@${v.major}` : `schema phải là aidev/${kind}@1`;
    issues.add(file, ['schema'], msg, constraint ? { side, reason: major ? 'unsupported_major' : 'invalid' } : undefined);
    return null;
  }
  return data as Record<string, unknown>;
}

function unknownKeys(obj: Record<string, unknown>, allowed: readonly string[], file: string, issues: ConfigIssues, side: Side | null): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) issues.add(file, [k], 'Trường lạ', side ? { side, reason: 'invalid' } : undefined);
  }
}

/** Guard kèm file khai nó, để so đúng tập đã tin cậy (INV-21); vắng = `guards.yaml`. */
type DeclaredGuard = GuardDef & { file?: string };

/** Nội dung của guard, không tính bản nhóm hay bản local và file khai nó. */
const contentOf = (g: DeclaredGuard & { source?: GuardSource }): string => JSON.stringify({ ...g, source: undefined, file: undefined });

/** Guard của một bên (bản nhóm hoặc commit cấu hình); mục sai / trùng tên bị bỏ, ghi lỗi + problem. */
export function parseGuards(doc: ConfigDoc | null, side: Side, issues: ConfigIssues): DeclaredGuard[] {
  const file = doc?.path ?? GUARDS_YAML;
  const root = header(doc, file, 'guards', issues, side);
  if (!root) return [];
  unknownKeys(root, ['schema', 'guards'], file, issues, side);
  const list = root['guards'];
  if (!Array.isArray(list)) {
    issues.add(file, ['guards'], 'guards phải là danh sách', { side, reason: 'invalid' });
    return [];
  }
  const out: DeclaredGuard[] = [];
  list.slice(0, 64).forEach((raw: unknown, i) => {
    const r = GuardDefSchema.safeParse(raw);
    if (!r.success) {
      const issue = r.error.issues[0];
      issues.add(file, ['guards', i, ...(issue?.path ?? []).map((p) => String(p))], issue?.message ?? 'sai schema', { side, reason: 'invalid' });
    } else if (out.some((g) => g.name === r.data.name)) {
      issues.add(file, ['guards', i, 'name'], `Trùng tên guard "${r.data.name}"`, { side, reason: 'invalid' });
    } else out.push({ ...r.data, ...(file === GUARDS_YAML ? {} : { file }) });
  });
  if (list.length > 64) issues.add(file, ['guards'], 'Quá 64 guard', { side, reason: 'invalid' });
  return out;
}

/**
 * Hợp guard bản nhóm + commit cấu hình (02 §3.9: local chỉ THÊM). Cùng tên, cùng nội dung → một guard nguồn `both`;
 * cùng tên khác nội dung → giữ bản nhóm, ghi lỗi + problem (tên guard phải duy nhất cho event `tool_blocked`).
 */
export function mergeGuards(team: readonly DeclaredGuard[], local: readonly DeclaredGuard[], issues: ConfigIssues): ProjectGuard[] {
  const out: ProjectGuard[] = team.map((g) => ({ ...g, source: 'team' as GuardSource }));
  local.forEach((g) => {
    const same = out.find((t) => t.name === g.name);
    if (!same) out.push({ ...g, source: 'local' });
    else if (contentOf(same) === contentOf(g)) same.source = 'both';
    else issues.add(g.file ?? GUARDS_YAML, ['guards'], `Guard "${g.name}" trùng tên bản nhóm nhưng khác nội dung, giữ bản nhóm`, { side: 'local', reason: 'invalid' });
  });
  return out.slice(0, 64);
}

/** Mục có khai file hướng dẫn, dù đúng hay sai. */
const hasInstructions = (entry: unknown): boolean => typeof entry === 'object' && entry !== null && 'instructions' in entry;

export interface ParsedRoles {
  items: RoleDefinition[];
  /** Id mục sai mà có khai `instructions` (F12 R6d): không được thay bằng vai trò cùng id ở Settings, vì vai trò đó không có hướng dẫn. */
  rejected: string[];
  /** File có mặt mà cả file không đọc được: không biết vai trò nào khai gì, nên không vai trò tuỳ chỉnh nào dùng được (F12 R6d). */
  unreadable?: true;
}

/** Vai trò của project (loại chức năng): YAML hỏng, major lạ → bỏ cả file, `unreadable`; mục sai → bỏ mục đó. */
export function parseRoles(doc: ConfigDoc | null, issues: ConfigIssues): ParsedRoles {
  const file = doc?.path ?? ROLES_YAML;
  const root = header(doc, file, 'roles', issues, 'local');
  if (!root) return { items: [], rejected: [], ...(doc?.present ? { unreadable: true } : {}) };
  unknownKeys(root, ['schema', 'roles'], file, issues, null);
  const roles = root['roles'];
  if (typeof roles !== 'object' || roles === null || Array.isArray(roles)) {
    issues.add(file, ['roles'], 'roles phải là bảng id → vai trò');
    return { items: [], rejected: [], unreadable: true };
  }
  const out: ParsedRoles = { items: [], rejected: [] };
  for (const [id, entry] of Object.entries(roles).slice(0, ROLES_YAML_MAX)) {
    const r = RolesYamlSchema.safeParse({ schema: 'aidev/roles@1', roles: { [id]: entry } });
    if (r.success) out.items.push(...rolesFromYaml(r.data));
    else {
      const issue = r.error.issues[0];
      issues.add(file, (issue?.path ?? ['roles', id]).map((p) => String(p)), issue?.message ?? 'sai schema');
      if (hasInstructions(entry)) out.rejected.push(id);
    }
  }
  if (Object.keys(roles).length > ROLES_YAML_MAX) issues.add(file, ['roles'], `Quá ${ROLES_YAML_MAX} vai trò`);
  out.rejected.push(...Object.entries(roles).slice(ROLES_YAML_MAX).flatMap(([id, entry]) => (hasInstructions(entry) ? [id] : [])));
  return out;
}

/** Guard của project đã hợp (cho chạy guard và cổng T-12-18). */
export async function readProjectGuards(git: ConfigGitPort, project: TeamProjectRef): Promise<{ items: ProjectGuard[]; issues: ConfigIssues }> {
  const issues = new ConfigIssues();
  // `team_ref_missing` chỉ vào `problems` (cổng T-12-18), không vào `errors` của file (file không sai).
  const [teamDoc, localDoc] = await Promise.all([readTeamDoc(git, project, GUARDS_YAML, issues.problems), git.readDoc(project.path, configRef(project), GUARDS_YAML)]);
  const team = parseGuards(teamDoc, 'team', issues);
  const local = localDoc !== null && localDoc.sha === teamDoc?.sha ? [] : parseGuards(localDoc, 'local', issues);
  return { items: mergeGuards(team, local, issues), issues };
}

/** File ràng buộc đang dùng ở bản nhóm; các file khác app chỉ đọc ở commit cấu hình (02 §3.9). */
async function teamFiles(git: ConfigGitPort, project: TeamProjectRef): Promise<ConfigFileUse[]> {
  const docs = await Promise.all([CONFIG_FILES.project, CONFIG_FILES.guards, CONFIG_FILES.policy].map(async (file) => ({ file, doc: await readTeamDoc(git, project, file, []) })));
  return docs.flatMap(({ file, doc }) => (doc?.present ? [{ path: doc.path ?? file, ...(doc.ignored === undefined ? {} : { ignored: doc.ignored }) }] : []));
}

/** File cấu hình đang dùng, và danh sách file `.aidev/` (bỏ `.aidev/memory/`) ở commit cấu hình + file chưa commit, kèm cờ. */
async function configFiles(git: ConfigGitPort, project: TeamProjectRef): Promise<Pick<ProjectConfigOutput, 'files' | 'configFiles'>> {
  const snap = await git.read(project.path, configRef(project));
  const committed = snap?.files ?? [];
  const pending = snap ? ((await git.uncommitted(project.path, snap.configSha, '.aidev')) ?? []) : [];
  const keep = (p: string) => !p.startsWith('.aidev/memory/') && p.length <= 260;
  const paths = [...new Set([...committed, ...pending])].filter(keep).sort();
  const dirty = new Set(pending);
  return { files: paths.slice(0, MAX_FILES).map((path) => ({ path, uncommitted: dirty.has(path) })), ...(snap?.configFiles ? { configFiles: [...snap.configFiles.map((f) => ({ ...f, source: 'local' as const })), ...(await teamFiles(git, project)).map((f) => ({ ...f, source: 'team' as const }))] } : {}) };
}

/** Cách tạo PR sẽ thử trước (F10 R6), cho tab Tổng quan. */
function prView({ host, create, env }: PrConfig, remote: string | null, present: (name: string) => boolean): NonNullable<ProjectConfigOutput['pr']> {
  const resolvedHost = remote === null ? null : resolvePrHost(host, remote);
  const method = create ? 'command' : resolvedHost === 'github' ? 'gh' : 'link';
  return { host: host ?? 'auto', resolvedHost, method, ...(create ? { create } : {}), ...(env ? { env: env.map((name) => ({ name, present: present(name) })) } : {}) };
}

export interface ProjectConfigDeps {
  git: ConfigGitPort;
  project: (id: string) => TeamProjectRef | undefined;
  appVersion?: string | undefined;
  /** Máy này có biến khai ở `pr.env` chưa; vắng = coi như chưa có. Không bao giờ trả giá trị. */
  envPresent?: ((name: string) => boolean) | undefined;
}

/** `project.config({projectId})` (Q3 của plan F12). */
export async function projectConfig(deps: ProjectConfigDeps, projectId: string): Promise<ProjectConfigOutput> {
  const p = deps.project(projectId);
  if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const read = () => Promise.all([
    readTeamConstraints(deps.git, p, deps.appVersion),
    readProjectGuards(deps.git, p),
    deps.git.readDoc(p.path, configRef(p), ROLES_YAML),
    configFiles(deps.git, p),
    readPolicy(deps.git, p),
  ]);
  const [team, guards, rolesDoc, files, policy] = await (deps.git.refView?.(read) ?? read());
  const roleIssues = new ConfigIssues();
  const roles = parseRoles(rolesDoc, roleIssues);
  return {
    teamConstraints: team.constraints,
    ...(team.pr ? { pr: prView(team.pr, p.remote, deps.envPresent ?? (() => false)) } : {}),
    guards: { items: guards.items, errors: guards.issues.errors.slice(0, MAX_ERRORS) },
    roles: { items: roles.items, errors: roleIssues.errors.slice(0, MAX_ERRORS) },
    ...files,
    policy: policy.policy,
    // Hai file luôn ít lỗi đứng trước, để trần không cắt mất.
    problems: [...team.problems, ...policy.problems, ...guards.issues.problems].slice(0, MAX_PROBLEMS),
  };
}
