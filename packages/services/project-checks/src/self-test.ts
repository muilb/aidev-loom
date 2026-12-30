// `project.selfTestChecks` (F08 R7, T-08-09): chạy check trên HEAD của repo trong worktree tạm. `checks.yaml` đọc ở HEAD
// (không phải commit cấu hình), lệnh so với tập đã tin cậy của project trước khi tạo worktree (INV-21); worktree tạm và
// runner do engine-host nối qua `SelfTestPort` (adapters/git + adapters/process, khoá repo dùng chung).
import {
  type ApiErrorCode, ApiFailure, type ApiInput, type ApiOutput, type CheckRunResult, type ChecksRunner, type TrustCommand, apiError, checkDefs, planChecks,
} from '@aidev/contracts';
import { CHECKS_YAML, type ConfigGitPort, checkCommands, createRuntimeTrust, parseChecks } from '@aidev/service-config';

export interface SelfTestPort {
  /** HEAD của repo (sha đầy đủ); null = repo chưa có commit. */
  head(repo: string): Promise<string | null>;
  /** Worktree tạm tách rời ở `sha` cho `fn`; luôn gỡ sau đó, kể cả khi `fn` lỗi. */
  withWorktree<T>(req: { repo: string; projectId: string; sha: string }, fn: (wt: { path: string; runner: ChecksRunner }) => Promise<T>): Promise<T>;
}

/** Phần của bản ghi project mà Self-test cần. */
export interface SelfTestProject {
  id: string;
  path: string;
  /** Tập lệnh project đang tin cậy. */
  trusted: readonly TrustCommand[];
}

const fail = (code: ApiErrorCode, message: string, extra: Parameters<typeof apiError>[2] = {}) => new ApiFailure(apiError(code, message, extra));

export async function selfTestChecks(
  port: SelfTestPort, config: Pick<ConfigGitPort, 'readDoc'>, project: SelfTestProject, input: ApiInput<'project.selfTestChecks'>,
): Promise<ApiOutput<'project.selfTestChecks'>> {
  const headSha = await port.head(project.path);
  if (headSha === null) throw fail('invalid_input', 'Repo chưa có commit nào', { reason: 'no_commits' });
  const read = parseChecks(await config.readDoc(project.path, headSha, CHECKS_YAML));
  if (!read.file) throw fail('invalid_input', `${CHECKS_YAML} ở HEAD: ${read.message ?? ''}`, { reason: `checks_${read.problem ?? 'missing'}` });
  const plan = planChecks(read.file, input.checks ?? checkDefs(read.file).map((d) => d.name));
  if (!plan.ok) throw fail('invalid_input', plan.message, { reason: 'check_unknown' });
  // INV-21: lệnh ở HEAD phải nằm trong tập project đang tin cậy (so như lúc chạy session), chưa tin cậy → không chạy gì.
  const trust = createRuntimeTrust(() => project.trusted).untrusted(project.id, project.id, plan.defs.flatMap(checkCommands));
  if (trust) throw fail('trust_required', 'Lệnh check ở HEAD chưa được tin cậy', { trust });
  return port.withWorktree({ repo: project.path, projectId: project.id, sha: headSha }, async (wt) => {
    const results: CheckRunResult[] = [];
    for (const def of plan.defs) {
      results.push(await wt.runner.run({ projectId: project.id, sessionSeq: 0, worktree: wt.path, def, cacheDirs: plan.cacheDirs, sharedCache: plan.sharedCache }));
    }
    return { headSha, results };
  });
}
