// Query `project.checks` và F08 R6 (workflow có bước `check` mà thiếu `checks.yaml` / thiếu tên). Đọc file qua `service-config`.
import { ApiFailure, type ApiOutput, type ChecksFile, type ChecksFileView, CheckWithSchema, apiError, checkDefs } from '@aidev/contracts';
import { type ChecksRead, type ConfigGitPort, type TeamProjectRef, readChecks } from '@aidev/service-config';
import type { ChecksFilePort } from './write.ts';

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

/** Mọi thiết lập của một `checks.yaml`, cho cả bản ở commit và bản nháp (R14, R15). */
export const fileView = (file: ChecksFile): ChecksFileView => ({ checks: checkDefs(file), sharedCache: file.shared_cache ?? {}, cacheDirs: file.cache_dirs ?? [] });

export interface ProjectChecksDeps {
  git: ConfigGitPort;
  project: (id: string) => TeamProjectRef | undefined;
  /** Thư mục repo đã có `.aidev/checks.yaml` (R12); vắng = engine chưa nối, không trả `inWorkdir`. */
  file?: Pick<ChecksFilePort, 'exists'> | undefined;
}

/** `project.checks({projectId})` (F08 §6, F12 R23 tab Checks). */
export async function projectChecks(deps: ProjectChecksDeps, projectId: string): Promise<ApiOutput<'project.checks'>> {
  const p = deps.project(projectId);
  if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
  const read = await readChecks(deps.git, p);
  return {
    configSha: read.configSha,
    problem: read.problem,
    message: read.message,
    ...(read.file ? fileView(read.file) : { checks: [], sharedCache: {}, cacheDirs: [] }),
    ...(deps.file ? { inWorkdir: deps.file.exists(p.path) } : {}),
  };
}
