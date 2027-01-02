// `.aidev/checks.yaml` (loại chức năng, chỉ commit cấu hình) và `.aidev/policy.yaml` (loại ràng buộc, hợp với bản nhóm)
// — 02 §3.9b, §8.2; T-08-06. Query `project.checks` và R6 ở `service-project-checks` (ADR-029). Đọc git qua `ConfigGitPort` (engine-host nối bằng adapters/git); chỉ đọc commit, không đọc working tree.
import {
  CONFIG_FILES, type ApiOutput, type ChecksFile, ChecksFileSchema, DEFAULT_POLICY, type PolicyFile, PolicyFileSchema, checkSchemaVersion, mergePolicy,
} from '@aidev/contracts';
import { CHECKS_YAML, type ConfigDoc, type ConfigGitPort, configRef } from '@aidev/service-config-trust';
import { type TeamConfigProblem, type TeamProjectRef, readTeamDoc } from './team.ts';

export const POLICY_YAML = CONFIG_FILES.policy;

export interface ChecksRead {
  /** Commit cấu hình; null = ref cấu hình không có (repo trống / branch mất). */
  configSha: string | null;
  /** null = file đọc được; `missing` / `invalid` / `unsupported_major` (major lạ: bỏ qua file, 02 §3.9b). */
  problem: ApiOutput<'project.checks'>['problem'];
  /** Lý do khi `problem` khác null (hiện ở tab Checks). */
  message: string | null;
  file: ChecksFile | null;
  /** File đang dùng (`.yaml` hay `.yml`, 02 §3.9); không có file nào → `checks.yaml`. */
  path: string;
}

const firstIssue = (issues: readonly { path: PropertyKey[]; message: string }[]): string => {
  const i = issues[0];
  return i ? `${i.path.map(String).join('.')}: ${i.message}`.slice(0, 1000) : 'sai schema';
};

/** Parse một `checks.yaml` đã đọc (không đổi gì ngoài kiểu). */
export function parseChecks(doc: ConfigDoc | null): ChecksRead {
  const configSha = doc?.sha ?? null;
  const path = doc?.path ?? CHECKS_YAML;
  const fail = (problem: NonNullable<ChecksRead['problem']>, message: string): ChecksRead => ({ configSha, problem, message, file: null, path });
  if (!doc?.present) return fail('missing', 'Không có .aidev/checks.yaml ở commit cấu hình');
  if (typeof doc.data !== 'object' || doc.data === null || Array.isArray(doc.data)) return fail('invalid', 'YAML không đọc được');
  const v = checkSchemaVersion(doc.data, 'checks');
  if (!v.ok) return v.reason === 'unsupported_major' ? fail('unsupported_major', `Cần aidev hỗ trợ checks@${v.major}`) : fail('invalid', 'schema phải là aidev/checks@1');
  const r = ChecksFileSchema.safeParse(doc.data);
  return r.success ? { configSha, problem: null, message: null, file: r.data, path } : fail('invalid', firstIssue(r.error.issues));
}

/** `checks.yaml` ở commit cấu hình của project (loại chức năng: không hợp bản nhóm). */
export async function readChecks(git: ConfigGitPort, project: TeamProjectRef): Promise<ChecksRead> {
  return parseChecks(await git.readDoc(project.path, configRef(project), CHECKS_YAML));
}

export interface PolicyRead {
  /** Mặc định ∪ bản nhóm ∪ commit cấu hình (02 §8.2); bên có lỗi không góp gì. */
  policy: PolicyFile;
  /** Có mục → loại ràng buộc không đọc được → không tạo session cho project (02 §3.9b; cổng T-12-18). */
  problems: TeamConfigProblem[];
}

function parsePolicySide(doc: ConfigDoc | null, source: TeamConfigProblem['source'], problems: TeamConfigProblem[]): PolicyFile | null {
  if (!doc?.present) return null;
  const fail = (reason: TeamConfigProblem['reason'], message: string): null => {
    problems.push({ source, file: doc.path ?? POLICY_YAML, reason, message: message.slice(0, 1000) });
    return null;
  };
  const v = checkSchemaVersion(doc.data, 'policy');
  if (!v.ok) return v.reason === 'unsupported_major' ? fail('unsupported_major', `Cần aidev hỗ trợ policy@${v.major}`) : fail('invalid', doc.data === undefined ? 'YAML không đọc được' : 'schema phải là aidev/policy@1');
  const r = PolicyFileSchema.safeParse(doc.data);
  return r.success ? r.data : fail('invalid', firstIssue(r.error.issues));
}

/** Policy đã hợp của project. Xoá `policy.yaml` ở branch local không bỏ được quy tắc của bản nhóm (02 §3.9). */
export async function readPolicy(git: ConfigGitPort, project: TeamProjectRef): Promise<PolicyRead> {
  const problems: TeamConfigProblem[] = [];
  const [teamDoc, localDoc] = await Promise.all([readTeamDoc(git, project, POLICY_YAML, problems), git.readDoc(project.path, configRef(project), POLICY_YAML)]);
  const team = parsePolicySide(teamDoc, 'team', problems);
  const local = localDoc !== null && localDoc.sha === teamDoc?.sha ? null : parsePolicySide(localDoc, 'local', problems);
  return { policy: mergePolicy(DEFAULT_POLICY, ...[team, local].filter((p): p is PolicyFile => p !== null)), problems };
}
