// Ràng buộc nhóm (F12 R2c, 02 §3.9, §12.1; T-12-16): `.aidev/project.yaml` (`aidev/project@1`) đọc ở bản nhóm
// (`origin/<base>`) và ở commit cấu hình, áp HỢP (local chỉ siết thêm, xoá file ở branch local không bỏ được ràng buộc
// nhóm, AC-12-26). File sai schema / major lạ → ghi vào `problems`; cổng tạo session (T-12-18) chặn project đó (02 §3.9b:
// không bao giờ âm thầm bỏ một ràng buộc mình không hiểu). `requires` (semver) kiểm theo phiên bản app (T-12-44).
import {
  CONFIG_FILES, type ConfigFile, type PrConfig, type ProjectSettingsV2, type ProjectYaml, ProjectYamlSchema, RequiresRangeSchema, type TeamConstraints, type TeamRestrict, type TeamSource, mergeTeamRestrict,
  teamRestrictFromYaml,
} from '@aidev/contracts';
import { type ConfigDoc, type ConfigGitPort, type ConfigRefInput, configRef, remoteRef } from '@aidev/service-config-trust';
import { satisfiesRange, validRange } from './requires.ts';

export const PROJECT_YAML = CONFIG_FILES.project;
const SCHEMA_RE = /^aidev\/project@(\d+)$/;

/** Project cần cho việc đọc ràng buộc (engine-host lấy từ `service-project`). */
export interface TeamProjectRef extends ConfigRefInput {
  path: string;
  /**
   * Branch base của lần fetch được gần nhất. Khác `baseBranch` (đổi base mà chưa fetch) → `origin/<base>` vắng không bị
   * báo `team_ref_missing`. Vắng (người gọi không biết) → coi như `lastFetchAt` là của base hiện tại.
   */
  fetchedBase?: string | null;
}

export interface TeamConfigProblem {
  /** Bản nhóm (`origin/<base>`) hay commit cấu hình. */
  source: Exclude<TeamSource, 'both'>;
  file: string;
  /** `unsupported_major`: cần app mới hơn (major lạ, hoặc có khoá lạ mà `requires` không thoả). `team_ref_missing`: đã fetch được base mà `origin/<base>` không còn → cần fetch lại base. */
  reason: 'unsupported_major' | 'invalid' | 'team_ref_missing';
  message: string;
}

export interface TeamConstraintsRead {
  constraints: TeamConstraints;
  /** Có mục → loại ràng buộc không đọc được → không tạo session cho project này (T-12-18). */
  problems: TeamConfigProblem[];
  /** `.aidev/` ở commit cấu hình khác bản nhóm (badge ⓘ `teamConfigDiffers`, F12 R22; 02 §3.9). */
  localDiffers: boolean;
  /** Khối `pr` ở commit cấu hình (F10 R6b): không phải ràng buộc nên không hợp, đọc ở đây để không gọi git lần nữa. null = file sai. */
  pr: PrConfig | null;
  /** File khai khối `pr`, để so `pr.create` với tập đã tin cậy (INV-21); vắng = `project.yaml`. */
  prFile?: string;
}

/** Một bản của `project.yaml`: `file` null = vắng hoặc không đọc được; `requires` vẫn có khi chỉ phần khác của file sai. */
interface Side { file: ProjectYaml | null; requires?: string | undefined }

/** `requires` của file sai schema (T-10-33): file `@1` có dải hiểu được. Khoá lạ thường là của bản app mới hơn (02 §12.1). */
function requiresOfInvalid(data: unknown, major: string | undefined): string | undefined {
  const range = RequiresRangeSchema.safeParse((data as Record<string, unknown> | null | undefined)?.requires);
  return major === '1' && range.success && validRange(range.data) ? range.data : undefined;
}

