// @aidev/service-session-views — read model của màn session (ADR-035): dải bước `session.steps` (F03 R2), tab Kiểm tra
// `session.checks` (F03 R6), tab Thay đổi `session.diff` (F03 R5), dòng Memory `session.memoryUsage` (F03 R14), lý do dừng vì cấu hình
// git `session.gitConfigFailure` (F10 R2b), `origin` đổi `session.remoteChanged` (F10 R5). Từng vòng `session.iterations` ở `service-session-rounds` (ADR-044). Tóm tắt session cho bước `agent` (F06 R21)
// ở `summary.ts`. Chỉ đọc, không ghi gì.
import type { KernelRouter } from '@aidev/kernel';
import { type CheckOutputPort, registerChecksViewHandlers } from './checks.ts';
import { type DiffViewDeps, registerDiffViewHandlers } from './diff.ts';
import { registerGitConfigFailureHandlers } from './git-config-failure.ts';
import { registerMemoryUsageViewHandlers } from './memory-usage.ts';
import { registerRemoteChangedHandlers } from './remote-changed.ts';
import { registerStepsViewHandlers } from './steps.ts';

export type { CheckOutputPort } from './checks.ts';
export type { DiffFile, DiffPort, DiffViewDeps, DiffWorktree, FileDiff, GlobCompiler } from './diff.ts';
export { sessionSummary, type SummaryDeps } from './summary.ts';

export interface SessionViewDeps {
  /** Port diff + glob của policy (T-03-12 nối). Vắng → `session.diff` không được đăng ký (`unsupported` `not_implemented`). */
  diff?: DiffViewDeps;
  /** Đuôi output của check (T-03-12 nối). Vắng → `session.checks` vẫn trả kết quả, `outputTail: null`. */
  checkOutput?: CheckOutputPort;
}

export function registerSessionViewHandlers(router: KernelRouter, deps: SessionViewDeps = {}): void {
  registerStepsViewHandlers(router);
  registerGitConfigFailureHandlers(router);
  registerRemoteChangedHandlers(router);
  registerMemoryUsageViewHandlers(router);
  registerChecksViewHandlers(router, deps.checkOutput);
  if (deps.diff) registerDiffViewHandlers(router, deps.diff);
}
