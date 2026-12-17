// Ràng buộc nhóm (F12 R2c, 02 §3.9, §12.1; T-12-16): `.aidev/project.yaml` (`aidev/project@1`) đọc ở bản nhóm
// (`origin/<base>`) và ở commit cấu hình, áp HỢP (local chỉ siết thêm, xoá file ở branch local không bỏ được ràng buộc
// nhóm, AC-12-26). File sai schema / major lạ → ghi vào `problems`; cổng tạo session (T-12-18) chặn project đó (02 §3.9b:
// không bao giờ âm thầm bỏ một ràng buộc mình không hiểu). `requires` (semver) do T-12-44 điền; ở đây luôn `null`.
import {
  type ProjectSettingsV2, ProjectYamlSchema, type TeamConstraints, type TeamRestrict, type TeamSource, mergeTeamRestrict, teamRestrictFromYaml,
} from '@aidev/contracts';
import type { ConfigDoc, ConfigGitPort } from './git-port.ts';
import { type ConfigRefInput, configRef } from './trust-commands.ts';

export const PROJECT_YAML = '.aidev/project.yaml';
const SCHEMA_RE = /^aidev\/project@(\d+)$/;

/** Project cần cho việc đọc ràng buộc (engine-host lấy từ `service-project`). */
export interface TeamProjectRef extends ConfigRefInput {
  path: string;
}

export interface TeamConfigProblem {
  /** Bản nhóm (`origin/<base>`) hay commit cấu hình. */
  source: Exclude<TeamSource, 'both'>;
  file: string;
  reason: 'unsupported_major' | 'invalid';
  message: string;
}

export interface TeamConstraintsRead {
  constraints: TeamConstraints;
  /** Có mục → loại ràng buộc không đọc được → không tạo session cho project này (T-12-18). */
  problems: TeamConfigProblem[];
}

function parseSide(doc: ConfigDoc | null, source: TeamConfigProblem['source'], problems: TeamConfigProblem[]): TeamRestrict {
  if (!doc?.present) return {};
  const fail = (reason: TeamConfigProblem['reason'], message: string): TeamRestrict => {
    problems.push({ source, file: PROJECT_YAML, reason, message: message.slice(0, 1000) });
    return {};
  };
  const data = doc.data;
  const schema = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).schema : undefined;
  const major = typeof schema === 'string' ? SCHEMA_RE.exec(schema)?.[1] : undefined;
  if (major !== undefined && major !== '1') return fail('unsupported_major', `Cần aidev hỗ trợ project@${major}`);
  const parsed = ProjectYamlSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail('invalid', data === undefined ? 'YAML không đọc được' : `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'sai schema'}`);
  }
  return teamRestrictFromYaml(parsed.data);
}

/** Ref của bản nhóm: `origin/<base>` khi có remote và branch base; không thì không có bản nhóm. */
export function teamRef(p: ConfigRefInput): string | null {
  return p.remote !== null && p.baseBranch !== null ? `origin/${p.baseBranch}` : null;
}

/** Đọc và hợp ràng buộc nhóm của một project (bản nhóm + commit cấu hình). Chỉ đọc commit, không đọc working tree. */
export async function readTeamConstraints(git: ConfigGitPort, project: TeamProjectRef): Promise<TeamConstraintsRead> {
  const problems: TeamConfigProblem[] = [];
  const tRef = teamRef(project);
  const lRef = configRef(project);
  const [teamDoc, localDoc] = await Promise.all([
    tRef === null ? Promise.resolve(null) : git.readDoc(project.path, tRef, PROJECT_YAML),
    git.readDoc(project.path, lRef, PROJECT_YAML),
  ]);
  // Đã fetch được base mà `origin/<base>` không còn (ref bị xoá) → không biết bản nhóm cấm gì: báo lỗi, không coi như rỗng.
  if (tRef !== null && project.lastFetchAt !== null && teamDoc === null) {
    problems.push({ source: 'team', file: PROJECT_YAML, reason: 'invalid', message: `Không đọc được ${tRef}` });
  }
  const team = parseSide(teamDoc, 'team', problems);
  // Commit cấu hình chính là bản nhóm → một nguồn (không tính "cả hai").
  const local = localDoc !== null && localDoc.sha === teamDoc?.sha ? {} : parseSide(localDoc, 'local', problems);
  const { restrict, source } = mergeTeamRestrict(team, local);
  return { constraints: { requires: null, restrict, source, teamConfigSha: teamDoc?.sha ?? null }, problems };
}

/** Cài đặt project đang vi phạm ràng buộc (để khoá / từ chối giá trị mâu thuẫn, F12 R2c). Trả các khoá cài đặt bị ràng buộc. */
export function settingsConflicts(settings: Pick<ProjectSettingsV2, 'decisions' | 'readScope' | 'allowUnscopedProviders'>, restrict: TeamRestrict): string[] {
  const out: string[] = [];
  if (restrict.decisions === 'deny' && settings.decisions.mode === 'on') out.push('decisions.mode');
  // `readScope: null` = theo app: không phải giá trị project đặt; ràng buộc áp lúc resolve agent (02 §7.2).
  if (restrict.minReadScope === 'worktree' && settings.readScope === 'unrestricted') out.push('readScope');
  if (restrict.allowUnscopedProviders === false && settings.allowUnscopedProviders === true) out.push('allowUnscopedProviders');
  return out;
}

/** `teamConstraints(projectId)` (T-12-16): engine-host nối tới `TeamConstraintsPort` của lõi (T-08-12) và cổng T-12-18. */
export interface TeamConstraintsService {
  teamConstraints(projectId: string): Promise<TeamConstraintsRead | null>;
}

export function createTeamConstraints(deps: { git: ConfigGitPort; project: (id: string) => TeamProjectRef | undefined }): TeamConstraintsService {
  return {
    async teamConstraints(projectId) {
      const p = deps.project(projectId);
      return p ? readTeamConstraints(deps.git, p) : null;
    },
  };
}