function parseSide(doc: ConfigDoc | null, source: TeamConfigProblem['source'], appVersion: string | undefined, problems: TeamConfigProblem[]): Side {
  if (!doc?.present) return { file: null };
  const fail = (reason: TeamConfigProblem['reason'], message: string): Side => {
    problems.push({ source, file: doc.path ?? PROJECT_YAML, reason, message: message.slice(0, 1000) });
    return { file: null };
  };
  const data = doc.data;
  const schema = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).schema : undefined;
  const major = typeof schema === 'string' ? SCHEMA_RE.exec(schema)?.[1] : undefined;
  if (major !== undefined && major !== '1') return fail('unsupported_major', `Cần aidev hỗ trợ project@${major}`);
  const parsed = ProjectYamlSchema.safeParse(data);
  if (!parsed.success) {
    const requires = requiresOfInvalid(data, major);
    if (requires !== undefined && !satisfiesRange(appVersion, requires)) return { ...fail('unsupported_major', `Cần aidev ${requires}`), requires };
    const issue = parsed.error.issues[0];
    return fail('invalid', data === undefined ? 'YAML không đọc được' : `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'sai schema'}`);
  }
  if (parsed.data.requires !== undefined && !validRange(parsed.data.requires)) fail('invalid', `requires: dải phiên bản không hiểu "${parsed.data.requires}"`);
  return { file: parsed.data, requires: parsed.data.requires };
}

/**
 * `requires` đang áp: hai bản cùng khai → phải thoả cả hai (kiểm từng bản); chuỗi hiển thị là dải tương đương (nhân các bộ
 * `||` của hai bên, để đọc theo semver vẫn đúng nghĩa); một bản → bản đó.
 * File của một bên có major lạ → không biết `requires` của nó → coi như không thoả (cờ `requiresUpdate`, AC-12-27).
 */
/** Giới hạn `requires.range` của contracts (`TeamConstraintsSchema`): đủ cho hai dải 64 ký tự nối bằng `"; "`. */
const RANGE_MAX = 130;

/**
 * AND của các dải theo cú pháp semver: `(a1 || a2)` và `(b1 || b2)` → `a1 b1 || a1 b2 || a2 b1 || a2 b2`. Chuỗi nhân ra
 * dài quá giới hạn của contracts → ghi hai dải cách nhau bởi `"; "` (không phải cú pháp semver, đọc là "phải thoả cả hai").
 */
function bothRanges(ranges: string[]): string {
  const sets = ranges.reduce<string[]>((acc, r) => {
    const parts = r.split('||').map((s) => s.trim());
    return acc.flatMap((a) => parts.map((p) => (a === '' ? p : `${a} ${p}`)));
  }, ['']);
  const product = sets.join(' || ');
  return product.length <= RANGE_MAX ? product : ranges.map((r) => r.trim()).join('; ');
}

function requiresOf(team: Side, local: Side, appVersion: string | undefined): Pick<TeamConstraints, 'requires' | 'source'> {
  const sides = [team.requires, local.requires];
  const present = sides.filter((r): r is string => r !== undefined);
  if (present.length === 0) return { requires: null, source: {} };
  const source: TeamSource = present.length === 2 ? 'both' : sides[0] !== undefined ? 'team' : 'local';
  return {
    requires: { range: bothRanges(present), satisfied: present.every((r) => satisfiesRange(appVersion, r)) },
    source: { requires: source },
  };
}

/** Ref của bản nhóm: `refs/remotes/origin/<base>` khi có remote và branch base; không thì không có bản nhóm. Ref đầy đủ: xem `configRef`. */
export function teamRef(p: ConfigRefInput): string | null {
  return p.remote !== null && p.baseBranch !== null ? remoteRef(p.baseBranch) : null;
}

/**
 * Bản nhóm của một file ràng buộc (`project.yaml`, `policy.yaml`, `guards.yaml`; T-08-13): `origin/<base>`.
 * Đã fetch được base mà `origin/<base>` không còn (ref bị xoá) → không biết bản nhóm cấm gì: ghi `team_ref_missing` vào
 * `problems`, không coi như rỗng. Đổi base sang branch chưa có trên origin (chưa fetch, chỉ có ở local, tên sai) → bản nhóm
 * biết được gần nhất là `origin/<fetchedBase>` (review #216); chưa fetch được lần nào hay bản đó cũng vắng → `origin/HEAD`
 * (branch mặc định của remote, clone luôn có): không để base local-only gỡ ràng buộc nhóm (review #252).
 */
