// Logic thuần của hộp Bỏ qua / Mở lại finding trên khối checks của thẻ duyệt (F09 R12, F03 R13, 02 §10.3).
import { MIN_REASON_CHARS, type FindingState } from '@aidev/contracts';

/** Trạng thái người bỏ qua được: finding còn mở (kể cả `marked_resolved` tạm thời của Jev, 02 §10.3). */
export const DISMISSABLE_STATES = ['open', 'reopened', 'marked_resolved'] as const satisfies readonly FindingState[];

/**
 * Thẻ hỏi `session.findings` chỉ các trạng thái người hành động được: còn mở (nút "Bỏ qua") và `dismissed` (gạch,
 * nút "Mở lại"). `resolved` / `merged_into` xem ở tab Kiểm tra › Findings.
 */
export const CARD_FINDING_STATES = [...DISMISSABLE_STATES, 'dismissed'] as const satisfies readonly FindingState[];

/** Số finding một trang trên thẻ; còn nữa → dòng "xem ở tab Kiểm tra". */
export const CARD_FINDINGS_LIMIT = 50;

export type FindingAction = 'dismiss' | 'reopen';

/** Nút của một finding trên thẻ: `dismissed` chỉ mở lại được (`finding.reopen` chỉ nhận `dismissed`, 02 §10.3). */
export function findingAction(state: FindingState): FindingAction | null {
  if (state === 'dismissed') return 'reopen';
  return (DISMISSABLE_STATES as readonly FindingState[]).includes(state) ? 'dismiss' : null;
}

/** R12: lý do bỏ qua ≥ 10 ký tự sau khi bỏ khoảng trắng đầu / cuối (cùng luật `FindingDismissInputSchema`). */
export function dismissReasonOk(reason: string): boolean {
  return reason.trim().length >= MIN_REASON_CHARS;
}
