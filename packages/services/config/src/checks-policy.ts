// `.aidev/checks.yaml` (loại chức năng, chỉ commit cấu hình) và `.aidev/policy.yaml` (loại ràng buộc, hợp với bản nhóm)
// + query `project.checks` + R6 (workflow có bước `check` mà thiếu `checks.yaml` / thiếu tên) — F08 R6, 02 §3.9b, §8.2;
// T-08-06. Đọc git qua `ConfigGitPort` (engine-host nối bằng adapters/git); chỉ đọc commit, không đọc working tree.
import {
  ApiFailure, type ChecksFile, ChecksFileSchema, CheckWithSchema, DEFAULT_POLICY, type PolicyFile, PolicyFileSchema,
  type ApiOutput, apiError, checkDefs, checkSchemaVersion, mergePolicy,
} from '@aidev/contracts';
import type { ConfigDoc, ConfigGitPort } from './git-port.ts';
import { type TeamConfigProblem, type TeamProjectRef, teamRef } from './team.ts';
import { configRef } from './trust-commands.ts';

export const CHECKS_YAML = '.aidev/checks.yaml';
export const POLICY_YAML = '.aidev/policy.yaml';

export interface ChecksRead {
  /** Commit cấu hình; null = ref cấu hình không có (repo trống / branch mất). */
  configSha: string | null;
  /** null = file đọc được; `missing` / `invalid` / `unsupported_major` (major lạ: bỏ qua file, 02 §3.9b). */
  problem: ApiOutput<'project.checks'>['problem'];
  /** Lý do khi `problem` khác null (hiện ở tab Checks). */
  message: string | null;
  file: ChecksFile | null;
}

const firstIssue = (issues: readonly { path: PropertyKey[]; message: string }[]): string => {
  const i = issues[0];
  return i ? `${i.path.map(String).join('.')}: ${i.message}`.slice(0, 1000) : 'sai schema';
};

/** Parse một `checks.yaml` đã đọc (không đổi gì ngoài kiểu). */
export function parseChecks(doc: ConfigDoc | null): ChecksRead {
  const configSha = doc?.sha ?? null;
  const fail = (problem: NonNullable<ChecksRead['problem']>, message: string): ChecksRead => ({ configSha, problem, message, file: null });
  if (!doc?.present) return fail('missing', 'Không có .aidev/checks.yaml ở commit cấu hình');
  if (typeof doc.data !== 'object' || doc.data === null || Array.isArray(doc.data)) return fail('invalid', 'YAML không đọc được');
  const v = checkSchemaVersion(doc.data, 'checks');
  if (!v.ok) return v.reason === 'unsupported_major' ? fail('unsupported_major', `Cần aidev hỗ trợ checks@${v.major}`) : fail('invalid', 'schema phải là aidev/checks@1');
  const r = ChecksFileSchema.safeParse(doc.data);
  return r.success ? { configSha, problem: null, message: null, file: r.data } : fail('invalid', firstIssue(r.error.issues));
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
    problems.push({ source, file: POLICY_YAML, reason, message: message.slice(0, 1000) });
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
  const tRef = teamRef(project);
  const [teamDoc, localDoc] = await Promise.all([
    tRef === null ? Promise.resolve(null) : git.readDoc(project.path, tRef, POLICY_YAML),
    git.readDoc(project.path, configRef(project), POLICY_YAML),
  ]);
  const team = parsePolicySide(teamDoc, 'team', problems);
  const local = localDoc !== null && localDoc.sha === teamDoc?.sha ? null : parsePolicySide(localDoc, 'local', problems);
  return { policy: mergePolicy(DEFAULT_POLICY, ...[team, local].filter((p): p is PolicyFile => p !== null)), problems };
}

/** Lỗi R6 theo đường dẫn trong workflow (`steps.<i>.with.checks[.<j>]`), cùng dạng `fieldErrors` của `validation_failed`. */
export type WorkflowChecksErrors = Record<string, string>;

/**
 * F08 R6: workflow có bước `check` mà `checks.yaml` thiếu / không dùng được, hoặc tên check không có trong file → lỗi rõ
 * khi tạo session (không âm thầm bỏ qua). Không có bước `check` → `{}` (không cần `checks.yaml`).
 * `with` sai schema đã bị validate workflow bắt (quy tắc 2), ở đây bỏ qua.
 */
export function workflowChecksErrors(read: ChecksRead, steps: readonly { uses: string; with?: Record<string, unknown> | undefined }[]): WorkflowChecksErrors {
  const out: WorkflowChecksErrors = {};
  const names = new Set(read.file ? Object.keys(read.file.checks) : []);
  steps.forEach((s, i) => {
    if (s.uses !== 'check') return;
    const w = CheckWithSchema.safeParse(s.with);
    if (!w.success) return;
    if (!read.file) {
      out[`steps.${i}.with.checks`] = read.problem === 'unsupported_major' ? `checks_unsupported_major: ${read.message ?? ''}` : `checks_${read.problem ?? 'missing'}`;
      return;
    }
    w.data.checks.forEach((n, j) => {
      if (!names.has(n)) out[`steps.${i}.with.checks.${j}`] = `check_unknown: ${n}`;
    });
  });
  return out;
}

export interface ProjectChecksDeps {
  git: ConfigGitPort;
  project: (id: string) => TeamProjectRef | undefined;
}

/** `project.checks({projectId})` (F08 §6, F12 R23 tab Checks). */
export async function projectChecks(deps: ProjectChecksDeps, projectId: string): Promise<ApiOutput<'project.checks'>> {
  const p = deps.project(projectId);
  if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const read = await readChecks(deps.git, p);
  return {
    configSha: read.configSha,
    problem: read.problem,
    checks: read.file ? checkDefs(read.file) : [],
    sharedCache: read.file?.shared_cache ?? {},
    cacheDirs: read.file?.cache_dirs ?? [],
  };
}
