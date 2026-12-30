// @aidev/service-views — read model UI (ADR-013 §2): cây session (`session.tree / rename / pin / archive`), `chat.list`,
// dải bước `session.steps` (F03 R2), tab Kiểm tra `session.checks` (F03 R6), tab Thay đổi `session.diff` (F03 R5), dòng
// Memory `session.memoryUsage` (F03 R14), màn Audit `audit.list` + `auditEventQuery` cho `service-audit` (F13 R5) và báo
// cáo `usage.report` (F13 R7, cột Memory F15 R48), hàng "Cần bạn" `approvals.pending` (F09 R7), thẻ `approval.get` (F09 R8).
// Chỉ query và các cột hiển thị (`title`, `pinned`, `archived` cùng `archived_at`); trạng thái / event miền do lõi ghi.
import type { KernelRouter } from '@aidev/kernel';
import { listChats } from './chat-list.ts';

export { approvalGet, approvalsPending, registerApprovalViewHandlers, ulidTime } from './approvals.ts';
export { auditEventQuery, auditList, registerAuditViewHandlers } from './audit-list.ts';
export type { AuditEventQuery } from './audit-list.ts';
export { registerChecksViewHandlers, sessionChecks } from './checks.ts';
export type { CheckOutputPort } from './checks.ts';
export { CHAT_WORKFLOW_ID, listChats } from './chat-list.ts';
export { registerDiffViewHandlers, sessionDiff, snapshotPolicy } from './diff.ts';
export type { DiffFile, DiffPort, DiffViewDeps, DiffWorktree, FileDiff, GlobCompiler } from './diff.ts';
export { registerGitConfigFailureHandlers, sessionGitConfigFailure } from './git-config-failure.ts';
export { registerMemoryUsageViewHandlers, sessionMemoryUsage } from './memory-usage.ts';
export { registerStepsViewHandlers, sessionSteps } from './steps.ts';
export { encodeCursor, matchesFilter, normalizeText, registerTreeViewHandlers, sessionTree } from './tree.ts';
export { memoryTotals, type MemoryTotalsScope, registerUsageReportHandlers, USAGE_ROWS_MAX, usageJev, usageMemory, usageReport, usageTurns } from './usage-report.ts';
export type { SessionPort, TreeViewDeps } from './tree.ts';

/** Đăng ký query `chat.list` (F04 R8): chỉ cần DB, không cần runtime. `chat.setAgent` / `project.files` ở lõi (`registerChatHandlers`). */
export function registerChatListHandlers(router: KernelRouter): void {
  router.handle('chat.list', (input) => listChats(router.services, input));
}