export function readTeamDoc(git: ConfigGitPort, project: TeamProjectRef, file: ConfigFile, problems: TeamConfigProblem[]): Promise<ConfigDoc | null> {
  // Tên base sai (`main~1`) → ném ngay (đồng bộ), không để một promise bị từ chối mà không ai chờ khi `configRef` cũng ném.
  const tRef = teamRef(project);
  return tRef === null ? Promise.resolve(null) : readTeamDocAt(git, project, tRef, file, problems);
}

async function readTeamDocAt(git: ConfigGitPort, project: TeamProjectRef, tRef: string, file: ConfigFile, problems: TeamConfigProblem[]): Promise<ConfigDoc | null> {
  const primary = await git.readDoc(project.path, tRef, file);
  if (primary !== null) return primary;
  if (project.lastFetchAt !== null && (project.fetchedBase === undefined || project.fetchedBase === project.baseBranch)) {
    problems.push({ source: 'team', file, reason: 'team_ref_missing', message: `Không đọc được origin/${project.baseBranch ?? ''}` });
    return null;
  }
  const fetched = project.fetchedBase ?? null;
  for (const ref of [...(fetched !== null && fetched !== project.baseBranch ? [remoteRef(fetched)] : []), remoteRef('HEAD')]) {
    const doc = await git.readDoc(project.path, ref, file);
    if (doc !== null) return doc;
  }
  return null;
}

/** Đọc và hợp ràng buộc nhóm của một project (bản nhóm + commit cấu hình). Chỉ đọc commit, không đọc working tree. */
export interface ReadTeamOptions {
  /** So `.aidev/` local với bản nhóm (`localDiffers`, thêm một lần gọi git). Mặc định có; `project.update` tắt (khoá không dùng). */
  compareLocal?: boolean;
}

export async function readTeamConstraints(
  git: ConfigGitPort,
  project: TeamProjectRef,
  appVersion?: string,
  opts: ReadTeamOptions = {},
): Promise<TeamConstraintsRead> {
  const problems: TeamConfigProblem[] = [];
  const [teamDoc, localDoc] = await Promise.all([readTeamDoc(git, project, PROJECT_YAML, problems), git.readDoc(project.path, configRef(project), PROJECT_YAML)]);
  const team = parseSide(teamDoc, 'team', appVersion, problems);
  // Commit cấu hình chính là bản nhóm → một nguồn (không tính "cả hai").
  const same = localDoc !== null && localDoc.sha === teamDoc?.sha;
  const local: Side = same ? { file: null } : parseSide(localDoc, 'local', appVersion, problems);
  const own = same ? team.file : local.file;
  const pr = localDoc?.present && own === null ? null : own?.pr ?? {};
  const { restrict, source } = mergeTeamRestrict(team.file ? teamRestrictFromYaml(team.file) : {}, local.file ? teamRestrictFromYaml(local.file) : {});
  const req = requiresOf(team, local, appVersion);
  const constraints = { requires: req.requires, restrict, source: { ...req.source, ...source }, teamConfigSha: teamDoc?.sha ?? null };
  // Hai commit khác nhau → so cả `.aidev/` (không chỉ `project.yaml`), cùng cách với workspace của session (F10). So với
  // đúng bản nhóm đã áp (cả bản dự phòng `origin/<fetchedBase>` / `origin/HEAD`), không với `origin/<base>` đang vắng.
  const localDiffers = opts.compareLocal !== false && teamDoc !== null && localDoc !== null && teamDoc.sha !== localDoc.sha
    ? await git.teamConfigDiffers(project.path, teamDoc.sha, localDoc.sha)
    : false;
  const prFile = localDoc?.path !== undefined && localDoc.path !== PROJECT_YAML ? { prFile: localDoc.path } : {};
  return { constraints, problems, localDiffers, pr, ...prFile };
}

