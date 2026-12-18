// Step type `check` (F08 §4.1, 02 §6; T-08-05). Chạy tuần tự các check trong `with.checks` qua `ctx.checks` (engine-host
// nối `createCheckRunners` + kiểm tin cậy + cache kết quả). Bước không đọc file / DB: định nghĩa check lấy ở commit cấu
// hình của session qua `ctx.checks.prepare`. Cây bẩn → `dirty_tree` (R1); lệnh chưa tin cậy → `config_error` kèm diff
// (R1c, INV-21); dừng ở check fail đầu tiên trừ `continue_on_fail` (R2); `checkedSha = HEAD` (R3, INV-06); finding nguồn
// `check:<tên>` + `coveredSources` = các check đã chạy xong (R3b, 02 §10.3); exit 2 hết lượt → `env_error` (R4).
import {
  type CheckDef, type CheckRunRequest, type CheckRunResult, type CheckStepOutput, type CheckWith, CheckWithSchema, type ChecksRunner,
  type Finding, type FindingSource, type UntrustedCommand, isUntrustedCommand,
} from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

/** Định nghĩa check của session (commit cấu hình, 02 §3.9) cho các tên trong `with.checks`, đúng thứ tự. */
export interface CheckPlan {
  defs: readonly CheckDef[];
  cacheDirs: readonly string[];
  sharedCache: Readonly<Record<string, string>>;
}
export type CheckPrepared = ({ ok: true } & CheckPlan) | { ok: false; message: string };

/**
 * `ctx.checks` của bước `check`: `ChecksRunner` (contracts) kèm `prepare` đọc `checks.yaml` ở commit cấu hình của session.
 * `run` của engine-host đã bọc kiểm tin cậy (T-08-12) và cache kết quả pass (R5).
 */
export interface CheckGateway extends ChecksRunner {
  prepare?(names: readonly string[]): Promise<CheckPrepared>;
}

/** `message` của `Finding` tối đa 4000 ký tự (contracts `FindingSchema`); finding của check ≤ 20 KB → cắt. */
const FINDING_MESSAGE_MAX = 4000;

const source = (name: string): FindingSource => `check:${name}` as FindingSource;

function toFindings(r: CheckRunResult): Finding[] {
  return r.findings.map((f) => ({
    file: f.file,
    line: f.line,
    severity: f.severity,
    message: f.message.length > FINDING_MESSAGE_MAX ? `${f.message.slice(0, FINDING_MESSAGE_MAX - 1)}…` : f.message,
    source: source(r.name),
  }));
}

/** Check "đã chạy xong" (02 §10.3): pass, hoặc fail theo exit code. Timeout / quá output / exit 2 / huỷ → chưa xong. */
const completed = (r: CheckRunResult): boolean => r.status === 'passed' || (r.status === 'failed' && r.reason === undefined);

type ErrorReason = 'config_error' | 'dirty_tree' | 'workspace_error' | 'internal_error';

/** Lỗi ném từ `ctx.checks.run`: cây bẩn (adapters/git `WorkspaceError`), lỗi cấu hình, lỗi khác. */
function errorReason(err: unknown): ErrorReason {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; reason?: unknown };
  if (e.code === 'workspace_error') return e.reason === 'dirty_tree' ? 'dirty_tree' : 'workspace_error';
  if (e.code === 'config_error') return 'config_error';
  return 'internal_error';
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 2000);

export async function runCheckStep(ctx: StepContext<CheckWith>): Promise<StepResult<CheckStepOutput>> {
  const ws = ctx.workspace;
  const projectId = ctx.session.projectId;
  if (!ws || projectId === null) return { status: 'failed', reason: 'config_error', findings: [], message: 'Bước check cần project có worktree' };
  const gw = ctx.checks as CheckGateway;
  if (!gw.prepare) return { status: 'failed', reason: 'internal_error', findings: [], message: 'ctx.checks chưa nối prepare (engine-host)' };
  let plan: CheckPrepared;
  try {
    plan = await gw.prepare(ctx.config.checks);
  } catch (err) {
    return { status: 'failed', reason: 'config_error', findings: [], message: errMessage(err) };
  }
  if (!plan.ok) return { status: 'failed', reason: 'config_error', findings: [], message: plan.message };

  // R3: commit đã kiểm = HEAD lúc bắt đầu (cây sạch đúng bằng HEAD, INV-07; runner làm sạch trước mỗi check).
  let checkedSha: string;
  try {
    checkedSha = await ws.head();
  } catch (err) {
    return { status: 'failed', reason: 'workspace_error', findings: [], message: errMessage(err) };
  }
  const results: CheckRunResult[] = [];
  const findings: Finding[] = [];
  const covered = (): FindingSource[] => results.filter(completed).map((r) => source(r.name));
  const fail = (reason: ErrorReason | 'step_failed' | 'env_error' | 'interrupted', message: string, untrusted?: UntrustedCommand['diff']): StepResult<CheckStepOutput> => ({
    status: 'failed',
    reason,
    findings,
    coveredSources: covered(),
    message,
    output: { checkedSha, results, ...(untrusted ? { untrustedCommand: untrusted } : {}) },
  });

  const failed: string[] = [];
  for (const def of plan.defs) {
    if (ctx.signal.aborted) return fail('interrupted', 'Bước check bị huỷ');
    const req: CheckRunRequest = {
      projectId, sessionSeq: ctx.session.seq, worktree: ws.path, def, cacheDirs: plan.cacheDirs, sharedCache: plan.sharedCache,
    };
    let r: CheckRunResult;
    try {
      r = await gw.run(req, ctx.signal);
    } catch (err) {
      // R1c (INV-21): lệnh chưa tin cậy → không chạy gì, diff vào output; các check đã chạy trước vẫn ở `results`.
      if (isUntrustedCommand(err)) return fail('config_error', `Check ${def.name}: lệnh chưa được tin cậy`, err.diff);
      const reason = errorReason(err);
      return fail(reason, `Check ${def.name}: ${errMessage(err)}`);
    }
    results.push(r);
    if (r.status === 'cancelled') return fail('interrupted', `Check ${r.name} bị huỷ`);
    // R4: exit 2 đã chạy lại hết lượt trong runner → lỗi môi trường, không tính lượt sửa, không chạy check sau.
    if (r.status === 'env_error') return fail('env_error', `Check ${r.name}: lỗi môi trường (exit ${r.exitCode ?? '-'})`);
    if (r.status === 'failed') {
      failed.push(r.name);
      findings.push(...toFindings(r));
      if (!def.continueOnFail) break; // R2
    }
  }
  if (failed.length > 0) return fail('step_failed', `Check không qua: ${failed.join(', ')}`);
  return { status: 'passed', output: { checkedSha, results }, findings: [], coveredSources: covered() };
}

export const checkStep: StepType<CheckWith, CheckStepOutput> = {
  id: 'check',
  parseConfig: (raw) => CheckWithSchema.parse(raw),
  // Chạy lại từ đầu là idempotent (làm sạch cây về HEAD rồi chạy lại) → resume được; không ghi file được theo dõi.
  defaults: { timeoutMin: 60, resumable: true, writes: false },
  run: runCheckStep,
};
