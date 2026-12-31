// Câu báo khi `session.create` từ chối vì PR (F10 R17–R20): engine gắn `pr_` trước mã lỗi đọc PR và trước lý do khoá workflow.
import { PR_SOURCE_ERRORS, PR_WORKFLOW_BLOCKS } from '@aidev/contracts';
import { tKey } from '../../../i18n/keys.ts';

const TEXT: ReadonlyMap<string, string> = new Map([
  ['pr_head_moved', tKey('f10:start.changed.pr_head_moved')],
  ['pr_content_changed', tKey('f10:start.changed.pr_content_changed')],
  ['pr_fork_checks', tKey('f10:start.lock.fork_checks')],
  ['pr_other_base_checks', tKey('f10:start.lock.other_base_checks')],
  ['pr_files_incomplete', tKey('f02:blocked.prFiles')],
  ['pr_checks_not_allowed', tKey('f02:blocked.prChecks')],
  ['pr_source_too_long', tKey('f02:blocked.prTooLong')],
  ['no_card', tKey('f10:reason.cardGone')],
  ['card_unreadable', tKey('f10:reason.card')],
  ...PR_SOURCE_ERRORS.map((e) => [`pr_${e}`, `f10:reason.${e}`] as const),
  ...PR_WORKFLOW_BLOCKS.map((b) => [`pr_workflow_${b}`, `f10:start.lock.${b}`] as const),
]);

/** Khoá của câu báo; vắng = không phải lỗi về PR. */
export const prCreateError = (reason: string | undefined): string | undefined =>
  reason === undefined ? undefined : (TEXT.get(reason) ?? (reason.startsWith('pr_') ? tKey('f10:start.createFailed') : undefined));