/** Phần sức khoẻ project do `service-config` tính (F12 R22; `service-project` gộp vào `projects.health`). */
export interface ConfigHealth {
  /** `requires` không thoả, hoặc file ràng buộc có major app không hỗ trợ (02 §3.9b) → ⚠ "cần cập nhật aidev". */
  requiresUpdate: boolean;
  teamConfigDiffers: boolean;
  /** Đã fetch được base mà `origin/<base>` không còn (`team_ref_missing`) → badge "base có thể cũ" (fetch lại base). */
  teamRefMissing: boolean;
}

export function configHealthOf(read: TeamConstraintsRead): ConfigHealth {
  return {
    requiresUpdate: read.constraints.requires?.satisfied === false || read.problems.some((p) => p.reason === 'unsupported_major'),
    teamConfigDiffers: read.localDiffers,
    teamRefMissing: read.problems.some((p) => p.reason === 'team_ref_missing'),
  };
}

/** Cài đặt project đang vi phạm ràng buộc (để khoá / từ chối giá trị mâu thuẫn, F12 R2c). Trả các khoá cài đặt bị ràng buộc. */
export function settingsConflicts(
  settings: Pick<ProjectSettingsV2, 'decisions' | 'readScope' | 'allowUnscopedProviders'> & Partial<Pick<ProjectSettingsV2, 'agents'>>,
  restrict: TeamRestrict,
): string[] {
  const out: string[] = [];
  if (restrict.decisions === 'deny' && settings.decisions.mode === 'on') out.push('decisions.mode');
  // `readScope: null` = theo app: không phải giá trị project đặt; ràng buộc áp lúc resolve agent (02 §7.2).
  if (restrict.minReadScope === 'worktree' && settings.readScope === 'unrestricted') out.push('readScope');
  if (restrict.allowUnscopedProviders === false && settings.allowUnscopedProviders === true) out.push('allowUnscopedProviders');
  // Chọn provider (R2c): ghi đè chuỗi của một vai trò có mục ngoài `restrict.providers` → khoá vai trò đó (`agents.roles.<vai trò>`).
  // `agents.resolve` vẫn loại mục ngoài danh sách lúc chạy (AC-12-28, `team_restricted`) cho giá trị có từ trước.
  const allowed = restrict.providers;
  if (allowed) {
    for (const [role, a] of Object.entries(settings.agents?.roles ?? {})) {
      if (a?.chain.some((ref) => !allowed.includes(ref.provider))) out.push(`agents.roles.${role}`);
    }
  }
  return out;
}

/** `teamConstraints(projectId)` (T-12-16): engine-host nối tới `TeamConstraintsPort` của lõi (T-08-12) và cổng T-12-18. */
export interface TeamConstraintsService {
  teamConstraints(projectId: string): Promise<TeamConstraintsRead | null>;
  /** Sức khoẻ phần cấu hình nhóm của project (T-12-44); project không có → null. */
  configHealth(projectId: string): Promise<ConfigHealth | null>;
}

export interface TeamConstraintsDeps {
  git: ConfigGitPort;
  project: (id: string) => TeamProjectRef | undefined;
  /** `app.getVersion()` (EngineInit `appVersion`); vắng → mọi `requires` coi là không thoả (02 §3.9b). */
  appVersion?: string | undefined;
}

export function createTeamConstraints(deps: TeamConstraintsDeps): TeamConstraintsService {
  const teamConstraints = async (projectId: string): Promise<TeamConstraintsRead | null> => {
    const p = deps.project(projectId);
    return p ? readTeamConstraints(deps.git, p, deps.appVersion) : null;
  };
  return {
    teamConstraints,
    async configHealth(projectId) {
      const read = await teamConstraints(projectId);
      return read ? configHealthOf(read) : null;
    },
  };
}
