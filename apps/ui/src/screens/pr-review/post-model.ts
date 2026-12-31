// Phần tính của màn "Đăng lên PR" (F10 R21–R23; T-10-65). Phần soạn chữ là hàm chung với engine, nên chữ hiện ở đây là chữ sẽ gửi.
import {
  composePrReview, inPrDiff, type Locale, type PrReviewDraft, type PrReviewDraftItem, type PrReviewItem, type PrReviewPost, type PrReviewPostProblem, prReviewPostProblems, prReviewPreselected,
} from '@aidev/contracts';
import type { Edits } from './edits.ts';

/** Ô chọn gắn với cả nhãn "đã đăng": nhận xét vừa được đăng ở cửa sổ khác thì lựa chọn cũ hết hiệu lực (R23). */
export const pickKey = ({ id, posted }: Pick<PrReviewDraftItem, 'id' | 'posted'>): string => `${id}:${posted ? 'posted' : 'new'}`;
export const isPicked = (e: Edits, item: PrReviewDraftItem): boolean => e.picked.get(pickKey(item)) ?? prReviewPreselected(item);
export const textOf = (e: Edits, item: PrReviewDraftItem): string => e.texts.get(item.id) ?? item.message;

export type MovedReason = 'noFile' | 'noLine' | 'notChanged' | 'noCommit';
/** Vì sao nhận xét này không gắn được vào dòng (R22); `null` = gắn được. */
export function movedReason({ diff }: Pick<PrReviewDraft, 'diff'>, { file, line }: Pick<PrReviewDraftItem, 'file' | 'line'>): MovedReason | null {
  if (file === null) return 'noFile';
  if (line === null) return 'noLine';
  if (diff === null) return 'noCommit';
  return inPrDiff(diff, file, line) ? null : 'notChanged';
}

export function compose(draft: PrReviewDraft, e: Edits, locale: Locale): { items: PrReviewItem[]; post: PrReviewPost; problems: PrReviewPostProblem[] } {
  const items = draft.items.filter((i) => isPicked(e, i)).map((i) => ({ id: i.id, severity: i.severity, file: i.file, line: i.line, text: textOf(e, i) }));
  const post = composePrReview({ items, summary: e.summary, account: draft.account ?? '', locale, postId: draft.postId, diff: draft.diff ?? {} });
  return { items, post, problems: prReviewPostProblems(items, post) };
}

export type Block = 'unreadable' | 'notOpen' | 'sending' | 'newCommits';
/** Vì sao chưa bấm được, ngoài các trần. Lần trước chưa chắc đã đăng thì PR đã đóng vẫn kiểm tra lại được (AC-10-58). */
export function blockOf({ account, state, newCommits, prHead, last }: PrReviewDraft, allowed: Edits['allowed']): Block | null {
  if (last?.state === 'sending') return 'sending';
  if (account === null || state === null) return 'unreadable';
  if (last?.state === 'unknown') return null;
  if (state !== 'open') return 'notOpen';
  return newCommits !== 0 && allowed !== prHead ? 'newCommits' : null;
}
